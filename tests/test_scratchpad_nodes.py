"""Scratchpad's adapters are exercised with a fake Fal client."""

from pathlib import Path
import json
import sys
from types import SimpleNamespace

import pytest
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import scratchpad_nodes


def test_scratchpad_routes_only_its_bound_job_and_maps_optional_style(monkeypatch):
    calls = []
    images = torch.zeros((1, 16, 16, 3))

    def bind_prompt(prompt_id):
        assert prompt_id == "reviewed"
        return object()

    def upload(client, image):
        calls.append("upload")
        return f"https://v3.fal.media/{len(calls)}.png"

    def result(client, endpoint, arguments):
        calls.append((endpoint, arguments))
        return {"images": [{"url": "https://v3.fal.media/completed.png"}]}

    monkeypatch.setitem(sys.modules, "comfy_execution.utils", SimpleNamespace(
        get_executing_context=lambda: SimpleNamespace(prompt_id="reviewed")))
    monkeypatch.setattr(scratchpad_nodes, "upload", upload)
    monkeypatch.setattr(scratchpad_nodes, "provider_result", result)
    monkeypatch.setattr(scratchpad_nodes, "image_tensor", lambda url: images[0])
    node = scratchpad_nodes.node_classes(SimpleNamespace(client=bind_prompt))["ScratchpadFalRender"]()
    for reference, expected in ((None, 1), (images, 2)):
        calls.clear()
        output, _ = node.render("fal-ai/flux-2-pro/edit", "A claw-shaped tape dispenser", "{}",
                                image_1=images, image_2=reference, seed=42)
        assert output.shape == images.shape
        assert calls[:-1] == ["upload"] * expected
        endpoint, arguments = calls[-1]
        assert endpoint == "fal-ai/flux-2-pro/edit"
        assert len(arguments["image_urls"]) == expected
        assert arguments["seed"] == 42


def test_scratchpad_cannot_fall_back_to_an_unreviewed_request(monkeypatch):
    monkeypatch.setitem(sys.modules, "comfy_execution.utils", SimpleNamespace(get_executing_context=lambda: None))

    def reject(prompt_id):
        assert prompt_id is None
        raise ValueError("Run from cost review")

    node = scratchpad_nodes.node_classes(SimpleNamespace(client=reject))["ScratchpadFalRender"]()
    with pytest.raises(ValueError, match="cost review"):
        node.render("fal-ai/flux/schnell", "text-only test", "{}")


def test_draw_detection_overlay_handles_normalized_and_pixel_boxes():
    base = torch.zeros((1, 100, 120, 3), dtype=torch.float32)
    annotated = scratchpad_nodes._draw_detection_overlay(
        base,
        [
            {"box": [0.1, 0.2, 0.5, 0.6], "label": "window"},
            {"box": [60, 20, 110, 80], "label": "facade"},
        ],
    )
    assert annotated.shape == (1, 100, 120, 3)
    assert annotated.dtype == torch.float32
    assert float(annotated.max()) > 0.5


def test_florence_detection_maps_text_input_and_returns_annotated_bboxes(monkeypatch):
    captured = []
    img = torch.zeros((1, 64, 64, 3), dtype=torch.float32)

    def fake_result(client, endpoint, arguments):
        captured.append((endpoint, dict(arguments)))
        return {
            "results": {
                "bboxes": [{"box": [0.1, 0.1, 0.8, 0.8], "label": "roof"}],
            }
        }

    monkeypatch.setitem(sys.modules, "comfy_execution.utils", SimpleNamespace(
        get_executing_context=lambda: SimpleNamespace(prompt_id="det")))
    monkeypatch.setattr(scratchpad_nodes, "upload", lambda client, image: "https://v3.fal.media/in.png")
    monkeypatch.setattr(scratchpad_nodes, "provider_result", fake_result)
    node = scratchpad_nodes.node_classes(SimpleNamespace(client=lambda pid: object()))["ScratchpadFalRender"]()

    out_img, out_meta = node.render(
        "fal-ai/florence-2-large/open-vocabulary-detection",
        "roof, windows",
        "{}",
        image_1=img,
    )
    assert out_img.shape == (1, 64, 64, 3)
    assert json.loads(out_meta)["bboxes"][0]["label"] == "roof"
    assert captured[-1][1]["text_input"] == "roof, windows"
    assert "prompt" not in captured[-1][1]

    out_img2, out_meta2 = node.render(
        "fal-ai/florence-2-large/object-detection",
        "ignored prompt",
        "{}",
        image_1=img,
    )
    assert out_img2.shape == (1, 64, 64, 3)
    assert json.loads(out_meta2)["bboxes"][0]["label"] == "roof"
    assert "prompt" not in captured[-1][1]
    assert "text_input" not in captured[-1][1]


def test_sam2_combined_mask_and_patina_map_types_with_resize(monkeypatch):
    img = torch.zeros((1, 32, 32, 3), dtype=torch.float32)
    monkeypatch.setitem(sys.modules, "comfy_execution.utils", SimpleNamespace(
        get_executing_context=lambda: SimpleNamespace(prompt_id="vision")))
    monkeypatch.setattr(scratchpad_nodes, "upload", lambda client, image: "https://v3.fal.media/in.png")
    node = scratchpad_nodes.node_classes(SimpleNamespace(client=lambda pid: object()))["ScratchpadFalRender"]()

    # SAM2 combined_mask fallback
    monkeypatch.setattr(
        scratchpad_nodes,
        "provider_result",
        lambda client, endpoint, arguments: {"combined_mask": {"url": "https://v3.fal.media/mask.png"}},
    )
    monkeypatch.setattr(scratchpad_nodes, "image_tensor", lambda url: torch.ones((32, 32, 3), dtype=torch.float32))
    out_mask, out_meta = node.render("fal-ai/sam2/auto-segment", "", "{}", image_1=img)
    assert out_mask.shape == (1, 32, 32, 3)
    assert out_meta == ""

    # PATINA multi-map with different dimensions and map_types
    monkeypatch.setattr(
        scratchpad_nodes,
        "provider_result",
        lambda client, endpoint, arguments: {
            "images": [
                {"url": "https://v3.fal.media/albedo.png", "map_type": "basecolor"},
                {"url": "https://v3.fal.media/normal.png", "map_type": "normal"},
                {"url": "https://v3.fal.media/extra.png"},
            ]
        },
    )

    def fake_download(url):
        if "albedo" in url:
            return torch.full((48, 48, 3), 0.5, dtype=torch.float32)
        return torch.full((24, 24, 3), 0.25, dtype=torch.float32)

    monkeypatch.setattr(scratchpad_nodes, "image_tensor", fake_download)
    out_pbr, out_pbr_meta = node.render("fal-ai/patina/material", "concrete", "{}")
    assert out_pbr.shape == (3, 48, 48, 3)
    assert json.loads(out_pbr_meta) == {"map_types": ["basecolor", "normal", "map_3"]}


def test_provider_result_sanitizes_4xx_validation_detail():
    class FakeErr(Exception):
        def __init__(self):
            self.status_code = 422
            self.response = SimpleNamespace(
                text='{"detail":"Field prompt required at https://fal.ai/schema key=secret-123"}'
            )

    class FakeClient:
        def submit(self, endpoint, arguments=None):
            raise FakeErr()

    with pytest.raises(RuntimeError) as exc:
        scratchpad_nodes.provider_result(FakeClient(), "fal-ai/patina/material/extract", {})
    msg = str(exc.value)
    assert "(HTTP 422)" in msg
    assert "Field prompt required" in msg
    assert "https://fal.ai" not in msg
    assert "secret-123" not in msg
