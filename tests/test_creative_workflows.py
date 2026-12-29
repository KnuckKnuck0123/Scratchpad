"""Offline unit tests for the 7 core creative workflows:
Image from References, Change Camera Angle, Expand / Outpaint, Relight,
Text to Video, Reference to Video, and Add Sound / Foley.
"""

import base64
from fractions import Fraction
import io
import json
from pathlib import Path
import sys
import uuid

import av
import numpy as np
from PIL import Image
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from edit_workspace import Workspace
import scratchpad_nodes
from studio_bundles import export_bundle, import_bundle
import studio_cost
import studio_media
import studio_models


def _make_png_b64(size=(100, 100), color=(40, 80, 120)):
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _make_mp4(path, size=(64, 48), fps=12):
    w, h = size
    frame = np.full((h, w, 3), 120, dtype=np.uint8)
    with av.open(str(path), mode="w", format="mp4") as container:
        v = container.add_stream("libx264", rate=fps)
        v.cctx.width = w
        v.cctx.height = h
        v.cctx.pix_fmt = "yuv420p"
        for idx in range(4):
            vf = av.VideoFrame.from_ndarray(frame, format="rgb24")
            vf.pts = idx
            vf.time_base = Fraction(1, fps)
            for pkt in v.encode(vf):
                container.mux(pkt)
        for pkt in v.encode():
            container.mux(pkt)


def _workspace_with_images(tmp_path, count=3):
    ws = Workspace(tmp_path, "http://localhost:8188")
    project = ws.create({"image": _make_png_b64((1000, 1000))})
    pdir = ws.path(project["id"])
    stage_ids = ["source"]
    for idx in range(1, count):
        sid = f"img{idx}"
        fname = f"{sid}.png"
        Image.new("RGB", (1000, 1000), (50 * idx, 80, 120)).save(pdir / fname)
        project["stages"].append({"id": sid, "file": fname, "operation": "image_node", "width": 1000, "height": 1000})
        stage_ids.append(sid)
    ws.save(project)
    return ws, project, stage_ids


def test_multi_ref_builds_3_image_graph_verbatim_prompt_and_flux2_quote(tmp_path):
    ws, project, stages = _workspace_with_images(tmp_path, count=3)
    req = {
        "operation": "multi_ref",
        "endpoint": "fal-ai/flux-2-pro/edit",
        "stages": stages,
        "prompt": "Place the chair from image 1 inside the sunlit gallery from image 2 using stone from image 3.",
        "aspect_ratio": "4:3",
    }
    graph = ws.graph(ws.run_context(project, req), req, "multi1")
    inputs4 = graph["4"]["inputs"]
    assert inputs4["image_1"] == ["1", 0]
    assert inputs4["image_2"] == ["6", 0]
    assert inputs4["image_3"] == ["7", 0]
    assert "image_4" not in inputs4
    assert inputs4["prompt"] == req["prompt"]
    assert "preserving its camera" not in inputs4["prompt"]

    mapped = scratchpad_nodes.map_uploaded_images(
        "fal-ai/flux-2-pro/edit",
        ["https://fal.media/1.png", "https://fal.media/2.png", "https://fal.media/3.png"],
    )
    assert mapped == {"image_urls": ["https://fal.media/1.png", "https://fal.media/2.png", "https://fal.media/3.png"]}

    quote = ws.quote(project, req)
    # 3 inputs @ 1MP each = 3 input MP; output 1024x768 = 1 MP -> 0.03 + 0.015 * (3 + 1 - 1) = 0.075
    assert quote["usd"] == pytest.approx(0.075)


