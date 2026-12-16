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
