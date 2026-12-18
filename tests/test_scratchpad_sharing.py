import io
import json
from pathlib import Path
import sys
import uuid
from zipfile import ZipFile

import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from edit_workspace import Workspace
from studio_bundles import MANIFEST, export_bundle, import_bundle
from studio_credentials import FalCredentials
import studio_credentials


def test_project_bundle_round_trip_carries_media_lineage_and_excludes_credentials(tmp_path):
    import base64
    workspace = Workspace(tmp_path / "source", "http://localhost")
    source = io.BytesIO()
    Image.new("RGB", (8, 6)).save(source, format="PNG")
    project = workspace.create({"image": base64.b64encode(source.getvalue()).decode(), "name": "Lamp"})
    folder = workspace.path(project["id"])
    recipe_id = "recipe-" + str(uuid.uuid4())
    project.update(active_base="still", api_key="dummy-not-for-sharing", job={"state": "running"})
    project["canvas"]["recipes"] = [{"id": recipe_id, "type": "video", "input": "still",
                                     "endpoint": "some/video-model", "position": {"x": 50, "y": 50},
                                     "key": "dummy-not-for-sharing"}]
    project["base_masks"]["still"] = "mask-0001.png"
    Image.new("L", (8, 6), 255).save(folder / "mask-0001.png")
    (folder / "still.png").write_bytes(source.getvalue())
    (folder / "clip.mp4").write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"\0" * 16)
    (folder / "config.ini").write_text("dummy-not-for-sharing")
    (folder / "clip.json").write_text(json.dumps({
        "request": {"cost_estimate": {"usd": .538}, "key": "dummy-not-for-sharing"},
    }))
    project["stages"] = [
        {"id": "still", "operation": "text_image", "file": "still.png", "width": 8, "height": 6},
        {"id": "clip", "operation": "video", "file": "clip.mp4", "media_type": "video",
         "base_stage": "still", "preview_file": "still.png", "recipe_id": recipe_id,
         "observed": {"duration_seconds": 4.04, "width": 748, "height": 562, "has_audio": False}},
    ]
    archive = io.BytesIO()
    export_bundle(folder, project, archive)
    with ZipFile(archive) as bundle:
        assert not any("config.ini" in name or name.endswith("clip.json") for name in bundle.namelist())
        assert b"dummy-not-for-sharing" not in bundle.read(MANIFEST)
    destination = Workspace(tmp_path / "other", "http://localhost")
    first = import_bundle(destination.projects, archive)
    second = import_bundle(destination.projects, archive)
    assert first["id"] != project["id"] and second["id"] != first["id"]
    assert first["job"] is None and first["active_base"] == "still"
    assert first["canvas"]["recipes"][0]["input"] == "still"
    assert first["stages"][1]["estimate_usd"] == .538
    assert (destination.path(first["id"]) / "clip.mp4").read_bytes() == (folder / "clip.mp4").read_bytes()
    assert (destination.path(first["id"]) / "mask-0001.png").is_file()

    poisoned = io.BytesIO(archive.getvalue())
    with ZipFile(poisoned, "a") as bundle:
        bundle.writestr("../outside.png", b"malicious")
    with pytest.raises(ValueError, match="unexpected files"):
        import_bundle(destination.projects, poisoned)
    assert len(destination.list_projects()) == 2
    assert not (destination.projects.parent / "outside.png").exists()


def test_fal_key_only_routes_bound_prompt(monkeypatch):
    from types import SimpleNamespace
    from fal_client import client

    keys = SimpleNamespace(supported=True, read=lambda: "synthetic-test-key")
    connected = object()
    monkeypatch.setattr(client, "SyncClient", lambda *, key: connected)
    credentials = FalCredentials(keys)
    assert credentials.status() == {"source": "scratchpad", "supported": True}
    assert credentials.bind("approved")
    assert credentials.client("approved") is connected
    with pytest.raises(ValueError, match="cost review"):
        credentials.client("unrelated")
    credentials.release("approved")
    with pytest.raises(ValueError, match="cost review"):
        credentials.client("approved")
    keys.read = lambda: ""
    with pytest.raises(ValueError, match="Connect your Fal API key"):
        credentials.bind("disconnected")