def test_camera_angle_clamps_angles_maps_image_urls_and_bundle_roundtrip(tmp_path):
    ws, project, _ = _workspace_with_images(tmp_path, count=1)

    qwen_ep = "fal-ai/qwen-image-edit-2511-multiple-angles"
    flux_ep = "fal-ai/flux-2-lora-gallery/multiple-angles"

    assert scratchpad_nodes.map_uploaded_images(qwen_ep, ["https://fal.media/a.png"]) == {"image_urls": ["https://fal.media/a.png"]}
    assert scratchpad_nodes.map_uploaded_images(flux_ep, ["https://fal.media/a.png"]) == {"image_urls": ["https://fal.media/a.png"]}

    req_qwen = {
        "operation": "camera_angle",
        "endpoint": qwen_ep,
        "horizontal_angle": 400,
        "vertical_angle": -45,
        "zoom": 14,
        "prompt": "",
    }
    gq = ws.graph(ws.run_context(project, req_qwen), req_qwen, "cam1")
    extra_q = json.loads(gq["4"]["inputs"]["extra_arguments"])
    assert extra_q["horizontal_angle"] == 360.0
    assert extra_q["vertical_angle"] == -30.0
    assert extra_q["zoom"] == 10.0

    req_flux = {
        "operation": "camera_angle",
        "endpoint": flux_ep,
        "horizontal_angle": 90,
        "vertical_angle": 85,
        "zoom": 5,
    }
    gf = ws.graph(ws.run_context(project, req_flux), req_flux, "cam2")
    extra_f = json.loads(gf["4"]["inputs"]["extra_arguments"])
    assert extra_f["vertical_angle"] == 60.0

    # Verify bundle export/import preserves camera_angle + relight + expand recipe fields
    rid = f"recipe-{uuid.uuid4()}"
    project["canvas"]["recipes"] = [{
        "id": rid,
        "type": "camera-angle",
        "position": {"x": 200, "y": 150},
        "input": "source",
        "endpoint": qwen_ep,
        "horizontal_angle": 135,
        "vertical_angle": 30,
        "zoom": 6,
        "lighting_style": "golden_hour",
        "light_direction": "side",
        "expand_mode": "16:9",
    }]
    archive = tmp_path / "bundle.scratchpad"
    export_bundle(ws.path(project["id"]), project, archive)
    imported = import_bundle(ws.projects, archive)
    rec = imported["canvas"]["recipes"][0]
    assert rec["horizontal_angle"] == 135
    assert rec["vertical_angle"] == 30
    assert rec["zoom"] == 6


def test_outpaint_padding_math_and_endpoints(tmp_path):
    ws, project, _ = _workspace_with_images(tmp_path, count=1)

    # 1:1 (1000x1000) -> 16:9 (~1778x1000) => left+right = 778, top=bottom=0
    l, r, t, b = Workspace._compute_outpaint_padding(1000, 1000, "16:9")
    assert l + r == 778 and t == 0 and b == 0

    # 16:9 (1600x900) -> 9:16 (1600x2844) => top+bottom = 1944, left=right=0
    l2, r2, t2, b2 = Workspace._compute_outpaint_padding(1600, 900, "9:16")
    assert l2 == 0 and r2 == 0 and t2 + b2 == 1944

    # zoom-out uniform 25%
    l3, r3, t3, b3 = Workspace._compute_outpaint_padding(800, 600, "zoom-out")
    assert (l3, r3, t3, b3) == (200, 200, 150, 150)

    g_flux = ws.graph(ws.run_context(project, {"operation": "outpaint", "endpoint": "fal-ai/flux-2-pro/outpaint", "aspect_ratio": "16:9"}),
                      {"operation": "outpaint", "endpoint": "fal-ai/flux-2-pro/outpaint", "aspect_ratio": "16:9"}, "out1")
    ef = json.loads(g_flux["4"]["inputs"]["extra_arguments"])
    assert ef["expand_left"] + ef["expand_right"] == 778
    assert ef["expand_top"] == 0 and ef["expand_bottom"] == 0

    g_bria = ws.graph(ws.run_context(project, {"operation": "outpaint", "endpoint": "bria/fibo-edit-1.5/expand", "aspect_ratio": "21:9"}),
                      {"operation": "outpaint", "endpoint": "bria/fibo-edit-1.5/expand", "aspect_ratio": "21:9"}, "out2")
    eb = json.loads(g_bria["4"]["inputs"]["extra_arguments"])
    assert eb["aspect_ratio"] == "21:9"


def test_relight_endpoints_argument_mapping(tmp_path):
    ws, project, _ = _workspace_with_images(tmp_path, count=1)

    req_apps = {"operation": "relight", "endpoint": "fal-ai/image-apps-v2/relighting", "lighting_style": "blue_hour"}
    g_apps = ws.graph(ws.run_context(project, req_apps), req_apps, "rel1")
    assert json.loads(g_apps["4"]["inputs"]["extra_arguments"]) == {"lighting_style": "blue_hour"}

    req_bria = {
        "operation": "relight",
        "endpoint": "bria/fibo-edit/relight",
        "lighting_style": "golden_hour",
        "light_direction": "top-down",
    }
    g_bria = ws.graph(ws.run_context(project, req_bria), req_bria, "rel2")
    eb = json.loads(g_bria["4"]["inputs"]["extra_arguments"])
    assert eb["light_type"] == "golden hour warm sunset lighting"
    assert eb["light_direction"] == "top-down"


