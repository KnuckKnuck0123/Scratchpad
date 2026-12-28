"""Tests for Scratchpad canvas overhaul: live board, multi-image, ref wiring, local crop, parallel jobs, and bundles."""

import base64
import io
import json
from pathlib import Path
import sys
import uuid

import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import edit_workspace
from edit_workspace import Workspace, LIVE_BOARD_ID
from studio_bundles import export_bundle, import_bundle
import studio_cost


def _png_b64(size=(16, 12), color=(120, 140, 160), mode="RGB"):
    buf = io.BytesIO()
    Image.new(mode, size, color).save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def test_live_board_lifecycle_and_snapshot_isolation(tmp_path):
    ws = Workspace(tmp_path, "http://127.0.0.1:8188")

    board1 = ws.get_or_create_live_board()
    assert board1["id"] == LIVE_BOARD_ID
    assert board1["live_board"] is True
    assert board1["canvas"]["hide_source"] is True
    assert board1["jobs"] == {}
    assert board1["job"] is None

    # Excluded from default project list / summaries
    assert ws.list_projects() == []
    assert len(ws.list_projects(include_live_board=True)) == 1

    # Reused across calls
    board1["canvas"]["recipes"] = [{"id": "recipe-" + str(uuid.uuid4()), "type": "text-image", "position": {"x": 100, "y": 100}}]
    ws.save(board1)
    board2 = ws.get_or_create_live_board()
    assert board2["id"] == LIVE_BOARD_ID
    assert len(board2["canvas"]["recipes"]) == 1

    # Add an extra media file
    added = ws.add_media_image(board2, {"image": _png_b64((20, 10)), "name": "Ref A", "recipe_id": board2["canvas"]["recipes"][0]["id"]})
    board2 = added["project"]
    assert len(board2["stages"]) == 1
    media_file = ws.path(LIVE_BOARD_ID) / added["stage"]["file"]
    assert media_file.is_file()

    # Snapshot creates independent saved board without live_board/draft flags
    snap = ws.snapshot_board(board2, "My Concept Board")
    assert snap["id"] != LIVE_BOARD_ID
    assert "live_board" not in snap
    assert "draft" not in snap
    assert snap["name"] == "My Concept Board"
    assert len(snap["stages"]) == 1
    assert [p["id"] for p in ws.list_projects()] == [snap["id"]]

    # Reset clears stages & extra files cleanly
    reset = ws.reset_live_board()
    assert reset["id"] == LIVE_BOARD_ID
    assert reset["stages"] == []
    assert reset["canvas"]["recipes"] == []
    assert reset["canvas"]["hide_source"] is True
    assert not media_file.exists()
    assert (ws.path(LIVE_BOARD_ID) / "source.png").is_file()
    assert (ws.path(LIVE_BOARD_ID) / "mask.png").is_file()
    # Snapshot copy remains untouched
    assert (ws.path(snap["id"]) / added["stage"]["file"]).is_file()


def test_add_media_image_allowed_during_active_job_and_native_aspect_preserved(tmp_path):
    ws = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = ws.create({"image": _png_b64((64, 48)), "name": "Multi-Image"})
    project["jobs"] = {"job-1": {"id": "job-1", "operation": "text_image", "recipe_id": "card-1", "state": "running"}}
    ws._sync_jobs(project)
    ws.save(project)

    # Adding a pasted portrait image succeeds even while card-1 is running
    res = ws.add_media_image(project, {"image": _png_b64((30, 50), color=(200, 100, 50)), "name": "Portrait.png", "recipe_id": "img-card"})
    project = res["project"]
    stage = res["stage"]
    assert stage["operation"] == "image_node"
    assert stage["width"] == 30 and stage["height"] == 50

    # Render graph with aspect_ratio=auto uses the pasted image's native dimensions (30x50), not project (64x48)
    graph = ws.graph(
        ws.run_context(project, {"operation": "render", "input_stage": stage["id"]}),
        {"operation": "render", "endpoint": "blackforestlabs/flux-3.1/edit-image", "prompt": "Warm dusk", "input_stage": stage["id"], "aspect_ratio": "auto"},
        "render-auto",
    )
    extra = json.loads(graph["4"]["inputs"]["extra_arguments"])
    assert extra["image_size"] == {"width": 30, "height": 50}
    assert graph["5"]["inputs"]["width"] == 30
    assert graph["5"]["inputs"]["height"] == 50