def test_macos_studio_credentials_import_and_keychain_lifecycle(monkeypatch):
    import ctypes
    import importlib.util
    from types import SimpleNamespace

    # Verify studio_credentials imports cleanly on darwin without ctypes.wintypes
    spec = importlib.util.spec_from_file_location(
        "studio_credentials_darwin",
        Path(__file__).resolve().parents[1] / "tools/studio_credentials.py",
    )
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(ctypes, "wintypes", None, raising=False)
    spec.loader.exec_module(module)

    assert module.Credential is None
    assert module.WindowsKeyStore.supported is False
    assert module.MacKeyStore.supported is True
    assert isinstance(module.FalCredentials().store, module.MacKeyStore)
    registry = module.ProviderRegistry()
    assert isinstance(registry.gemini_store, module.MacKeyStore)
    assert isinstance(registry.llm_store, module.MacKeyStore)

    # Mock Security.framework and CoreFoundation.framework for MacKeyStore read/write/disconnect
    handles = {}
    next_handle = 100
    released = []
    keychain_items = {}

    def alloc(obj):
        nonlocal next_handle
        next_handle += 1
        handles[next_handle] = obj
        return next_handle

    class FakeFn:
        def __init__(self, impl):
            self.impl = impl
            self.argtypes = ()
            self.restype = None

        def __call__(self, *args):
            return self.impl(*args)

    def cf_string(alloc_ref, raw, encoding):
        return alloc(raw.decode("utf-8"))

    def cf_data_create(alloc_ref, ptr, length):
        raw = ctypes.string_at(ptr.value if hasattr(ptr, "value") else ptr, length)
        return alloc(raw)

    def cf_data_len(ref_val):
        key = ref_val.value if hasattr(ref_val, "value") else ref_val
        return len(handles[key])

    def cf_data_ptr(ref_val):
        key = ref_val.value if hasattr(ref_val, "value") else ref_val
        data = handles[key]
        buf = ctypes.create_string_buffer(data)
        handles[f"_buf_{key}"] = buf
        return ctypes.addressof(buf)

    def cf_dict_create(alloc_ref, keys_arr, vals_arr, count, kc, vc):
        return alloc({handles[keys_arr[i]]: handles[vals_arr[i]] for i in range(count)})

    def cf_release(ref_val):
        released.append(ref_val)

    def sec_copy_matching(query_ref, out_ptr):
        query = handles[query_ref]
        ident = (query["service"], query["account"])
        if ident not in keychain_items:
            return module.MacKeyStore.missing
        data_ref = alloc(keychain_items[ident])
        ctypes.cast(out_ptr, ctypes.POINTER(ctypes.c_void_p))[0] = data_ref
        return 0

    def sec_add(attrs_ref, res):
        attrs = handles[attrs_ref]
        ident = (attrs["service"], attrs["account"])
        if ident in keychain_items:
            return module.MacKeyStore.duplicate
        keychain_items[ident] = attrs["value_data"]
        return 0

    def sec_update(query_ref, update_ref):
        query = handles[query_ref]
        ident = (query["service"], query["account"])
        if ident not in keychain_items:
            return module.MacKeyStore.missing
        keychain_items[ident] = handles[update_ref]["value_data"]
        return 0

    sec_symbols = {
        "kSecClass": alloc("sec_class"),
        "kSecClassGenericPassword": alloc("generic_password"),
        "kSecAttrService": alloc("service"),
        "kSecAttrAccount": alloc("account"),
        "kSecReturnData": alloc("return_data"),
        "kSecMatchLimit": alloc("match_limit"),
        "kSecMatchLimitOne": alloc("one"),
        "kSecValueData": alloc("value_data"),
    }
    cf_symbols = {
        "kCFBooleanTrue": alloc(True),
        "kCFTypeDictionaryKeyCallBacks": ctypes.c_byte(0),
        "kCFTypeDictionaryValueCallBacks": ctypes.c_byte(0),
    }

    fake_sec = SimpleNamespace(
        SecItemCopyMatching=FakeFn(sec_copy_matching),
        SecItemAdd=FakeFn(sec_add),
        SecItemUpdate=FakeFn(sec_update),
        _symbols=sec_symbols,
    )
    fake_cf = SimpleNamespace(
        CFStringCreateWithCString=FakeFn(cf_string),
        CFDataCreate=FakeFn(cf_data_create),
        CFDataGetLength=FakeFn(cf_data_len),
        CFDataGetBytePtr=FakeFn(cf_data_ptr),
        CFDictionaryCreate=FakeFn(cf_dict_create),
        CFRelease=FakeFn(cf_release),
        _symbols=cf_symbols,
    )

    real_in_dll = ctypes.c_void_p.in_dll
    real_byte_in_dll = ctypes.c_byte.in_dll

    def fake_void_in_dll(cls, lib, name):
        return ctypes.c_void_p(lib._symbols[name])

    def fake_byte_in_dll(cls, lib, name):
        return lib._symbols[name]

    monkeypatch.setattr(ctypes, "CDLL", lambda path: fake_sec if "Security" in path else fake_cf)
    monkeypatch.setattr(ctypes.c_void_p, "in_dll", classmethod(fake_void_in_dll))
    monkeypatch.setattr(ctypes.c_byte, "in_dll", classmethod(fake_byte_in_dll))
    assert real_in_dll is not None and real_byte_in_dll is not None

    store = module.MacKeyStore(account="Fal API key")
    assert store.read() is None
    store.write("fal-mac-test-key-1234")
    assert store.read() == "fal-mac-test-key-1234"
    store.write("fal-mac-test-key-updated")
    assert store.read() == "fal-mac-test-key-updated"
    store.write("")
    assert keychain_items[("Scratchpad", "Fal API key")] == b"disconnected"
    assert store.read() == ""
    assert released


