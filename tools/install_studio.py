"""Install Scratchpad into a ComfyUI instance without modifying its workflows or other extensions."""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
ENTRYPOINT = "comfyui_nodes/edit_studio/__init__.py"
STUDIO_FILES = (
    "tools/edit_workspace.py", "tools/studio_media.py", "tools/studio_cost.py", "tools/studio_models.py",
    "tools/studio_credentials.py", "tools/studio_bundles.py", "tools/studio_comfy_graph.py",
    "tools/update_fal_catalog.py", "tools/scratchpad_nodes.py",
    "catalog/fal_endpoint_catalog.json", "catalog/studio_recipes.json", "catalog/workshop_templates.json",
    "web/edit_workspace/index.html", "web/edit_workspace/icons.js", "web/edit_workspace/app.js", "web/edit_workspace/recipes.js", "web/edit_workspace/style.css",
    "web/comfy_extension/edit_studio.js", "web/edit_workspace/review.js", "web/edit_workspace/scratchpad.js",
    "web/edit_workspace/sharing.js", "web/edit_workspace/wiring.js", "web/edit_workspace/templates.js",
    "web/edit_workspace/mesh-viewer.bundle.js", "web/edit_workspace/three.LICENSE",
)


def is_valid_comfy_root(path):
    candidate = Path(path)
    return (candidate / "main.py").is_file() or (candidate / "custom_nodes").is_dir()


def _desktop_config_paths():
    if sys.platform == "win32":
        roots = [os.environ.get("APPDATA"), os.environ.get("LOCALAPPDATA")]
        paths = []
        for r in roots:
            if r:
                base = Path(r)
                paths.extend([
                    base / "Comfy Desktop/installations.json",
                    base / "ComfyUI/config.json",
                ])
        return paths
    if sys.platform == "darwin":
        return [
            Path.home() / "Library/Application Support/Comfy Desktop/installations.json",
            Path.home() / "Library/Application Support/ComfyUI/config.json",
        ]
    return [
        Path.home() / ".config/Comfy Desktop/installations.json",
        Path.home() / ".config/ComfyUI/config.json",
    ]


def _read_config_paths(config_path):
    try:
        if not config_path.is_file():
            return []
        data = json.loads(config_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if isinstance(data, dict):
        base = data.get("basePath")
        if isinstance(base, str) and base.strip():
            return [Path(base).expanduser()]
        return []
    if isinstance(data, list):
        entries = [
            entry for entry in data
            if isinstance(entry, dict)
            and entry.get("sourceId") != "cloud"
            and entry.get("status", "installed") == "installed"
        ]
        entries.sort(key=lambda entry: entry.get("lastLaunchedAt") or 0, reverse=True)
        paths = []
        for entry in entries:
            adopted = entry.get("adoptedBaseDir")
            if isinstance(adopted, str) and adopted.strip():
                paths.append(Path(adopted).expanduser())
            install_path = entry.get("installPath")
            if isinstance(install_path, str) and install_path.strip():
                root = Path(install_path).expanduser()
                paths.extend([root / "ComfyUI", root])
        return paths
    return []


def _read_config_base_path(config_path):
    paths = _read_config_paths(config_path)
    return paths[0] if paths else None


def detect_comfy_root():
    candidates = []
    for cfg in _desktop_config_paths():
        candidates.extend(_read_config_paths(cfg))
    candidates.extend([
        Path.home() / "Documents/ComfyUI",
        Path.home() / "ComfyUI",
    ])
    if sys.platform == "win32" and os.environ.get("LOCALAPPDATA"):
        candidates.append(Path(os.environ["LOCALAPPDATA"]) / "Programs/@comfyorgcomfyui-electron/resources/ComfyUI")
    for candidate in candidates:
        if is_valid_comfy_root(candidate):
            return candidate.resolve()
    return None


def detect_python(comfy_root):
    root = Path(comfy_root).expanduser().resolve()
    if sys.platform == "win32":
        candidates = (
            root / ".venv/Scripts/python.exe",
            root.parent / ".venv/Scripts/python.exe",
            root.parent / "python_embeded/python.exe",
        )
    else:
        candidates = (
            root / ".venv/bin/python",
            root / ".venv/bin/python3",
            root.parent / ".venv/bin/python",
            root.parent / ".venv/bin/python3",
        )
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return None


def _bundled_uv_paths():
    if sys.platform == "win32" and os.environ.get("LOCALAPPDATA"):
        programs = Path(os.environ["LOCALAPPDATA"]) / "Programs"
        return [
            programs / "Comfy Desktop/resources/bootstrap-python/Scripts/uv.exe",
            programs / "Comfy Desktop/resources/uv/win/uv.exe",
            programs / "@comfyorgcomfyui-electron/resources/uv/win/uv.exe",
        ]
    if sys.platform == "darwin":
        return [
            Path("/Applications/Comfy Desktop.app/Contents/Resources/bootstrap-python/bin/uv"),
            Path("/Applications/Comfy Desktop.app/Contents/Resources/uv/macos/uv"),
            Path("/Applications/ComfyUI.app/Contents/Resources/bootstrap-python/bin/uv"),
            Path("/Applications/ComfyUI.app/Contents/Resources/uv/macos/uv"),
            Path.home() / "Applications/Comfy Desktop.app/Contents/Resources/bootstrap-python/bin/uv",
            Path.home() / "Applications/ComfyUI.app/Contents/Resources/uv/macos/uv",
        ]
    return []


def _find_uv():
    found = shutil.which("uv")
    if found:
        return found
    for bundled in _bundled_uv_paths():
        if bundled.is_file():
            return str(bundled)
    return None


def install_dependencies(python_exe, requirements=ROOT / "requirements.txt"):
    uv = _find_uv()
    if uv:
        cmd = [uv, "pip", "install", "--python", str(python_exe), "-r", str(requirements)]
    else:
        cmd = [str(python_exe), "-m", "pip", "install", "-r", str(requirements)]
    subprocess.run(cmd, check=True)


def install(comfy_root):
    comfy_root = Path(comfy_root).expanduser().resolve()
    if not is_valid_comfy_root(comfy_root):
        raise ValueError("Choose the ComfyUI directory containing main.py or custom_nodes.")
    extension = comfy_root / "custom_nodes/scratchpad"
    legacy = comfy_root / "custom_nodes/grw-edit-studio"
    if legacy.is_dir() and not legacy.is_symlink():
        shutil.rmtree(legacy)
    package = extension / "studio"
    extension.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / ENTRYPOINT, extension / "__init__.py")
    for name in STUDIO_FILES:
        destination = package / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / name, destination)
    print(f"Scratchpad installed at {extension}. Restart ComfyUI Desktop.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--comfy-root", type=Path, default=None, help="ComfyUI directory (auto-detected if omitted)")
    parser.add_argument("--install-deps", action="store_true", help="Install requirements.txt into ComfyUI Python first")
    args = parser.parse_args()
    target = args.comfy_root or detect_comfy_root()
    if target is None:
        raise SystemExit(
            "Could not auto-detect your ComfyUI directory. Pass --comfy-root <path-to-ComfyUI> "
            "(containing main.py or custom_nodes)."
        )
    if args.install_deps:
        py = detect_python(target) or Path(sys.executable)
        install_dependencies(py)
    install(target)
