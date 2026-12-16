import base64
import io
import json
from pathlib import Path
import sys

import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from edit_workspace import Workspace
from tools.update_fal_catalog import build_catalog


def encoded(value, size=(8, 6)):
    buffer = io.BytesIO()
    Image.new("L", size, value).save(buffer, format="PNG")
    return base64.b64encode(buffer.getvalue()).decode()


def test_saved_mask_revisions_survive_reopening(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"image": encoded(80), "name": "Test"})
    workspace.save_mask(project, {"mask": encoded(255)})
    first = project["mask"]
    workspace.save_mask(project, {"mask": encoded(0)})
    reopened = Workspace(tmp_path, workspace.url).read(project["id"])
    assert reopened["mask_revision"] == 2
    assert reopened["mask"] != first
    with Image.open(workspace.path(project["id"]) / first) as mask:
        assert mask.getextrema() == (255, 255)
    with pytest.raises(ValueError, match="dimensions"):
        workspace.save_mask(project, {"mask": encoded(0, size=(2, 2))})


def test_trash_hides_project_and_restore_preserves_its_files(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"name": "Scratch study", "image": encoded(80)})
    workspace.save_mask(project, {"mask": encoded(255)})
    project["stages"].append({"id": "stage-a", "file": "a.png"})
    directory = workspace.path(project["id"])
    (directory / "a.png").write_bytes(b"stage")
    project["job"] = {"id": "running"}
    workspace.save(project)
    with pytest.raises(ValueError, match="active stage"):
        workspace.set_trashed(project["id"], True)
    project["job"] = None
    workspace.save(project)

    trashed = workspace.set_trashed(project["id"], True)
    assert trashed["trashed_at"]
    reopened = Workspace(tmp_path, workspace.url)
    assert reopened.list_projects() == []
    assert reopened.list_projects(trashed=True) == [trashed]
    with pytest.raises(ValueError, match="Restore"):
        reopened.read(project["id"])
    assert reopened.set_trashed(project["id"], False) == project
    assert reopened.list_projects() == [project]
    assert reopened.list_projects(trashed=True) == []
    assert (directory / "a.png").read_bytes() == b"stage"
    assert (directory / project["mask"]).is_file()


def test_empty_selection_blocks_paid_edit_before_submission(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"image": encoded(80)})
    with pytest.raises(ValueError, match="Paint or segment"):
        workspace.graph(project, {"operation": "remove", "prompt": "Canopy"}, "test")
    assert project["job"] is None


def test_catalog_retains_categories_beyond_existing_media_nodes():
    catalog = build_catalog([{"endpoint_id": "example/speech", "metadata": {
        "category": "text-to-speech", "display_name": "Speech", "status": "active"}}])
    assert catalog["categories"]["text-to-speech"] == ["example/speech"]
    assert catalog["models"]["example/speech"]["category"] == "text-to-speech"


def test_desktop_shared_paths_keep_projects_and_resolve_outputs(tmp_path):
    legacy = Workspace(tmp_path / "runtime", "http://localhost:8188")
    project = legacy.create({"image": encoded(80)})
    workspace = Workspace(legacy.root, legacy.url, input_dir=tmp_path / "shared-input",
                          output_dir=tmp_path / "shared-output")
    project = workspace.read(project["id"])
    assert (legacy.path(project["id"]) / "source.png").exists()
    assert workspace.path(project["id"]).is_relative_to(tmp_path / "shared-input")
    graph = workspace.graph(project, {"operation": "export", "stage": "source"}, "export")
    assert (workspace.input / graph["1"]["inputs"]["image"]).is_file()
    workspace.output.mkdir()
    Image.new("RGB", (8, 6), 120).save(workspace.output / "export.png")
    (workspace.path(project["id"]) / "export.json").write_text(json.dumps({"base_stage": None}))
    project["job"] = {"id": "export", "operation": "export", "prompt_id": "prompt"}
    workspace.api = lambda route: {"prompt": {"status": {"status_str": "success"},
        "outputs": {"9": {"images": [{"subfolder": "", "filename": "export.png"}]}}}}
    result = workspace.poll(project)
    assert result["stages"][0]["width"] == 8
    assert (workspace.path(project["id"]) / "export.png").exists()


def test_selection_keeps_each_render_mask_and_edits_use_that_render(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"image": encoded(80)})
    directory = workspace.path(project["id"])
    for slot, color in [("a", 100), ("b", 120)]:
        Image.new("RGB", (8, 6), color).save(directory / (slot + ".png"))
        project["stages"].append({"id": slot, "operation": "render_" + slot, "file": slot + ".png"})
    workspace.select(project, "a")
    workspace.save_mask(project, {"mask": encoded(255)})
    mask_a = project["mask"]
    workspace.select(project, "b")
    with Image.open(directory / project["mask"]) as mask:
        assert mask.getextrema() == (0, 0)
    workspace.select(project, "a")
    assert project["mask"] == mask_a
    graph = workspace.graph(project, {"operation": "edit", "endpoint": "fal-ai/flux-2-pro/edit",
                                      "prompt": "Terracotta"}, "test")
    assert graph["1"]["inputs"]["image"].endswith("/a.png")
    assert graph["2"]["inputs"]["image"].endswith("/" + mask_a)
    render = workspace.graph(project, {"operation": "render_b", "endpoint": "fal-ai/flux-2-pro/edit",
                                       "prompt": "Blue hour"}, "test-render")
    assert render["1"]["inputs"]["image"].endswith("/source.png")
    assert "image_2" not in render["4"]["inputs"]


def test_edit_validation_compares_against_saved_parent_render(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"image": encoded(80)})
    directory = workspace.path(project["id"])
    Image.new("RGB", (8, 6), 120).save(directory / "a.png")
    project["stages"].append({"id": "a", "operation": "render_a", "file": "a.png"})
    workspace.select(project, "a")
    mask = Image.new("L", (8, 6))
    mask.putpixel((0, 0), 255)
    buffer = io.BytesIO()
    mask.save(buffer, format="PNG")
    workspace.save_mask(project, {"mask": base64.b64encode(buffer.getvalue()).decode()})
    result = Image.new("RGB", (8, 6), 120)
    result.putpixel((0, 0), (150, 150, 150))
    output = tmp_path / "output"
    output.mkdir()
    result.save(output / "result.png")
    snapshot = {"base_file": "a.png", "base_stage": "a", "mask": project["mask"]}
    (directory / "run.json").write_text(json.dumps(snapshot))
    project["job"] = {"id": "run", "operation": "edit", "prompt_id": "pid"}
    workspace.api = lambda route: {"pid": {"status": {"status_str": "success"},
        "outputs": {"9": {"images": [{"subfolder": "", "filename": "result.png"}]}}}}
    reopened = workspace.poll(project)
    assert "error" not in reopened
    assert reopened["stages"][-1]["base_stage"] == "a"
    assert reopened["stages"][-1]["outside_changed_pixels"] == 0


def test_canvas_preferences_and_source_export_survive_reopening(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"image": encoded(80)})
    canvas = {"version": 1, "options": {"a": {"prompt": "Daylight"}}, "view": {"x": 18, "y": 20, "zoom": 0.7}}
    workspace.save_canvas(project, {"canvas": canvas})
    assert workspace.read(project["id"])["canvas"] == canvas
    graph = workspace.graph(project, {"operation": "export", "stage": "source"}, "local-export")
    assert graph["9"]["inputs"]["images"] == ["1", 0]
    assert not any(node["class_type"].startswith("Fal") for node in graph.values())