def test_install_studio_supports_macos_desktop_user_folder(tmp_path):
    import install_studio

    macos_desktop_dir = tmp_path / "ComfyUI"
    (macos_desktop_dir / "custom_nodes").mkdir(parents=True)
    install_studio.install(macos_desktop_dir)
    assert (macos_desktop_dir / "custom_nodes/scratchpad/__init__.py").is_file()
    assert (macos_desktop_dir / "custom_nodes/scratchpad/studio/tools/studio_credentials.py").is_file()

    invalid_dir = tmp_path / "EmptyDir"
    invalid_dir.mkdir()
    with pytest.raises(ValueError, match="main.py or custom_nodes"):
        install_studio.install(invalid_dir)


def test_detect_comfy_root_and_release_bundle_permissions(tmp_path, monkeypatch):
    import install_studio
    import build_scratchpad_beta
    from zipfile import ZipFile

    cfg = tmp_path / "config.json"
    comfy_dir = tmp_path / "DesktopComfy"
    (comfy_dir / "custom_nodes").mkdir(parents=True)
    cfg.write_text(json.dumps({"basePath": str(comfy_dir)}), encoding="utf-8")

    monkeypatch.setattr(install_studio, "_desktop_config_paths", lambda: [cfg])
    assert install_studio.detect_comfy_root() == comfy_dir.resolve()

    # Fallback to ~/Documents/ComfyUI when config does not exist
    cfg.unlink()
    home = tmp_path / "HomeDir"
    docs_comfy = home / "Documents/ComfyUI"
    (docs_comfy / "custom_nodes").mkdir(parents=True)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: home))
    monkeypatch.delenv("LOCALAPPDATA", raising=False)
    assert install_studio.detect_comfy_root() == docs_comfy.resolve()

    archive = tmp_path / "scratchpad-release.zip"
    build_scratchpad_beta.build(archive)
    with ZipFile(archive) as bundle:
        names = set(bundle.namelist())
        assert {"install.bat", "install.command", "pyproject.toml", "START-HERE.md"}.issubset(names)
        assert not any("config.ini" in n or ".env" in n.lower() for n in names)
        cmd_info = bundle.getinfo("install.command")
        unix_mode = cmd_info.external_attr >> 16
        assert unix_mode & 0o111 == 0o111


def test_root_entrypoint_supports_direct_git_clone_install(tmp_path, monkeypatch):
    import importlib.util
    from types import SimpleNamespace

    repo_root = Path(__file__).resolve().parents[1]
    input_dir = tmp_path / "input"
    output_dir = tmp_path / "output"
    input_dir.mkdir()
    output_dir.mkdir()

    fake_routes = SimpleNamespace(get=lambda *a, **kw: (lambda fn: fn), post=lambda *a, **kw: (lambda fn: fn))
    fake_folder_paths = SimpleNamespace(
        base_path=str(tmp_path),
        get_input_directory=lambda: str(input_dir),
        get_output_directory=lambda: str(output_dir),
    )
    fake_server = SimpleNamespace(PromptServer=SimpleNamespace(instance=SimpleNamespace(routes=fake_routes)))

    monkeypatch.setitem(sys.modules, "folder_paths", fake_folder_paths)
    monkeypatch.setitem(sys.modules, "server", fake_server)
    monkeypatch.setitem(sys.modules, "aiohttp", SimpleNamespace(web=SimpleNamespace()))
    fake_exec_utils = SimpleNamespace(get_executing_context=lambda: SimpleNamespace(prompt_id="test"))
    monkeypatch.setitem(sys.modules, "comfy_execution", SimpleNamespace(utils=fake_exec_utils))
    monkeypatch.setitem(sys.modules, "comfy_execution.utils", fake_exec_utils)
    import edit_workspace
    monkeypatch.setattr(edit_workspace.Workspace, "refresh_loop", lambda self: None)

    spec = importlib.util.spec_from_file_location("scratchpad_root_test", repo_root / "__init__.py")
    root_mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(root_mod)

    mappings, display, web_dir = root_mod._load_extension()
    assert "ScratchpadFalRender" in mappings
    assert "ScratchpadLLMPartner" in mappings
    assert display == {}
    assert Path(web_dir).resolve() == (repo_root / "web/comfy_extension").resolve()
    assert sys.modules["_scratchpad_edit_studio"].REPO.resolve() == repo_root.resolve()


