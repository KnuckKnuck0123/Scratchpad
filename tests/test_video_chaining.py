"""Tests for Video-to-Video, First->Last Frame morphing, and local PyAV frame extract & clip joining."""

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


def _make_png_b64(size=(64, 48), color=(40, 80, 120)):
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _make_mp4(path, frames_rgb, fps=12, with_audio=False):
    h, w = frames_rgb[0].shape[:2]
    with av.open(str(path), mode="w", format="mp4") as container:
        v = container.add_stream("libx264", rate=fps)
        v.width = w
        v.height = h
        v.pix_fmt = "yuv420p"
        a = None
        if with_audio:
            a = container.add_stream("aac", rate=48000)
            a.layout = "stereo"
        for idx, arr in enumerate(frames_rgb):
            vf = av.VideoFrame.from_ndarray(arr, format="rgb24")
            vf.pts = idx
            vf.time_base = Fraction(1, fps)
            for pkt in v.encode(vf):
                container.mux(pkt)
            if a is not None:
                chunk = 48000 // fps
                af = av.AudioFrame.from_ndarray(np.full((2, chunk), 0.05, dtype=np.float32), format="fltp", layout="stereo")
                af.sample_rate = 48000
                af.pts = idx * chunk
                af.time_base = Fraction(1, 48000)
                for pkt in a.encode(af):
                    container.mux(pkt)
        for pkt in v.encode():
            container.mux(pkt)
        if a is not None:
            for pkt in a.encode():
                container.mux(pkt)


def test_extract_first_and_last_frame_and_local_run(tmp_path):
    ws = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = ws.create({"image": _make_png_b64((64, 48)), "name": "Frame Grab"})
    directory = ws.path(project["id"])

    f0 = np.full((48, 64, 3), (220, 30, 30), dtype=np.uint8)
    f1 = np.full((48, 64, 3), (30, 220, 30), dtype=np.uint8)
    f2 = np.full((48, 64, 3), (30, 60, 230), dtype=np.uint8)
    clip = directory / "clip1.mp4"
    _make_mp4(clip, [f0, f1, f2])
    project["stages"].append({
        "id": "v1",
        "operation": "video",
        "media_type": "video",
        "file": "clip1.mp4",
        "preview_file": "source.png",
        "width": 64,
        "height": 48,
    })
    ws.save(project)

    assert "local_last_frame" in studio_cost.LOCAL_OPERATIONS

    res_last = ws.run(project, {"operation": "local_last_frame", "input_stage": "v1", "recipe_id": "grab-1", "frame_position": "last"})
    last_st = res_last["stages"][-1]
    assert last_st["operation"] == "local_last_frame"
    assert last_st["media_type"] == "image"
    with Image.open(directory / last_st["file"]) as img:
        r, g, b = img.getpixel((32, 24))
        assert b > 180 and r < 80

    res_first = ws.run(res_last, {"operation": "local_last_frame", "input_stage": "v1", "recipe_id": "grab-2", "frame_position": "first"})
    first_st = res_first["stages"][-1]
    with Image.open(directory / first_st["file"]) as img:
        r, g, b = img.getpixel((32, 24))
        assert r > 180 and b < 80


def test_join_videos_handles_heterogeneous_sizes_and_mixed_audio(tmp_path):
    assert "local_video_join" in studio_cost.LOCAL_OPERATIONS
    ws = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = ws.create({"image": _make_png_b64((64, 48)), "name": "Reel"})
    directory = ws.path(project["id"])

    c1 = directory / "c1.mp4"
    c2 = directory / "c2.mp4"
    _make_mp4(c1, [np.full((48, 64, 3), 200, dtype=np.uint8)] * 6, fps=12, with_audio=True)
    _make_mp4(c2, [np.full((72, 96, 3), 40, dtype=np.uint8)] * 6, fps=12, with_audio=False)
    project["stages"].extend([
        {"id": "clip-1", "operation": "video", "media_type": "video", "file": "c1.mp4", "preview_file": "source.png"},
        {"id": "clip-2", "operation": "video", "media_type": "video", "file": "c2.mp4", "preview_file": "source.png"},
    ])
    ws.save(project)

    out = ws.run(project, {"operation": "local_video_join", "stages": ["clip-1", "clip-2"], "recipe_id": "join-1"})
    joined = out["stages"][-1]
    assert joined["operation"] == "local_video_join"
    assert joined["media_type"] == "video"
    assert joined["preview_file"] and (directory / joined["preview_file"]).is_file()
    info = studio_media.inspect(directory / joined["file"], ".mp4")
    assert info["width"] == 64 and info["height"] == 48
    assert info["has_audio"] is True
    assert info["duration_seconds"] >= 0.8


