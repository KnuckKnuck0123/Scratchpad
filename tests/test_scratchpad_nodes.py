"""Scratchpad's adapters are exercised with a fake Fal client."""

from pathlib import Path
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