def test_detect_comfy_root_supports_comfy_desktop_v2_installations_json(tmp_path, monkeypatch):
    import install_studio

    installations = tmp_path / "installations.json"
    older_dir = tmp_path / "OlderComfy"
    (older_dir / "custom_nodes").mkdir(parents=True)
    adopted_dir = tmp_path / "AdoptedComfy"
    (adopted_dir / "custom_nodes").mkdir(parents=True)
    wrapper_dir = tmp_path / "WrapperInstall"
    (wrapper_dir / "ComfyUI/custom_nodes").mkdir(parents=True)
    removed_dir = tmp_path / "RemovedComfy"
    (removed_dir / "custom_nodes").mkdir(parents=True)

    installations.write_text(
        json.dumps([
            {"sourceId": "cloud", "status": "installed", "lastLaunchedAt": 9999},
            {"sourceId": "standalone", "status": "removed", "installPath": str(removed_dir), "lastLaunchedAt": 8000},
            {"sourceId": "standalone", "status": "installed", "installPath": str(older_dir), "lastLaunchedAt": 100},
            {
                "sourceId": "standalone",
                "status": "installed",
                "installPath": str(wrapper_dir),
                "adoptedBaseDir": str(adopted_dir),
                "lastLaunchedAt": 500,
            },
        ]),
        encoding="utf-8",
    )

    monkeypatch.setattr(install_studio, "_desktop_config_paths", lambda: [installations])
    assert install_studio.detect_comfy_root() == adopted_dir.resolve()

    # Fresh non-adopted v2 install: installPath wraps ComfyUI/ and sibling .venv/bin/python3
    fresh_install = tmp_path / "FreshInstall"
    fresh_comfy = fresh_install / "ComfyUI"
    (fresh_comfy / "custom_nodes").mkdir(parents=True)
    sibling_py = fresh_install / ".venv/bin/python3"
    sibling_py.parent.mkdir(parents=True)
    sibling_py.write_text("", encoding="utf-8")

    installations.write_text(
        json.dumps([
            {"sourceId": "standalone", "status": "installed", "installPath": str(fresh_install), "lastLaunchedAt": 1000},
        ]),
        encoding="utf-8",
    )
    monkeypatch.setattr(install_studio.sys, "platform", "darwin")
    detected = install_studio.detect_comfy_root()
    assert detected == fresh_comfy.resolve()
    assert install_studio.detect_python(detected) == sibling_py.resolve()


def test_find_uv_checks_comfy_desktop_v2_bundle_paths(tmp_path, monkeypatch):
    import install_studio

    monkeypatch.setattr(install_studio.sys, "platform", "darwin")
    darwin_paths = [p.as_posix() for p in install_studio._bundled_uv_paths()]
    assert "/Applications/Comfy Desktop.app/Contents/Resources/bootstrap-python/bin/uv" in darwin_paths

    fake_uv = tmp_path / "Comfy Desktop.app/Contents/Resources/bootstrap-python/bin/uv"
    fake_uv.parent.mkdir(parents=True)
    fake_uv.write_text("", encoding="utf-8")

    monkeypatch.setattr(install_studio.shutil, "which", lambda name: None)
    monkeypatch.setattr(install_studio, "_bundled_uv_paths", lambda: [tmp_path / "missing/uv", fake_uv])
    assert install_studio._find_uv() == str(fake_uv)


def test_install_command_avoids_clt_popup_and_supports_comfy_desktop_v2():
    script = (Path(__file__).resolve().parents[1] / "install.command").read_text(encoding="utf-8")
    assert "Comfy Desktop.app/Contents/Resources/bootstrap-python/bin/python3" in script
    assert "Comfy Desktop.app/Contents/Resources/bootstrap-python/bin/uv" in script
    assert "xcode-select -p" in script
    assert "install_studio.detect_comfy_root()" in script


