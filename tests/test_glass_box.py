"""Tests for Glass Box LiteGraph conversion, local ComfyUI ops, and canvas limit."""

import base64
import io
import json
from pathlib import Path
import sys

from PIL import Image
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from edit_workspace import Workspace
import studio_comfy_graph


def _png_b64(size=(16, 12), color=90):
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode()


def _assert_valid_litegraph(gui_graph):
    assert gui_graph["version"] == 0.4
    assert isinstance(gui_graph["nodes"], list)
    assert isinstance(gui_graph["links"], list)
    assert len(gui_graph["groups"]) == 1
    assert gui_graph["groups"][0]["title"].startswith("Scratchpad Glass Box · ")
    note_nodes = [n for n in gui_graph["nodes"] if n["type"] == "Note"]
    assert len(note_nodes) == 1
    assert note_nodes[0]["pos"][1] < 120

    by_id = {n["id"]: n for n in gui_graph["nodes"]}
    assert gui_graph["last_node_id"] >= max(by_id)
    assert gui_graph["last_link_id"] == len(gui_graph["links"])
    for link in gui_graph["links"]:
        link_id, from_id, from_slot, to_id, to_slot, slot_type = link
        assert isinstance(from_id, int) and isinstance(to_id, int)
        assert link_id in by_id[from_id]["outputs"][from_slot]["links"]
        assert by_id[to_id]["inputs"][to_slot]["link"] == link_id
        assert isinstance(slot_type, str) and slot_type


def test_glass_box_converts_topological_columns_and_all_known_nodes():
    api_graph = {
        "1": {"class_type": "LoadImage", "inputs": {"image": "source.png"}},
        "2": {"class_type": "ImageToMask", "inputs": {"image": ["1", 0], "channel": "red"}},
        "3": {"class_type": "InvertMask", "inputs": {"mask": ["2", 0]}},
        "4": {"class_type": "MaskToImage", "inputs": {"mask": ["3", 0]}},
        "5": {"class_type": "EmptyImage", "inputs": {"width": 64, "height": 64, "batch_size": 1, "color": 0}},
        "6": {"class_type": "ImageScale", "inputs": {"image": ["4", 0], "upscale_method": "lanczos", "width": 64, "height": 64, "crop": "disabled"}},
        "7": {"class_type": "ImageCompositeMasked", "inputs": {"destination": ["5", 0], "source": ["6", 0], "mask": ["3", 0], "x": 0, "y": 0, "resize_source": False}},
        "8": {"class_type": "JoinImageWithAlpha", "inputs": {"image": ["7", 0], "alpha": ["3", 0]}},
        "9": {"class_type": "Canny", "inputs": {"image": ["8", 0], "low_threshold": 0.3, "high_threshold": 0.7}},
        "10": {"class_type": "UpscaleModelLoader", "inputs": {"model_name": "4x-UltraSharp.pth"}},
        "11": {"class_type": "ImageUpscaleWithModel", "inputs": {"upscale_model": ["10", 0], "image": ["9", 0]}},
        "12": {"class_type": "ScratchpadFalSegment", "inputs": {"endpoint": "fal-ai/sam-3/image", "image": ["11", 0], "prompt": "facade", "max_masks": 2, "extra_arguments": "{}"}},
        "13": {"class_type": "ScratchpadFalRender", "inputs": {"endpoint": "fal-ai/flux-2-pro/edit", "prompt": "stone", "extra_arguments": "{}", "image_1": ["12", 0], "seed": 42, "aspect_ratio": "auto"}},
        "14": {"class_type": "ScratchpadLLMPartner", "inputs": {"provider": "gemini", "model": "gemini-2.5-flash", "system_role": "Prompt Director", "prompt": "Describe", "image": ["13", 0]}},
        "15": {"class_type": "ScratchpadGeminiGenerate", "inputs": {"model": "gemini-2.5-flash-image", "prompt": "Render", "aspect_ratio": "16:9", "image_1": ["13", 0]}},
        "16": {"class_type": "SaveImage", "inputs": {"images": ["15", 0], "filename_prefix": "out"}},
        "17": {"class_type": "PreviewAny", "inputs": {"source": ["14", 0]}},
        "18": {"class_type": "CustomUnknownNode", "inputs": {"img": ["15", 0], "strength": 0.75, "mode": "fast"}},
    }
    gui = studio_comfy_graph.api_graph_to_comfy_gui(api_graph, title="Full Node Test", summary="All nodes")
    _assert_valid_litegraph(gui)
    by_id = {n["id"]: n for n in gui["nodes"]}

    # Column ordering: LoadImage (col 0) < ImageToMask (col 1) < InvertMask (col 2) < ... < SaveImage
    assert by_id[1]["pos"][0] == 80
    assert by_id[2]["pos"][0] == 80 + 1 * 380
    assert by_id[3]["pos"][0] == 80 + 2 * 380
    assert by_id[16]["pos"][0] > by_id[15]["pos"][0] > by_id[13]["pos"][0]

    # Exact widget ordering checks
    assert by_id[1]["widgets_values"] == ["source.png", "image"]
    assert by_id[12]["widgets_values"] == ["fal-ai/sam-3/image", "facade", 2, "{}"]
    assert by_id[13]["widgets_values"] == ["fal-ai/flux-2-pro/edit", "stone", "{}", 42, "auto"]
    assert by_id[14]["widgets_values"] == ["gemini", "gemini-2.5-flash", "Prompt Director", "Describe"]
    assert by_id[15]["widgets_values"] == ["gemini-2.5-flash-image", "Render", "16:9"]
    assert by_id[18]["widgets_values"] == [0.75, "fast"]
    assert by_id[18]["inputs"][0]["name"] == "img"


