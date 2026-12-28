"""Tests for studio_recipes, workshop_templates, and install_studio manifest."""

import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import install_studio
import studio_models

ROOT = Path(__file__).resolve().parents[1]


def test_workshop_templates_reference_valid_recipes_endpoints_and_links():
    recipes_doc = json.loads((ROOT / "catalog/studio_recipes.json").read_text(encoding="utf-8"))
    recipes = {item["id"]: item for item in recipes_doc["recipes"]}
    for expected_recipe in (
        "image-edit",
        "llm-partner",
        "gemini-render",
        "local-canny",
        "local-upscale",
        "depth-map",
        "material-id",
        "detect-objects",
        "pbr-material",
        "pbr-extract",
    ):
        assert expected_recipe in recipes
    assert recipes["text-image"]["endpoint"] == "blackforestlabs/flux-3.1/text-to-image"
    assert recipes["text-image-four"]["endpoint"] == "fal-ai/flux/schnell"
    assert recipes["image-edit"]["operation"] == "render"
    assert recipes["image-edit"]["endpoint"] == "blackforestlabs/flux-3.1/edit-image"
    assert recipes["depth-map"]["operation"] == "depth"
    assert recipes["material-id"]["operation"] == "material_id"
    assert recipes["detect-objects"]["operation"] == "detect"
    assert recipes["pbr-material"]["operation"] == "pbr_text"
    assert recipes["pbr-extract"]["operation"] == "pbr_extract"

    templates_doc = json.loads((ROOT / "catalog/workshop_templates.json").read_text(encoding="utf-8"))
    assert templates_doc["version"] == 1
    templates = {item["id"]: item for item in templates_doc["templates"]}
    expected_ids = {
        "blank-prompt",
        "sketch-multimodel",
        "generate-from-scratch",
        "photo-image-edit",
        "day-dusk-night",
        "moodboard-style-transfer",
        "material-study",
        "prompt-lab",
        "concept-to-3d-video",
        "local-free-studio",
        "blank-freeform",
        "render-passes-pack",
        "pbr-material-studio",
    }
    assert expected_ids.issubset(templates)
    visible_starter_ids = [t["id"] for t in templates_doc["templates"] if not t.get("advanced")][:4]
    assert visible_starter_ids == [
        "blank-prompt",
        "sketch-multimodel",
        "generate-from-scratch",
        "photo-image-edit",
    ]
    blank_cards = templates["blank-prompt"]["cards"]
    assert len(blank_cards) == 1
    assert blank_cards[0]["recipe_id"] == "text-image"
    assert blank_cards[0]["prompt"] == ""

    for tmpl in templates_doc["templates"]:
        assert tmpl["start_mode"] in ("sketch", "text")
        assert tmpl["mode"] == "freeform"
        assert tmpl["title"] and tmpl["group"] and tmpl["description"]
        for idx, card in enumerate(tmpl["cards"]):
            recipe = recipes[card["recipe_id"]]
            endpoint = card["endpoint"]
            op = recipe["operation"]
            if endpoint is not None and op in studio_models.MODELS:
                assert endpoint in studio_models.MODELS[op]
            link_from = card.get("link_from")
            if isinstance(link_from, list):
                assert all(isinstance(ref, int) and 0 <= ref < idx for ref in link_from)
            elif isinstance(link_from, int):
                assert 0 <= link_from < idx
            else:
                assert link_from in (None, "source")


def test_install_studio_manifest_includes_new_files():
    required = {
        "tools/studio_comfy_graph.py",
        "catalog/workshop_templates.json",
        "web/edit_workspace/wiring.js",
        "web/edit_workspace/templates.js",
    }
    assert required.issubset(install_studio.STUDIO_FILES)
    # All backend/catalog files we own must exist on disk
    for rel in ("tools/studio_comfy_graph.py", "catalog/workshop_templates.json", "catalog/studio_recipes.json"):
        assert (ROOT / rel).is_file()


def test_install_migrates_legacy_folder_to_scratchpad(tmp_path):
    (tmp_path / "main.py").write_text("", encoding="utf-8")
    legacy = tmp_path / "custom_nodes/grw-edit-studio"
    legacy.mkdir(parents=True)
    (legacy / "__init__.py").write_text("# legacy", encoding="utf-8")

    install_studio.install(tmp_path)

    assert not legacy.exists()
    target = tmp_path / "custom_nodes/scratchpad"
    assert (target / "__init__.py").is_file()
    assert (target / "studio/web/edit_workspace/index.html").is_file()
