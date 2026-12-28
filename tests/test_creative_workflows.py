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