def test_video_edit_graph_and_prepare_with_catalog_v2v_and_optional_ref(tmp_path):
    ws = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = ws.create({"image": _make_png_b64((64, 48)), "name": "V2V"})
    directory = ws.path(project["id"])
    _make_mp4(directory / "base_clip.mp4", [np.full((48, 64, 3), 90, dtype=np.uint8)] * 4)
    project["stages"].append({
        "id": "v1",
        "operation": "video",
        "media_type": "video",
        "file": "base_clip.mp4",
        "preview_file": "source.png",
    })
    ref_stage = ws.add_media_image(project, {"image": _make_png_b64((32, 32), (240, 200, 10)), "name": "Style.png"})["stage"]

    # Curated extend endpoint + optional reference image
    req = {
        "operation": "video_edit",
        "endpoint": "blackforestlabs/flux-3/extend-video",
        "input_stage": "v1",
        "reference_stage": ref_stage["id"],
        "prompt": "Extend smoothly forward",
    }
    graph = ws.graph(ws.run_context(project, req), req, "v2v-test")
    assert graph["4"]["inputs"]["video_file"].endswith("/base_clip.mp4")
    assert graph["4"]["inputs"]["image_1"] == ["6", 0]
    assert graph["6"]["inputs"]["image"].endswith("/" + ref_stage["file"])

    # Auto-mapped catalog v2v endpoint (not in curated VIDEO_EDIT)
    req2 = {
        "operation": "video_edit",
        "endpoint": "fal-ai/kling-video/o3/standard/video-to-video/edit",
        "input_stage": "v1",
        "prompt": "Stylize",
    }
    ws.api = lambda route: {"ScratchpadFalRender": {"input": {"required": {"endpoint": [[req2["endpoint"]]]}}}}
    prepared = ws.prepare(project, req2)
    assert prepared["input_file"] == "base_clip.mp4"

    # Reject image stage input for video_edit
    with pytest.raises(ValueError, match="video clip"):
        ws.run_context(project, {"operation": "video_edit", "input_stage": "source"})


def test_first_last_frame_end_port_and_bundle_roundtrip(tmp_path):
    assert scratchpad_nodes.map_uploaded_images(studio_models.FLUX_3_FIRST_LAST, ["u1", "u2"]) == {
        "start_image_url": "u1",
        "end_image_url": "u2",
    }
    assert scratchpad_nodes.map_uploaded_images(studio_models.VEO_31_FIRST_LAST, ["u1", "u2"]) == {
        "first_frame_url": "u1",
        "last_frame_url": "u2",
    }

    ws = Workspace(tmp_path / "src", "http://localhost")
    project = ws.create({"image": _make_png_b64((64, 48)), "name": "Morph"})
    end_stage = ws.add_media_image(project, {"image": _make_png_b64((64, 48), (200, 50, 50)), "name": "End.png"})["stage"]

    req = {
        "operation": "video",
        "endpoint": studio_models.FLUX_3_FIRST_LAST,
        "input_stage": "source",
        "reference_stage": end_stage["id"],
        "prompt": "Morph smoothly from start to end",
    }
    graph = ws.graph(ws.run_context(project, req), req, "morph-1")
    assert graph["4"]["inputs"]["image_1"] == ["1", 0]
    assert graph["4"]["inputs"]["image_2"] == ["6", 0]

    # Bundle preserves frame_position
    r_id = "recipe-" + str(uuid.uuid4())
    project["canvas"]["recipes"] = [{
        "id": r_id,
        "type": "last-frame",
        "input": "source",
        "frame_position": "first",
        "position": {"x": 100, "y": 100},
    }]
    archive = io.BytesIO()
    export_bundle(ws.path(project["id"]), project, archive)
    dest = Workspace(tmp_path / "dst", "http://localhost")
    imported = import_bundle(dest.projects, archive)
    assert imported["canvas"]["recipes"][0]["frame_position"] == "first"


def test_extract_video_frame_at_custom_timestamp_and_bundle_roundtrip(tmp_path):
    ws = Workspace(tmp_path / "src", "http://127.0.0.1:8188")
    project = ws.create({"image": _make_png_b64((64, 48)), "name": "Scrub"})
    directory = ws.path(project["id"])
    vid_path = directory / "scrub.mp4"
    red = np.full((48, 64, 3), 0, dtype=np.uint8)
    red[:, :] = (220, 30, 30)
    blue = np.full((48, 64, 3), 0, dtype=np.uint8)
    blue[:, :] = (30, 80, 220)
    # 24 frames at 12fps = 2.0s total (0.0-1.0s red, 1.0-2.0s blue)
    _make_mp4(vid_path, [red] * 12 + [blue] * 12, fps=12)
    project["stages"].append({
        "id": "v-scrub",
        "operation": "video",
        "media_type": "video",
        "file": "scrub.mp4",
        "preview_file": "source.png",
    })
    ws.save(project)

    res_early = ws.run(project, {"operation": "local_last_frame", "input_stage": "v-scrub", "recipe_id": "g1", "frame_time": 0.1})
    with Image.open(directory / res_early["stages"][-1]["file"]) as img:
        r, _, b = img.getpixel((32, 24))
        assert r > 180 and b < 80

    res_late = ws.run(res_early, {"operation": "local_last_frame", "input_stage": "v-scrub", "recipe_id": "g2", "frame_time": 1.4})
    late_st = res_late["stages"][-1]
    assert late_st["frame_time"] == 1.4
    with Image.open(directory / late_st["file"]) as img:
        r, _, b = img.getpixel((32, 24))
        assert b > 180 and r < 80

    # Roundtrip frame_time in bundle recipe + stage
    r_id = "recipe-" + str(uuid.uuid4())
    res_late["canvas"]["recipes"] = [{
        "id": r_id,
        "type": "last-frame",
        "input": "v-scrub",
        "frame_time": 1.4,
        "position": {"x": 80, "y": 80},
    }]
    archive = io.BytesIO()
    export_bundle(directory, res_late, archive)
    dest = Workspace(tmp_path / "dst", "http://127.0.0.1:8188")
    imported = import_bundle(dest.projects, archive)
    assert imported["canvas"]["recipes"][0]["frame_time"] == 1.4


def test_flux_3_max_keyframes_mapping_and_model_catalog():
    assert studio_models.FLUX_3_MAX_KEYFRAMES in studio_models.MODELS["video"]
    assert scratchpad_nodes.map_uploaded_images(studio_models.FLUX_3_MAX_KEYFRAMES, ["https://a", "https://b"]) == {
        "keyframes": [
            {"image_url": "https://a", "frame_index": 0},
            {"image_url": "https://b", "frame_index": 120},
        ]
    }