def test_reference_stage_wires_image_node_into_image_2_and_prepare(tmp_path):
    ws = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = ws.create({"image": _png_b64((64, 48)), "name": "Ref Wiring"})
    ref_stage = ws.add_media_image(project, {"image": _png_b64((40, 40), color=(10, 90, 200)), "name": "Mood.png"})["stage"]

    req = {
        "operation": "sketch_render",
        "endpoint": "fal-ai/flux-2-pro/edit",
        "prompt": "Daylight timber",
        "input_stage": "source",
        "reference_stage": ref_stage["id"],
    }
    graph = ws.graph(ws.run_context(project, req), req, "ref-test")
    assert graph["4"]["inputs"]["image_2"] == ["6", 0]
    assert graph["6"]["inputs"]["image"].endswith("/" + ref_stage["file"])
    assert "Image 2 supplies only" in graph["4"]["inputs"]["prompt"]

    # prepare() validates both base file and reference_stage file
    ws.api = lambda route: {"ScratchpadFalRender": {"input": {"required": {"endpoint": [["fal-ai/flux-2-pro/edit"]]}}}}
    prepared = ws.prepare(project, req)
    assert prepared["planned_image_uploads"] == 2

    # Unrendered recipe: ref is rejected clearly
    with pytest.raises(ValueError, match="style reference card"):
        ws.graph(ws.run_context(project, req), {**req, "reference_stage": "recipe:pending"}, "ref-bad")


def test_local_crop_executes_synchronously_and_exports_comfy_graph(tmp_path):
    assert "local_crop" in studio_cost.LOCAL_OPERATIONS
    ws = Workspace(tmp_path, "http://127.0.0.1:8188")
    img = Image.new("RGB", (100, 80), (20, 20, 20))
    for x in range(25, 75):
        for y in range(20, 60):
            img.putpixel((x, y), (255, 0, 0))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    project = ws.create({"image": base64.b64encode(buf.getvalue()).decode("ascii"), "name": "Crop Study"})

    project = ws.run(project, {
        "operation": "local_crop",
        "input_stage": "source",
        "recipe_id": "crop-card-1",
        "crop_rect": {"x": 0.25, "y": 0.25, "w": 0.5, "h": 0.5},
    })
    assert project["job"] is None
    assert project["jobs"] == {}
    assert len(project["stages"]) == 1
    stage = project["stages"][0]
    assert stage["operation"] == "local_crop"
    assert stage["width"] == 50 and stage["height"] == 40
    with Image.open(ws.path(project["id"]) / stage["file"]) as cropped:
        assert cropped.size == (50, 40)
        assert cropped.getpixel((25, 20)) == (255, 0, 0)

    exported = ws.export_comfy_graph(project, {"stage_id": stage["id"]})
    assert exported["api_graph"]["4"]["class_type"] == "ImageCrop"
    assert exported["api_graph"]["4"]["inputs"]["x"] == 25
    assert exported["api_graph"]["4"]["inputs"]["y"] == 20
    assert exported["api_graph"]["4"]["inputs"]["width"] == 50
    assert exported["api_graph"]["4"]["inputs"]["height"] == 40


def test_parallel_card_jobs_run_and_poll_independently(tmp_path):
    ws = Workspace(tmp_path, "http://127.0.0.1:8188")
    ws.output.mkdir(parents=True, exist_ok=True)
    project = ws.create({"image": _png_b64((32, 24)), "name": "Parallel"})

    prompt_counter = {"n": 0}
    def submit_api(route, payload=None):
        prompt_counter["n"] += 1
        return {"prompt_id": f"pid-{prompt_counter['n']}"}

    ws.api = submit_api
    # Fire card-a
    project = ws.run(project, {
        "operation": "local_upscale",
        "input_stage": "source",
        "recipe_id": "card-a",
        "scale": 2,
    })
    # Firing same card-a again conflicts
    with pytest.raises(ValueError, match="active stage"):
        ws.run(project, {
            "operation": "local_upscale",
            "input_stage": "source",
            "recipe_id": "card-a",
            "scale": 2,
        })
    # Firing card-b in parallel succeeds!
    project = ws.run(project, {
        "operation": "local_canny",
        "input_stage": "source",
        "recipe_id": "card-b",
    })
    assert len(project["jobs"]) == 2
    pids = {j["prompt_id"]: j for j in project["jobs"].values()}
    assert set(pids) == {"pid-1", "pid-2"}

    Image.new("RGB", (64, 48), (10, 200, 30)).save(ws.output / "out1.png")
    Image.new("RGB", (32, 24), (200, 20, 30)).save(ws.output / "out2.png")

    # Poll #1: pid-1 finishes while pid-2 is still queued
    def poll_one_done(route):
        if route == "/history/pid-1":
            return {"pid-1": {"status": {"status_str": "success"}, "outputs": {"9": {"images": [{"subfolder": "", "filename": "out1.png"}]}}}}
        if route == "/history/pid-2":
            return {}
        if route == "/queue":
            return {"queue_running": [[0, "pid-2", {}, {}, []]], "queue_pending": []}
        return {}

    ws.api = poll_one_done
    project = ws.poll(project)
    assert len(project["stages"]) == 1
    assert project["stages"][0]["recipe_id"] == "card-a"
    assert len(project["jobs"]) == 1
    assert project["job"]["prompt_id"] == "pid-2"

    # Poll #2: pid-2 finishes
    def poll_two_done(route):
        if route == "/history/pid-2":
            return {"pid-2": {"status": {"status_str": "success"}, "outputs": {"9": {"images": [{"subfolder": "", "filename": "out2.png"}]}}}}
        return {}

    ws.api = poll_two_done
    project = ws.poll(project)
    assert len(project["stages"]) == 2
    assert {s["recipe_id"] for s in project["stages"]} == {"card-a", "card-b"}
    assert project["jobs"] == {}
    assert project["job"] is None


