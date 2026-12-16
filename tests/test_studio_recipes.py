import base64
import io
import json
from pathlib import Path
import sys

import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from edit_workspace import Workspace

ROOT = Path(__file__).resolve().parents[1]


def project_at(tmp_path):
    workspace = Workspace(tmp_path, "http://localhost:8188")
    buffer = io.BytesIO()
    Image.new("RGB", (64, 48), 80).save(buffer, format="PNG")
    project = workspace.create({"image": base64.b64encode(buffer.getvalue()).decode()})
    for key in ("a", "b"):
        project["stages"].append({"id": key, "file": key + ".png", "operation": "render_" + key, "width": 64, "height": 48})
        Image.new("RGB", (64, 48), 120).save(workspace.path(project["id"]) / (key + ".png"))
    return workspace, project


def test_recipe_uses_its_own_parent_and_mask_without_switching_core_selection(tmp_path):
    workspace, project = project_at(tmp_path)
    workspace.select(project, "a")
    buffer = io.BytesIO()
    Image.new("L", (64, 48), 255).save(buffer, format="PNG")
    workspace.save_mask(project, {"mask": base64.b64encode(buffer.getvalue()).decode()})
    mask_a = project["mask"]
    workspace.select(project, "b")
    context = workspace.run_context(project, {"operation": "edit", "input_stage": "a"})
    graph = workspace.graph(context, {"operation": "edit", "endpoint": "fal-ai/flux-2-pro/edit", "prompt": "Stone"}, "run")
    assert graph["1"]["inputs"]["image"].endswith("/a.png")
    assert graph["2"]["inputs"]["image"].endswith("/" + mask_a)
    assert project["active_base"] == "b"
    with pytest.raises(ValueError, match="Paint or segment"):
        workspace.graph(project, {"operation": "edit", "prompt": "Stone"}, "empty")


def test_reference_and_comparison_inputs_cannot_read_arbitrary_files(tmp_path):
    workspace, project = project_at(tmp_path)
    request = {"operation": "render", "endpoint": "fal-ai/flux-2-pro/edit", "prompt": "Daylight", "reference_file": "../secret.png"}
    with pytest.raises(ValueError, match="saved style reference"):
        workspace.graph(project, request, "bad")
    project = workspace.reference(project, {"image": base64.b64encode((workspace.path(project["id"]) / "source.png").read_bytes()).decode(), "name": "Look"})
    request["reference_file"] = project["references"][0]["file"]
    graph = workspace.graph(project, request, "render")
    assert graph["4"]["inputs"]["image_2"] == ["6", 0]
    compare = workspace.graph(project, {"operation": "compare", "stages": ["a", "b"]}, "board")
    assert not any(node["class_type"].startswith("Fal") for node in compare.values())
    with pytest.raises(ValueError, match="no longer available"):
        workspace.graph(project, {"operation": "compare", "stages": ["a", "../../elsewhere"]}, "bad")


def test_sketch_render_prepares_optional_style_reference_and_quotes_before_upload(tmp_path):
    workspace, project = project_at(tmp_path)
    endpoint = "fal-ai/flux-2-pro/edit"
    node = "ScratchpadFalRender"
    calls = []

    def inspect_only(route):
        calls.append(route)
        return {node: {"input": {"required": {"endpoint": [[endpoint]]}}}}

    workspace.api = inspect_only
    request = {"operation": "sketch_render", "endpoint": endpoint, "prompt": "A translucent product render",
               "input_stage": "a"}
    plain = workspace.prepare(project, request)
    assert plain["input_file"] == "a.png"
    assert plain["planned_image_uploads"] == 1 and plain["submitted"] is False
    assert "image_2" not in plain["graph"]["4"]["inputs"]
    assert "silhouette" in plain["graph"]["4"]["inputs"]["prompt"]

    source = workspace.path(project["id"]) / "source.png"
    project = workspace.reference(project, {"image": base64.b64encode(source.read_bytes()).decode(),
                                            "name": "Soft studio light"})
    with_reference = {**request, "reference_file": project["references"][0]["file"]}
    styled = workspace.prepare(project, with_reference)
    assert styled["planned_image_uploads"] == 2 and styled["planned_provider_jobs"] == 1
    assert styled["graph"]["4"]["inputs"]["image_2"] == ["6", 0]
    assert "only the material, lighting and visual style" in styled["graph"]["4"]["inputs"]["prompt"]
    assert styled["graph"]["5"]["inputs"]["width"] == project["width"]
    assert workspace.quote(project, request)["usd"] == 0.045
    quote = workspace.quote(project, with_reference)
    assert quote["image_uploads"] == 2 and quote["usd"] == 0.06
    with pytest.raises(ValueError, match="saved style reference"):
        workspace.prepare(project, {**request, "reference_file": "../secret.png"})
    assert calls == ["/object_info/" + node] * 2
    assert project["job"] is None


