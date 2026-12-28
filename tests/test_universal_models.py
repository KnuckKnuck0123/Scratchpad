"""Tests for expanded flagship Fal models, universal catalog mapping, and pavilion sketch."""

import json
from pathlib import Path
import sys

from PIL import Image
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from edit_workspace import Workspace
import scratchpad_nodes
import studio_models

ROOT = Path(__file__).resolve().parents[1]


def test_all_curated_fal_models_exist_in_catalog_and_validate():
    catalog = json.loads((ROOT / "catalog/fal_endpoint_catalog.json").read_text(encoding="utf-8"))
    for op, models in studio_models.MODELS.items():
        if op in studio_models.DIRECT_OPERATIONS:
            continue
        minimum = 1 if op in ("pbr_text", "video_audio") else 2
        assert len(models) >= minimum, op
        for endpoint in models:
            assert endpoint in catalog["models"], f"{op}: {endpoint} missing from catalog"
            studio_models.validate_model(op, endpoint, catalog)
    assert len(studio_models.MODELS["sketch_render"]) >= 10
    assert len(studio_models.MODELS["text_image"]) >= 10


def test_universal_catalog_model_validation_and_category_boundaries(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.create({"start": "text", "name": "Catalog test"})

    # Non-curated active image-to-image model should quote and build graph cleanly
    quote = workspace.quote(project, {
        "operation": "sketch_render",
        "endpoint": "bria/fibo-edit/restyle",
        "prompt": "Warm timber and limestone",
    })
    assert quote["endpoint"] == "bria/fibo-edit/restyle"

    # Cross-category mismatch (3D model in text_image) must still be rejected
    with pytest.raises(ValueError, match="compatible model"):
        workspace.quote(project, {
            "operation": "text_image",
            "endpoint": "fal-ai/trellis-2",
            "prompt": "Pavilion",
        })


def test_map_uploaded_images_covers_flagship_and_universal_endpoints():
    assert scratchpad_nodes.map_uploaded_images("blackforestlabs/flux-3.1/edit-image", ["https://a/1.png"]) == {
        "image_urls": ["https://a/1.png"]
    }
    assert scratchpad_nodes.map_uploaded_images("bytedance/seedream/v5.5/edit", ["https://a/1.png", "https://a/2.png"]) == {
        "image_urls": ["https://a/1.png", "https://a/2.png"]
    }
    assert scratchpad_nodes.map_uploaded_images("alibaba/wan-3.0/image-to-video", ["https://a/1.png"]) == {
        "image_url": "https://a/1.png"
    }
    assert scratchpad_nodes.map_uploaded_images("fal-ai/hyper3d/rodin/v2.5", ["https://a/1.png"]) == {
        "image_urls": ["https://a/1.png"]
    }
    assert scratchpad_nodes.map_uploaded_images("some-vendor/custom-edit", ["https://a/1.png", "https://a/2.png"]) == {
        "image_url": "https://a/1.png",
        "image_urls": ["https://a/1.png", "https://a/2.png"],
    }


def test_pavilion_sketch_creates_1024x768_project(tmp_path):
    workspace = Workspace(tmp_path, "http://127.0.0.1:8188")
    project = workspace.pavilion_sketch()
    assert project["name"] == "Cantilever Pavilion Sketch"
    assert (project["width"], project["height"]) == (1024, 768)
    with Image.open(workspace.path(project["id"]) / "source.png") as img:
        assert img.size == (1024, 768)