def test_desktop_v2_last_session_standalone_uv_and_windows_ps1_bundle(tmp_path, monkeypatch):
    import install_studio
    import build_scratchpad_beta
    from zipfile import ZipFile

    desktop_v2_dir = tmp_path / "Comfy Desktop"
    desktop_v2_dir.mkdir()
    parent_a = tmp_path / "ComfyOld"
    (parent_a / "ComfyUI/custom_nodes").mkdir(parents=True)
    parent_b = tmp_path / "ComfyActive"
    (parent_b / "ComfyUI/custom_nodes").mkdir(parents=True)
    (parent_b / "ComfyUI/main.py").write_text("", encoding="utf-8")
    win_uv = parent_b / "standalone-env/uv.exe"
    mac_uv = parent_b / "standalone-env/bin/uv"
    win_uv.parent.mkdir(parents=True)
    win_uv.write_text("", encoding="utf-8")
    mac_uv.parent.mkdir(parents=True)
    mac_uv.write_text("", encoding="utf-8")

    inst_file = desktop_v2_dir / "installations.json"
    inst_file.write_text(json.dumps([
        {"id": "inst-old", "sourceId": "standalone", "status": "installed", "installPath": str(parent_a), "lastLaunchedAt": 500},
        {"id": "inst-active", "sourceId": "standalone", "status": "installed", "installPath": str(parent_b), "lastLaunchedAt": 100},
    ]), encoding="utf-8")
    (desktop_v2_dir / "last-session.json").write_text(json.dumps({"installationId": "inst-active"}), encoding="utf-8")

    monkeypatch.setattr(install_studio, "_desktop_config_paths", lambda: [inst_file])
    assert install_studio.detect_comfy_root() == (parent_b / "ComfyUI").resolve()

    installed = install_studio.install(parent_b)
    assert installed == (parent_b / "ComfyUI").resolve()
    assert (parent_b / "ComfyUI/custom_nodes/scratchpad/__init__.py").is_file()

    monkeypatch.setattr(sys, "platform", "win32")
    assert Path(install_studio._find_uv(parent_b)) == win_uv.resolve()
    monkeypatch.setattr(sys, "platform", "darwin")
    assert Path(install_studio._find_uv(parent_b / "ComfyUI")) == mac_uv.resolve()

    archive = tmp_path / "scratchpad-v2.zip"
    build_scratchpad_beta.build(archive)
    with ZipFile(archive) as bundle:
        names = set(bundle.namelist())
        assert {"tools/install_windows.ps1", "install.bat", "install.command"}.issubset(names)
        assert (bundle.getinfo("install.command").external_attr >> 16) & 0o111 == 0o111


def test_export_pbr_pack_names_maps_cleanly_and_excludes_secrets(tmp_path):
    from studio_bundles import export_pbr_pack
    import base64

    workspace = Workspace(tmp_path / "src", "http://localhost")
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), (120, 140, 160)).save(buf, format="PNG")
    project = workspace.create({"image": base64.b64encode(buf.getvalue()).decode(), "name": "Concrete Study"})
    folder = workspace.path(project["id"])
    (folder / "config.ini").write_text("FAL_KEY=secret", encoding="utf-8")

    recipe_id = "recipe-" + str(uuid.uuid4())
    other_id = "recipe-" + str(uuid.uuid4())
    maps = [
        ("m1", "BASECOLOR"),
        ("m2", "BASECOLOR"),
        ("m3", "NORMAL"),
        ("m4", "ROUGHNESS"),
        ("m5", "METALNESS"),
        ("m6", "HEIGHT"),
    ]
    project["stages"] = []
    for sid, map_type in maps:
        (folder / f"{sid}.png").write_bytes(buf.getvalue())
        project["stages"].append({
            "id": sid,
            "operation": "pbr_extract",
            "file": f"{sid}.png",
            "recipe_id": recipe_id,
            "batch_id": "batch-latest",
            "map_type": map_type,
        })
    (folder / "other.png").write_bytes(buf.getvalue())
    project["stages"].append({
        "id": "other",
        "operation": "pbr_extract",
        "file": "other.png",
        "recipe_id": other_id,
        "batch_id": "batch-other",
        "map_type": "NORMAL",
    })

    archive = io.BytesIO()
    pack_name, count = export_pbr_pack(folder, project, recipe_id, archive)
    assert pack_name == "concrete_study-pbr-pack.zip"
    assert count == 6
    with ZipFile(archive) as bundle:
        assert sorted(bundle.namelist()) == [
            "concrete_study_basecolor_1.png",
            "concrete_study_basecolor_2.png",
            "concrete_study_height.png",
            "concrete_study_metalness.png",
            "concrete_study_normal.png",
            "concrete_study_roughness.png",
        ]
        assert not any("config.ini" in n or "project.json" in n for n in bundle.namelist())