def test_recipe_run_retains_lineage_on_poll(tmp_path):
    workspace, project = project_at(tmp_path)
    workspace.api = lambda route, payload=None: {"prompt_id": "prompt"}
    request = {"operation": "compare", "input_stage": "a", "stages": ["a", "b"], "recipe_id": "card-one"}
    project = workspace.run(project, request)
    job = project["job"]
    snapshot = json.loads((workspace.path(project["id"]) / (job["id"] + ".json")).read_text())
    assert snapshot["base_stage"] == "a"
    assert snapshot["recipe_id"] == "card-one"
    workspace.output.mkdir()
    Image.new("RGB", (128, 48)).save(workspace.output / "board.png")
    workspace.api = lambda route: {"prompt": {"status": {"status_str": "success"}, "outputs": {"9": {"images": [{"subfolder": "", "filename": "board.png"}]}}}}
    result = workspace.poll(project)
    assert result["active_base"] is None
    assert result["stages"][-1]["recipe_id"] == "card-one"


@pytest.mark.parametrize(("operation", "count", "cost"), [
    ("text_image", 1, 0.003), ("text_image_four", 4, 0.012),
])
def test_prompt_only_graph_quotes_saves_every_variant_and_connects_exact_pick(tmp_path, operation, count, cost):
    workspace, project = project_at(tmp_path)
    request = {"operation": operation, "endpoint": "fal-ai/flux/schnell",
               "prompt": "Pickle-shaped chair", "recipe_id": "generator"}
    quote = workspace.quote(project, request)
    assert quote["usd"] == cost
    assert quote["provider_jobs"] == 1

    def submit(route, payload):
        assert route == "/prompt"
        graph = payload["prompt"]
        assert set(graph) == {"4", "9", "10"}
        assert graph["4"]["class_type"] == "ScratchpadFalRender"
        assert json.loads(graph["4"]["inputs"]["extra_arguments"])["num_images"] == count
        assert payload["extra_data"]["edit_workspace"]["usage"]["planned_image_uploads"] == 0
        return {"prompt_id": "test"}

    workspace.api = submit
    project = workspace.run_reviewed(project, {**request, "quote_token": quote["token"]})
    workspace.output.mkdir()
    images = []
    for index in range(count):
        filename = f"variant-{index}.png"
        Image.new("RGB", (1024, 768), (index * 30, 80, 120)).save(workspace.output / filename)
        images.append({"subfolder": "", "filename": filename})
    workspace.api = lambda route: {"test": {"status": {"status_str": "success"}, "outputs": {"9": {"images": images}}}}
    result = workspace.poll(project)
    assert result["job"] is None
    assert "error" not in result
    variants = result["stages"][2:]
    assert [stage["variation"] for stage in variants] == list(range(1, count + 1))
    selected = variants[-1]
    workspace.select(result, selected["id"])
    assert workspace.base_file(result) == selected["file"]
    downstream = {"operation": "mesh", "input_stage": selected["id"]}
    workspace.select(result, None)
    assert workspace.base_file(workspace.run_context(result, downstream)) == selected["file"]


def test_model_switch_changes_quote_and_keeps_video_input(tmp_path):
    workspace, project = project_at(tmp_path)
    four = {"operation": "text_image_four", "prompt": "Lime chair", "endpoint": "fal-ai/flux/krea"}
    assert workspace.quote(project, four)["usd"] == 0.1
    with pytest.raises(ValueError, match="compatible model"):
        workspace.quote(project, {**four, "endpoint": "krea/v3/text-to-image"})
    single = {**four, "operation": "text_image", "endpoint": "krea/v3/text-to-image"}
    arguments = json.loads(workspace.graph(project, single, "krea")["4"]["inputs"]["extra_arguments"])
    assert "num_images" not in arguments

    video = {"operation": "video", "prompt": "Slow orbit", "input_stage": "a",
             "endpoint": "bytedance/seedance-2.5/flash/image-to-video"}
    assert workspace.quote(project, video)["usd"] == 0.538
    graph = workspace.graph(workspace.run_context(project, video), video, "flash")
    assert graph["1"]["inputs"]["image"].endswith("/a.png")
    assert graph["4"]["inputs"]["endpoint"] == video["endpoint"]


def test_expanded_catalog_recipes_keep_one_request_and_expected_outputs(tmp_path):
    workspace, project = project_at(tmp_path)
    request = {"operation": "text_image_four", "endpoint": "fal-ai/z-image/turbo", "prompt": "Desk lamp"}
    graph = workspace.graph(project, request, "batch")
    assert json.loads(graph["4"]["inputs"]["extra_arguments"]) == {
        "image_size": {"width": 1024, "height": 768}, "num_images": 4,
        "output_format": "png", "enable_prompt_expansion": False,
    }
    assert workspace.quote(project, request)["provider_jobs"] == 1
    mesh = {"operation": "mesh", "endpoint": "meshy/v7.5/image-to-3d"}
    graph = workspace.graph(project, mesh, "mesh")
    assert json.loads(graph["4"]["inputs"]["extra_arguments"])["target_formats"] == ["glb"]
    assert graph["4"]["inputs"]["seed"] == -1