def test_bundle_preserves_new_canvas_and_recipe_fields(tmp_path):
    ws = Workspace(tmp_path / "src", "http://localhost")
    project = ws.create({"image": _png_b64((16, 12)), "name": "Overhaul Bundle"})
    r1 = "recipe-" + str(uuid.uuid4())
    r2 = "recipe-" + str(uuid.uuid4())
    project["canvas"]["hide_source"] = True
    project["canvas"]["show_source"] = False
    project["canvas"]["recipes"] = [
        {
            "id": r1,
            "type": "image-node",
            "title": "Moodboard Ref",
            "position": {"x": 40, "y": 60},
            "hero": True,
            "note_color": "cyan",
            "frame_color": "slate",
            "frame_size": {"w": 640, "h": 420},
            "crop_rect": {"x": 0.1, "y": 0.2, "w": 0.6, "h": 0.5},
            "wipe_pos": 37.5,
        },
        {
            "id": r2,
            "type": "sketch-render",
            "position": {"x": 400, "y": 60},
            "input": "source",
            "reference_source": "recipe:" + r1,
            "prompt": "Warm concrete",
        },
    ]
    archive = io.BytesIO()
    export_bundle(ws.path(project["id"]), project, archive)

    dest = Workspace(tmp_path / "dst", "http://localhost")
    imported = import_bundle(dest.projects, archive)
    assert imported["jobs"] == {}
    assert imported["job"] is None
    assert imported["canvas"]["hide_source"] is True
    assert imported["canvas"]["show_source"] is False
    c1, c2 = imported["canvas"]["recipes"]
    assert c1["title"] == "Moodboard Ref"
    assert c1["hero"] is True
    assert c1["note_color"] == "cyan"
    assert c1["frame_color"] == "slate"
    assert c1["frame_size"] == {"w": 640, "h": 420}
    assert c1["crop_rect"] == {"x": 0.1, "y": 0.2, "w": 0.6, "h": 0.5}
    assert c1["wipe_pos"] == 37.5
    assert c2["reference_source"] == "recipe:" + r1


def test_auto_mapped_catalog_text_to_image_model_builds_graph_and_quotes(tmp_path):
    ws = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = ws.create({"image": _png_b64((32, 24)), "name": "Catalog Auto-Map"})

    # fal-ai/flux-2-pro is in catalog categories["text-to-image"] but NOT in curated TEXT_SINGLE.
    req = {
        "operation": "text_image",
        "endpoint": "fal-ai/flux-2-pro",
        "prompt": "Minimalist glass pavilion in soft morning fog",
        "aspect_ratio": "4:3",
    }
    graph = ws.graph(ws.run_context(project, req), req, "auto-map-test")
    assert graph["4"]["class_type"] == "ScratchpadFalRender"
    assert graph["4"]["inputs"]["endpoint"] == "fal-ai/flux-2-pro"

    quote = ws.quote(project, req)
    assert quote["endpoint"] == "fal-ai/flux-2-pro"
    assert quote["token"]

    # text_image_four must stay strictly on verified multi-image TEXT_BATCH models.
    with pytest.raises(ValueError, match="compatible model"):
        ws.quote(project, {
            "operation": "text_image_four",
            "endpoint": "fal-ai/flux-2-pro",
            "prompt": "Four variations",
        })