def test_text_video_ref_video_and_video_audio_contracts_and_prepare(tmp_path):
    ws, project, stages = _workspace_with_images(tmp_path, count=3)
    pdir = ws.path(project["id"])
    vid_name = "clip1.mp4"
    _make_mp4(pdir / vid_name)
    project["stages"].append({"id": "vid1", "file": vid_name, "operation": "video", "media_type": "video"})
    ws.save(project)

    t2v_ep = "blackforestlabs/flux-3.1/fast/text-to-video"
    ref_ep = "blackforestlabs/flux-3.1/reference-to-video"
    v2a_ep = "fal-ai/kling-video/video-to-audio"

    ws.api = lambda route: {
        "ScratchpadFalRender": {"input": {"required": {"endpoint": [[t2v_ep, ref_ep, v2a_ep]]}}}
    }

    # Text to Video: prompt-only, zero LoadImage nodes, zero planned_image_uploads
    prep_t2v = ws.prepare(project, {
        "operation": "text_video",
        "endpoint": t2v_ep,
        "prompt": "Smooth push-in across sunlit limestone arcade.",
        "aspect_ratio": "16:9",
    })
    assert prep_t2v["planned_image_uploads"] == 0
    assert all(node["class_type"] != "LoadImage" for node in prep_t2v["graph"].values())

    # Reference to Video: 3 images loaded + mapped to image_urls
    prep_ref = ws.prepare(project, {
        "operation": "ref_video",
        "endpoint": ref_ep,
        "stages": stages,
        "prompt": "Subject walks through courtyard.",
    })
    assert prep_ref["planned_image_uploads"] == 3
    assert prep_ref["graph"]["4"]["inputs"]["image_3"] == ["7", 0]
    assert scratchpad_nodes.map_uploaded_images(ref_ep, ["u1", "u2", "u3"]) == {"image_urls": ["u1", "u2", "u3"]}

    # Video to Audio: video_file passed into ScratchpadFalRender
    prep_v2a = ws.prepare(project, {
        "operation": "video_audio",
        "endpoint": v2a_ep,
        "input_stage": "vid1",
        "prompt": "Crisp gravel footsteps and soft wind",
    })
    assert prep_v2a["input_file"] == vid_name
    assert prep_v2a["graph"]["4"]["inputs"]["video_file"].endswith("/" + vid_name)



def _make_synthetic_ply(path, splat_count=3):
    import struct

    header = (
        "ply\n"
        "format binary_little_endian 1.0\n"
        f"element vertex {splat_count}\n"
        "property float x\n"
        "property float y\n"
        "property float z\n"
        "property float f_dc_0\n"
        "property float f_dc_1\n"
        "property float f_dc_2\n"
        "property float opacity\n"
        "property float scale_0\n"
        "property float scale_1\n"
        "property float scale_2\n"
        "end_header\n"
    ).encode("ascii")
    rows = b"".join(
        struct.pack("<10f", float(i), 0.1 * i, -0.2 * i, 0.5, 0.2, -0.1, 2.0, -3.0, -3.0, -3.0)
        for i in range(splat_count)
    )
    path.write_bytes(header + rows)


