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


def test_rename_updates_project_name_and_rejects_blank(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"image": encoded(80), "name": "Old Name"})
    renamed = workspace.rename(project, "  New Studio Study  ")
    assert renamed["name"] == "New Studio Study"
    assert workspace.read(project["id"])["name"] == "New Studio Study"
    with pytest.raises(ValueError, match="project name"):
        workspace.rename(project, "   ")


def test_draft_creation_and_project_summaries_sorted_newest_first(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    older = workspace.create({"image": encoded(80), "name": "Older Saved"})
    assert "draft" not in older
    assert older["created_at"]
    assert older["updated_at"] == older["created_at"]

    draft = workspace.create({"image": encoded(120), "name": "Draft Study", "draft": True})
    assert draft["draft"] is True

    sketch = workspace.pavilion_sketch()
    assert sketch["draft"] is True

    # Explicit timestamps so ordering is deterministic regardless of clock resolution.
    older["updated_at"] = "2026-01-01T00:00:00+00:00"
    older["stages"].extend([
        {"id": "s1", "operation": "render_a", "file": "render.png"},
        {"id": "s2", "operation": "segment", "file": "seg.png"},
        {"id": "s3", "operation": "video", "media_type": "video", "file": "clip.mp4", "preview_file": "render.png"},
    ])
    older["canvas"]["recipes"] = [{"id": "r1"}, {"id": "r2"}]
    workspace.save(older)

    draft["updated_at"] = "2026-01-02T00:00:00+00:00"
    draft["stages"].append({"id": "v1", "operation": "video", "media_type": "video", "file": "v.mp4", "preview_file": "source.png"})
    workspace.save(draft)

    sketch["updated_at"] = "2026-01-03T00:00:00+00:00"
    workspace.save(sketch)

    # list_projects() must NOT inject summary-only keys.
    raw_projects = workspace.list_projects()
    assert [p["id"] for p in raw_projects] == [sketch["id"], draft["id"], older["id"]]
    assert "preview_file" not in raw_projects[0]

    summaries = workspace.list_project_summaries()
    assert [s["id"] for s in summaries] == [sketch["id"], draft["id"], older["id"]]

    by_id = {s["id"]: s for s in summaries}
    assert by_id[sketch["id"]]["draft"] is True
    assert by_id[sketch["id"]]["preview_file"] == "source.png"
    assert by_id[sketch["id"]]["stage_count"] == 0
    assert by_id[sketch["id"]]["card_count"] == 0

    assert by_id[draft["id"]]["draft"] is True
    assert by_id[draft["id"]]["preview_file"] == "source.png"
    assert by_id[draft["id"]]["stage_count"] == 1

    assert by_id[older["id"]]["draft"] is False
    assert by_id[older["id"]]["preview_file"] == "render.png"
    assert by_id[older["id"]]["stage_count"] == 3
    assert by_id[older["id"]]["card_count"] == 2
    assert by_id[older["id"]]["updated_at"] == "2026-01-01T00:00:00+00:00"


def test_promote_clears_draft_and_optionally_renames(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    draft = workspace.create({"image": encoded(80), "name": "Quick Draft", "draft": True})
    draft["updated_at"] = "2026-01-01T00:00:00+00:00"
    workspace.save(draft)

    promoted = workspace.promote(draft, "  Promoted Study  ")
    assert "draft" not in promoted
    assert promoted["name"] == "Promoted Study"
    assert promoted["updated_at"] > "2026-01-01T00:00:00+00:00"
    reloaded = workspace.read(draft["id"])
    assert "draft" not in reloaded
    assert reloaded["name"] == "Promoted Study"

    draft2 = workspace.create({"image": encoded(80), "name": "Keep Name", "draft": True})
    promoted2 = workspace.promote(draft2, "   ")
    assert "draft" not in promoted2
    assert promoted2["name"] == "Keep Name"


def test_duplicate_clones_files_under_new_uuid_without_job_or_draft(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"image": encoded(80), "name": "Original " + ("X" * 95), "draft": True})
    src_dir = workspace.path(project["id"])
    (src_dir / "stage-1.png").write_bytes(b"imgdata")
    (src_dir / "stale.tmp").write_bytes(b"temp")
    project["stages"].append({"id": "stage-1", "operation": "render_a", "file": "stage-1.png"})
    project["job"] = {"id": "active-job", "operation": "edit"}
    project["trashed_at"] = "2026-01-01T00:00:00+00:00"
    workspace.save(project)

    cloned = workspace.duplicate(project)
    assert cloned["id"] != project["id"]
    assert cloned["name"] == project["name"][:88] + " (copy)"
    assert cloned["job"] is None
    assert "draft" not in cloned
    assert "trashed_at" not in cloned
    assert cloned["stages"] == project["stages"]

    dest_dir = workspace.path(cloned["id"])
    assert (dest_dir / "source.png").is_file()
    assert (dest_dir / "stage-1.png").read_bytes() == b"imgdata"
    assert not (dest_dir / "stale.tmp").exists()
    assert project["job"] == {"id": "active-job", "operation": "edit"}
    assert project["draft"] is True


def test_purge_deletes_saved_and_trashed_and_rejects_active_job(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    saved = workspace.create({"image": encoded(80), "name": "Saved"})
    trashed = workspace.create({"image": encoded(90), "name": "Trashed"})
    workspace.set_trashed(trashed["id"], True)
    busy = workspace.create({"image": encoded(100), "name": "Busy"})
    busy["job"] = {"id": "running", "operation": "render_a"}
    workspace.save(busy)

    with pytest.raises(ValueError, match="active stage"):
        workspace.purge(busy["id"])
    assert workspace.path(busy["id"]).is_dir()

    assert workspace.purge(saved["id"]) == {"deleted": saved["id"]}
    assert not workspace.path(saved["id"]).exists()

    assert workspace.purge(trashed["id"]) == {"deleted": trashed["id"]}
    assert not workspace.path(trashed["id"]).exists()


def test_clear_drafts_keeps_keep_id_saved_and_busy_projects(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    saved = workspace.create({"image": encoded(80), "name": "Saved"})
    keep_draft = workspace.create({"image": encoded(80), "name": "Keep Draft", "draft": True})
    drop_draft = workspace.create({"image": encoded(80), "name": "Drop Draft", "draft": True})
    busy_draft = workspace.create({"image": encoded(80), "name": "Busy Draft", "draft": True})
    busy_draft["job"] = {"id": "running"}
    workspace.save(busy_draft)
    trashed_draft = workspace.create({"image": encoded(80), "name": "Trashed Draft", "draft": True})
    workspace.set_trashed(trashed_draft["id"], True)

    result = workspace.clear_drafts(keep_id=keep_draft["id"])
    assert result == {"removed": 1}
    assert not workspace.path(drop_draft["id"]).exists()
    assert workspace.path(saved["id"]).is_dir()
    assert workspace.path(keep_draft["id"]).is_dir()
    assert workspace.path(busy_draft["id"]).is_dir()
    assert workspace.path(trashed_draft["id"]).is_dir()


def test_empty_trash_deletes_only_trashed_projects(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    active = workspace.create({"image": encoded(80), "name": "Active"})
    trashed_a = workspace.create({"image": encoded(90), "name": "Trashed A"})
    trashed_b = workspace.create({"image": encoded(100), "name": "Trashed B", "draft": True})
    workspace.set_trashed(trashed_a["id"], True)
    workspace.set_trashed(trashed_b["id"], True)

    result = workspace.empty_trash()
    assert result == {"removed": 2}
    assert not workspace.path(trashed_a["id"]).exists()
    assert not workspace.path(trashed_b["id"]).exists()
    assert workspace.path(active["id"]).is_dir()
    assert workspace.list_project_summaries(trashed=True) == []
    assert [p["id"] for p in workspace.list_project_summaries()] == [active["id"]]


def test_poll_recovers_orphaned_job_after_comfy_restart(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"image": encoded(80), "name": "Interrupted Run"})
    project["job"] = {"id": "run-123", "operation": "sketch_render", "prompt_id": "pid-999", "state": "running"}
    workspace.save(project)

    workspace.api = lambda route: {} if route.startswith("/history/") else {
        "queue_running": [[0, "pid-999"]], "queue_pending": []
    }
    still_running = workspace.poll(workspace.read(project["id"]))
    assert still_running["job"]["prompt_id"] == "pid-999"
    assert not still_running.get("error")

    workspace.api = lambda route: {} if route.startswith("/history/") else {
        "queue_running": [], "queue_pending": []
    }
    recovered = workspace.poll(workspace.read(project["id"]))
    assert recovered["job"] is None
    assert "interrupted" in recovered["error"].lower()
    persisted = workspace.read(project["id"])
    assert persisted["job"] is None
    assert "interrupted" in persisted["error"].lower()


def test_run_records_job_telemetry_and_clears_on_completion(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"image": encoded(80), "name": "Telemetry Run"})
    (tmp_path / "output").mkdir()
    Image.new("RGB", (8, 6), 120).save(tmp_path / "output" / "export.png")

    def fake_api(route, payload=None):
        if route == "/prompt":
            return {"prompt_id": "pid-telemetry"}
        if route == "/history/pid-telemetry":
            return {"pid-telemetry": {"status": {"status_str": "success"},
                "outputs": {"9": {"images": [{"subfolder": "", "filename": "export.png"}]}}}}
        raise AssertionError(f"Unexpected route: {route}")

    workspace.api = fake_api
    project = workspace.run(
        project,
        {"operation": "export", "stage": "source", "recipe_id": "recipe-abc", "endpoint": None},
    )
    assert project["job"]["recipe_id"] == "recipe-abc"
    assert project["job"]["started_at"]
    assert "endpoint" in project["job"]

    completed = workspace.poll(project)
    assert completed["job"] is None
    assert len(completed["stages"]) == 1


def test_aspect_ratio_and_seed_in_text_image_and_render_graphs(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"image": encoded(80), "name": "Aspect & Seed"})

    text_graph = workspace.graph(
        project,
        {
            "operation": "text_image",
            "endpoint": "blackforestlabs/flux-3.1/text-to-image",
            "prompt": "Warm courtyard pavilion",
            "aspect_ratio": "16:9",
            "seed": 777,
        },
        "txt-16-9",
    )
    assert text_graph["4"]["inputs"]["aspect_ratio"] == "16:9"
    assert text_graph["4"]["inputs"]["seed"] == 777
    assert json.loads(text_graph["4"]["inputs"]["extra_arguments"])["image_size"] == {
        "width": 1344,
        "height": 768,
    }

    nb_graph = workspace.graph(
        project,
        {
            "operation": "text_image",
            "endpoint": "google/nano-banana-3",
            "prompt": "Minimalist concrete gallery",
            "aspect_ratio": "16:9",
        },
        "nb-16-9",
    )
    assert json.loads(nb_graph["4"]["inputs"]["extra_arguments"])["aspect_ratio"] == "16:9"
    assert nb_graph["4"]["inputs"]["seed"] == -1

    render_graph = workspace.graph(
        project,
        {
            "operation": "render",
            "endpoint": "blackforestlabs/flux-3.1/edit-image",
            "prompt": "Golden hour light",
            "aspect_ratio": "16:9",
            "seed": 999,
        },
        "ren-16-9",
    )
    assert render_graph["4"]["inputs"]["aspect_ratio"] == "16:9"
    assert render_graph["4"]["inputs"]["seed"] == 999
    assert json.loads(render_graph["4"]["inputs"]["extra_arguments"])["image_size"] == {
        "width": 1344,
        "height": 768,
    }
    assert render_graph["5"]["inputs"]["width"] == 1344
    assert render_graph["5"]["inputs"]["height"] == 768


def test_custom_templates_save_list_and_delete_roundtrip(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    builtin_path = Path(__file__).resolve().parents[1] / "catalog/workshop_templates.json"
    baseline = workspace.list_templates(builtin_path)
    baseline_count = len(baseline["templates"])

    with pytest.raises(ValueError, match="template name"):
        workspace.save_template({"title": "   ", "cards": [{"recipe_id": "image-edit"}]})
    with pytest.raises(ValueError, match="1 and 12"):
        workspace.save_template({"title": "Empty", "cards": []})

    saved = workspace.save_template({
        "title": "Dusk Facade Study",
        "group": "Architecture",
        "start_mode": "sketch",
        "description": "Custom dusk edit and upscale workflow.",
        "cards": [
            {"recipe_id": "image-edit", "endpoint": "blackforestlabs/flux-3.1/edit-image", "prompt": "Dusk light", "link_from": "source", "x": 400, "y": 100},
            {"recipe_id": "upscale", "endpoint": "topaz/upscale/image/precision", "prompt": "", "link_from": 0, "x": 780, "y": 100},
        ],
    })
    assert saved["id"].startswith("custom-")
    assert saved["custom"] is True
    assert saved["mode"] == "freeform"

    listed = workspace.list_templates(builtin_path)
    assert len(listed["templates"]) == baseline_count + 1
    assert listed["templates"][-1]["id"] == saved["id"]
    assert listed["templates"][-1]["custom"] is True

    deleted = workspace.delete_template(saved["id"])
    assert deleted == {"deleted": saved["id"]}
    assert len(workspace.list_templates(builtin_path)["templates"]) == baseline_count

    with pytest.raises(ValueError, match="not found"):
        workspace.delete_template(saved["id"])


def test_non_masked_operations_accept_different_aspect_ratio_stage(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"image": encoded(80, size=(8, 6)), "name": "Aspect Flex"})
    directory = workspace.path(project["id"])
    Image.new("RGB", (16, 9), 110).save(directory / "wide.png")
    project["stages"].append({"id": "wide", "operation": "render", "file": "wide.png", "width": 16, "height": 9})

    for op in ("render", "sketch_render", "depth", "material_id", "detect", "pbr_extract", "background", "segment"):
        ctx = workspace.run_context(project, {"operation": op, "input_stage": "wide"})
        assert ctx["active_base"] == "wide"
        assert workspace.base_file(ctx) == "wide.png"

    for masked_op in ("edit", "remove", "cutout"):
        with pytest.raises(ValueError, match="original-size"):
            workspace.run_context(project, {"operation": masked_op, "input_stage": "wide"})


def test_vision_and_pbr_graphs_and_multimap_poll(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"image": encoded(80, size=(16, 12)), "name": "Vision & PBR"})

    depth_graph = workspace.graph(
        project,
        {"operation": "depth", "endpoint": "fal-ai/image-preprocessors/depth-anything/v2"},
        "depth-1",
    )
    assert set(depth_graph) == {"1", "4", "9", "10"}
    assert depth_graph["4"]["inputs"]["prompt"] == ""
    assert depth_graph["4"]["inputs"]["seed"] == -1
    assert depth_graph["4"]["inputs"]["image_1"] == ["1", 0]

    mat_graph = workspace.graph(
        project,
        {"operation": "material_id", "endpoint": "fal-ai/sam2/auto-segment"},
        "mat-1",
    )
    assert set(mat_graph) == {"1", "4", "9", "10"}
    assert json.loads(mat_graph["4"]["inputs"]["extra_arguments"]) == {"output_format": "png"}

    detect_graph = workspace.graph(
        project,
        {"operation": "detect", "endpoint": "fal-ai/florence-2-large/open-vocabulary-detection"},
        "det-1",
    )
    assert set(detect_graph) == {"1", "4", "9", "10"}
    assert detect_graph["4"]["inputs"]["prompt"] == "windows, roof, facade, trees, person"

    pbr_text_graph = workspace.graph(
        project,
        {
            "operation": "pbr_text",
            "endpoint": "fal-ai/patina/material",
            "prompt": "weathered board-formed concrete",
            "seed": 123,
        },
        "pbr-t1",
    )
    assert set(pbr_text_graph) == {"4", "9", "10"}
    assert pbr_text_graph["4"]["inputs"]["seed"] == 123
    assert json.loads(pbr_text_graph["4"]["inputs"]["extra_arguments"]) == {"output_format": "png"}
    with pytest.raises(ValueError, match="compatible model"):
        workspace.graph(
            project,
            {"operation": "pbr_text", "endpoint": "fal-ai/flux/schnell", "prompt": "concrete"},
            "pbr-bad",
        )

    pbr_ext_graph = workspace.graph(
        project,
        {"operation": "pbr_extract", "endpoint": "fal-ai/patina/material/extract"},
        "pbr-e1",
    )
    assert set(pbr_ext_graph) == {"1", "4", "9", "10"}
    assert pbr_ext_graph["4"]["inputs"]["image_1"] == ["1", 0]
    assert pbr_ext_graph["4"]["inputs"]["prompt"] == "main surface material"
    recipes_doc = json.loads((Path(__file__).resolve().parents[1] / "catalog/studio_recipes.json").read_text(encoding="utf-8"))
    pbr_recipe = next(r for r in recipes_doc["recipes"] if r["id"] == "pbr-extract")
    assert pbr_recipe["prompt"].strip()

    # Run + poll multi-map pbr_text
    workspace.output.mkdir(exist_ok=True)
    for idx, color in enumerate((40, 120, 200)):
        Image.new("RGB", (32, 32), color).save(workspace.output / f"pbr_{idx}.png")

    def fake_api_pbr(route, payload=None):
        if route == "/prompt":
            assert payload["extra_data"]["edit_workspace"]["base_file"] is None
            return {"prompt_id": "pid-pbr"}
        if route == "/history/pid-pbr":
            return {
                "pid-pbr": {
                    "status": {"status_str": "success"},
                    "outputs": {
                        "9": {
                            "images": [
                                {"subfolder": "", "filename": "pbr_0.png"},
                                {"subfolder": "", "filename": "pbr_1.png"},
                                {"subfolder": "", "filename": "pbr_2.png"},
                            ]
                        },
                        "10": {"text": [json.dumps({"map_types": ["basecolor", "normal", "roughness"]})]},
                    },
                }
            }
        raise AssertionError(f"Unexpected route: {route}")

    workspace.api = fake_api_pbr
    project = workspace.run(
        project,
        {
            "operation": "pbr_text",
            "endpoint": "fal-ai/patina/material",
            "prompt": "weathered board-formed concrete",
            "recipe_id": "pbr-material",
        },
    )
    polled = workspace.poll(project)
    assert polled["job"] is None
    assert "error" not in polled
    assert [s["map_type"] for s in polled["stages"]] == ["basecolor", "normal", "roughness"]
    assert all((s["width"], s["height"]) == (32, 32) for s in polled["stages"])

    # Single-image fallback for pbr_extract without map_types JSON
    Image.new("RGB", (24, 24), 90).save(workspace.output / "tex_single.png")

    def fake_api_single(route, payload=None):
        if route == "/prompt":
            return {"prompt_id": "pid-tex"}
        if route == "/history/pid-tex":
            return {
                "pid-tex": {
                    "status": {"status_str": "success"},
                    "outputs": {
                        "9": {"images": [{"subfolder": "", "filename": "tex_single.png"}]},
                        "10": {"text": [""]},
                    },
                }
            }
        raise AssertionError(f"Unexpected route: {route}")

    workspace.api = fake_api_single
    polled = workspace.run(
        polled,
        {
            "operation": "pbr_extract",
            "endpoint": "fal-ai/image-apps-v2/texture-transform",
            "input_stage": "source",
            "recipe_id": "pbr-extract",
        },
    )
    completed = workspace.poll(polled)
    assert completed["job"] is None
    assert "error" not in completed
    assert len(completed["stages"]) == 4
    assert "map_type" not in completed["stages"][-1]
    assert (completed["stages"][-1]["width"], completed["stages"][-1]["height"]) == (24, 24)