def test_export_comfy_graph_for_live_request_saved_stage_and_batch_variation(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"name": "Glass Box", "image": _png_b64()})

    # 1. Live preview graph without stage_id
    live = workspace.export_comfy_graph(project, {
        "operation": "local_canny",
        "low_threshold": 0.25,
        "high_threshold": 0.75,
        "title": "Canny Live",
    })
    assert live["title"] == "Canny Live"
    assert live["api_graph"]["4"]["class_type"] == "Canny"
    assert live["node_count"] == len(live["graph"]["nodes"])
    _assert_valid_litegraph(live["graph"])

    # 2. Saved batch variation (text_image_four)
    batch_id = "batch-abc"
    batch_graph = workspace.graph(project, {
        "operation": "text_image_four",
        "endpoint": "fal-ai/flux/schnell",
        "prompt": "Pavilion",
    }, batch_id)
    directory = workspace.path(project["id"])
    (directory / f"{batch_id}.json").write_text(json.dumps({
        "id": batch_id,
        "operation": "text_image_four",
        "graph": batch_graph,
    }))
    project["stages"].append({
        "id": f"{batch_id}-3",
        "operation": "text_image_four",
        "file": f"{batch_id}-3.png",
        "batch_id": batch_id,
        "variation": 3,
    })
    exported = workspace.export_comfy_graph(project, {"stage_id": f"{batch_id}-3"})
    assert exported["api_graph"] == batch_graph
    _assert_valid_litegraph(exported["graph"])


def test_local_upscale_and_canvas_size_limit(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"name": "Local Ops", "image": _png_b64((32, 24))})

    scale_graph = workspace.graph(project, {"operation": "local_upscale"}, "u1")
    assert scale_graph["4"]["class_type"] == "ImageScale"
    assert scale_graph["4"]["inputs"]["width"] == 64
    assert scale_graph["4"]["inputs"]["height"] == 48

    model_graph = workspace.graph(project, {"operation": "local_upscale", "upscale_model": "4x-UltraSharp.pth"}, "u2")
    assert model_graph["3"]["class_type"] == "UpscaleModelLoader"
    assert model_graph["4"]["class_type"] == "ImageUpscaleWithModel"

    # Canvas limit raised to 250000
    large_canvas = {"version": 1, "view": {"x": 0, "y": 0, "zoom": 1}, "options": {}, "notes": "x" * 100000}
    saved = workspace.save_canvas(project, {"canvas": large_canvas})
    assert len(saved["canvas"]["notes"]) == 100000