def test_gsplat_models_prepare_ply_inspect_and_bundle_roundtrip(tmp_path):
    import update_fal_catalog

    assert "video-to-audio" in update_fal_catalog.SUPPORTED_CATEGORIES

    ws, project, _ = _workspace_with_images(tmp_path, count=1)
    idol_ep = "speridlabs/idol"
    sam_ep = "fal-ai/sam-3/3d-objects"

    for ep in ("speridlabs/idol", "fal-ai/sam-3/3d-objects", "speridlabs/idol/max", "speridlabs/idol/max/turbo"):
        studio_models.validate_model("gsplat", ep)

    ws.api = lambda route: {
        "ScratchpadFalRender": {"input": {"required": {"endpoint": [[idol_ep, sam_ep]]}}}
    }

    prep_idol = ws.prepare(project, {
        "operation": "gsplat",
        "endpoint": idol_ep,
        "prompt": "ignored for idol",
        "input_stage": "source",
    })
    assert prep_idol["planned_image_uploads"] == 1
    assert prep_idol["graph"]["4"]["inputs"]["prompt"] == ""

    prep_sam = ws.prepare(project, {
        "operation": "gsplat",
        "endpoint": sam_ep,
        "prompt": "wooden dining chair",
        "input_stage": "source",
    })
    assert prep_sam["graph"]["4"]["inputs"]["prompt"] == "wooden dining chair"

    ply_path = ws.path(project["id"]) / "splat1.ply"
    _make_synthetic_ply(ply_path, splat_count=3)
    observed = studio_media.inspect(ply_path, ".ply")
    assert observed["container"] == "ply"
    assert observed["format"] == "binary_little_endian"
    assert observed["splat_count"] == 3

    bad_ply = tmp_path / "corrupt.ply"
    bad_ply.write_bytes(b"not a ply file")
    with pytest.raises(ValueError, match="valid PLY Gaussian splat"):
        studio_media.inspect(bad_ply, ".ply")

    project["stages"].append({
        "id": "gsplat1",
        "operation": "gsplat",
        "file": "splat1.ply",
        "media_type": "gsplat",
        "observed": observed,
    })
    archive = tmp_path / "gsplat-bundle.zip"
    export_bundle(ws.path(project["id"]), project, archive)
    imported = import_bundle(ws.projects, archive)
    restored = next(s for s in imported["stages"] if s["id"] == "gsplat1")
    assert restored["media_type"] == "gsplat"
    assert restored["file"] == "splat1.ply"
    assert restored["observed"]["splat_count"] == 3


def test_gsplat_node_render_extracts_ply_url_and_strips_idol_prompt(monkeypatch):
    import sys
    import types

    monkeypatch.setitem(sys.modules, "comfy_execution.utils", types.SimpleNamespace(get_executing_context=lambda: None))
    monkeypatch.setitem(sys.modules, "comfy_execution", types.SimpleNamespace(utils=sys.modules["comfy_execution.utils"]))

    submitted = []

    class FakeClient:
        def upload(self, data, mime, file_name=None):
            return "https://fal.media/files/input.png"

        def submit(self, endpoint, arguments):
            submitted.append((endpoint, dict(arguments)))
            if endpoint.startswith("speridlabs/idol"):
                payload = {
                    "model_mesh": {"url": "https://v3b.fal.media/files/idol.ply"},
                    "model_glb": {"url": "https://v3b.fal.media/files/preview.glb"},
                }
            else:
                payload = {
                    "gaussian_splat": {"url": "https://v3b.fal.media/files/sam.ply"},
                    "model_glb": {"url": "https://v3b.fal.media/files/sam.glb"},
                }
            return types.SimpleNamespace(get=lambda: payload)

    creds = types.SimpleNamespace(client=lambda prompt_id: FakeClient())
    nodes = scratchpad_nodes.node_classes(creds)
    render_cls = nodes["ScratchpadFalRender"]()

    import torch
    fake_img = torch.zeros((1, 16, 16, 3))

    _, url_idol = render_cls.render("speridlabs/idol", "should be stripped", "{}", image_1=fake_img)
    assert url_idol == "https://v3b.fal.media/files/idol.ply"
    assert "prompt" not in submitted[0][1]

    _, url_sam = render_cls.render("fal-ai/sam-3/3d-objects", "chair", "{}", image_1=fake_img)
    assert url_sam == "https://v3b.fal.media/files/sam.ply"
    assert submitted[1][1]["prompt"] == "chair"



def test_local_collage_composes_rgba_layers_graph_and_bundle_roundtrip(tmp_path):
    ws, project, stages = _workspace_with_images(tmp_path, count=2)
    pdir = ws.path(project["id"])
    # Make a third RGBA transparent cutout image
    cutout_path = pdir / "cutout.png"
    rgba = Image.new("RGBA", (200, 200), (0, 0, 0, 0))
    for x in range(40, 160):
        for y in range(40, 160):
            rgba.putpixel((x, y), (220, 60, 40, 255))
    rgba.save(cutout_path)
    project["stages"].append({"id": "cut1", "file": "cutout.png", "operation": "cutout", "width": 200, "height": 200})
    ws.save(project)

    layout = {
        "bg": "transparent",
        "layers": [
            {"x": 0.04, "y": 0.06, "w": 0.4, "z": 0},
            {"x": 0.48, "y": 0.1, "w": 0.4, "z": 1},
            {"x": 0.25, "y": 0.3, "w": 0.35, "z": 2},
        ],
    }
    rid = f"recipe-{uuid.uuid4()}"
    req = {
        "operation": "local_collage",
        "stages": [*stages, "cut1"],
        "collage_layout": layout,
        "recipe_id": rid,
    }
    graph = ws.graph(ws.run_context(project, req), req, "col1")
    assert graph["20"]["class_type"] == "EmptyImage"
    assert any(n["class_type"] == "ImageCompositeMasked" for n in graph.values())

    updated = ws.run(project, req)
    out_stage = updated["stages"][-1]
    assert out_stage["operation"] == "local_collage"
    assert out_stage["width"] == 1280 and out_stage["height"] == 960
    with Image.open(pdir / out_stage["file"]) as out_img:
        assert out_img.mode == "RGBA"
        assert out_img.getpixel((0, 0))[3] == 0

    # Light background produces opaque RGB PNG
    req_light = {**req, "collage_layout": {"bg": "light", "layers": layout["layers"][:2]}, "stages": stages}
    updated2 = ws.run(updated, req_light)
    with Image.open(pdir / updated2["stages"][-1]["file"]) as light_img:
        assert light_img.mode == "RGB"
        assert light_img.getpixel((0, 0)) == (244, 243, 239)

    updated2["canvas"]["recipes"] = [{
        "id": rid,
        "type": "collage-node",
        "position": {"x": 100, "y": 100},
        "inputs": [*stages, "cut1"],
        "collage_layout": layout,
    }]
    archive = tmp_path / "collage-bundle.zip"
    export_bundle(ws.path(updated2["id"]), updated2, archive)
    imported = import_bundle(ws.projects, archive)
    assert imported["canvas"]["recipes"][0]["collage_layout"]["bg"] == "transparent"
    assert len(imported["canvas"]["recipes"][0]["collage_layout"]["layers"]) == 3


def test_describe_image_validation_graph_caption_extract_and_poll(tmp_path, monkeypatch):
    import sys
    import types

    import update_fal_catalog

    assert "vision" in update_fal_catalog.SUPPORTED_CATEGORIES

    ws, project, _ = _workspace_with_images(tmp_path, count=1)
    florence_ep = "fal-ai/florence-2-large/more-detailed-caption"
    moon_ep = "fal-ai/moondream3-preview/caption"
    studio_models.validate_model("describe_image", florence_ep)
    studio_models.validate_model("describe_image", moon_ep)

    req = {
        "operation": "describe_image",
        "endpoint": florence_ep,
        "input_stage": "source",
        "recipe_id": "desc-card",
    }
    graph = ws.graph(ws.run_context(project, req), req, "desc1")
    assert graph["4"]["inputs"]["endpoint"] == florence_ep
    assert graph["9"]["class_type"] == "PreviewAny"

    # Mock ScratchpadFalRender caption extraction for both "results" (Florence-2) and "output" (Moondream 3)
    monkeypatch.setitem(sys.modules, "comfy_execution.utils", types.SimpleNamespace(get_executing_context=lambda: None))
    monkeypatch.setitem(sys.modules, "comfy_execution", types.SimpleNamespace(utils=sys.modules["comfy_execution.utils"]))

    class FakeClient:
        def upload(self, data, mime, file_name=None):
            return "https://fal.media/files/img.png"

        def submit(self, endpoint, arguments):
            payload = {"results": "Brutalist oak table in morning light."} if "florence" in endpoint else {"output": "Minimal ceramic vessel."}
            return types.SimpleNamespace(get=lambda: payload)

    nodes = scratchpad_nodes.node_classes(types.SimpleNamespace(client=lambda pid: FakeClient()))
    render_cls = nodes["ScratchpadFalRender"]()
    import torch
    fake_img = torch.zeros((1, 8, 8, 3))
    _, txt1 = render_cls.render(florence_ep, "", "{}", image_1=fake_img)
    _, txt2 = render_cls.render(moon_ep, "", "{}", image_1=fake_img)
    assert txt1 == "Brutalist oak table in morning light."
    assert txt2 == "Minimal ceramic vessel."

    # Verify _poll_single_job saves .txt stage with operation="describe_image"
    ws.api = lambda route, payload=None: {"prompt_id": "p-desc"} if payload else {
        "p-desc": {"status": {"status_str": "success"}, "outputs": {"9": {"text": [txt1]}}}
    }
    quote = ws.quote(project, req)
    project = ws.run(project, {**req, "quote_token": quote["token"]})
    res = ws.poll(project)
    st = res["stages"][-1]
    assert st["operation"] == "describe_image"
    assert st["media_type"] == "text"
    assert st["text"] == txt1
    assert (ws.path(project["id"]) / st["file"]).read_text(encoding="utf-8") == txt1


def test_fal_world_models_catalog_and_proxy_url_validation():
    import pytest

    import studio_credentials
    import update_fal_catalog

    assert "worlds" in update_fal_catalog.SUPPORTED_CATEGORIES
    assert studio_models.OPERATION_CATEGORY["fal_world"] == "worlds"
    expected_eps = {
        "robbyant/lingbot-world-2",
        "alibaba/abot-world-0",
        "minimax/h3-max/director",
        "minimax/h3-max/reference-director",
    }
    configured_eps = set(studio_models.MODELS["fal_world"].keys())
    assert expected_eps.issubset(configured_eps)
    for ep in expected_eps:
        studio_models.validate_model("fal_world", ep)
    with pytest.raises(ValueError):
        studio_models.validate_model("fal_world", "fal-ai/not-a-world-model")

    # Valid Fal WMA / signaling proxy URLs
    for valid_url in [
        "https://wma.fal.run/ice",
        "https://wma.fal.run/session",
        "https://wma.fal.run/session/heartbeat",
        "https://fal.run/robbyant/lingbot-world-2/ice",
        "https://fal.ai/api/check",
    ]:
        assert studio_credentials.validate_fal_proxy_url(valid_url) == valid_url

    # Invalid / SSRF proxy URLs must be rejected
    for bad_url in [
        "",
        "http://wma.fal.run/ice",
        "https://user:pass@wma.fal.run/ice",
        "https://localhost:8188/secret",
        "https://169.254.169.254/latest/meta-data",
        "https://fal.ai.evil.com/steal",
        "https://evilfal.run/steal",
    ]:
        with pytest.raises(ValueError):
            studio_credentials.validate_fal_proxy_url(bad_url)


def test_fal_world_upload_stage_and_installer_manifest(tmp_path, monkeypatch):
    import json
    import types
    import pytest

    import install_studio
    import studio_credentials

    ws, project, _ = _workspace_with_images(tmp_path, count=1)
    ws.credentials = studio_credentials.FalCredentials(
        store=types.SimpleNamespace(supported=True, read=lambda: "fal-test-key")
    )

    called = {}

    def fake_upload(self, raw_bytes, file_name="world-start.png"):
        called["bytes"] = len(raw_bytes)
        called["file_name"] = file_name
        return "https://fal.media/files/world-start.png"

    monkeypatch.setattr(studio_credentials.FalCredentials, "upload_image_bytes", fake_upload)
    out = ws.upload_world_stage(project, "source")
    assert out["image_url"] == "https://fal.media/files/world-start.png"
    assert out["file"] == "source.png"
    assert called["bytes"] > 0

    with pytest.raises(ValueError):
        ws.upload_world_stage(project, "../outside.png")

    for required_asset in [
        "web/edit_workspace/fal-worlds.bundle.js",
        "web/edit_workspace/fal-world-client.js",
        "web/edit_workspace/fal-client.LICENSE",
    ]:
        assert required_asset in install_studio.STUDIO_FILES
        assert (Path(__file__).resolve().parents[1] / required_asset).is_file()

    recipes_path = Path(__file__).resolve().parents[1] / "catalog" / "studio_recipes.json"
    recipes = json.loads(recipes_path.read_text(encoding="utf-8"))["recipes"]
    world_recipe = next(r for r in recipes if r["id"] == "fal-world")
    assert world_recipe["operation"] == "fal_world"
    assert world_recipe["optional_input"] is True
    assert world_recipe["media_type"] == "world"

