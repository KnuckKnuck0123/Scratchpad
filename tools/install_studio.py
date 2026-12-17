"""Install Scratchpad into a ComfyUI instance without modifying its workflows or other extensions."""

import argparse
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parents[1]
ENTRYPOINT = "comfyui_nodes/edit_studio/__init__.py"
STUDIO_FILES = (
    "tools/edit_workspace.py", "tools/studio_media.py", "tools/studio_cost.py", "tools/studio_models.py",
    "tools/studio_credentials.py", "tools/studio_bundles.py", "tools/studio_comfy_graph.py",
    "tools/update_fal_catalog.py", "tools/scratchpad_nodes.py",
    "catalog/fal_endpoint_catalog.json", "catalog/studio_recipes.json", "catalog/workshop_templates.json",
    "web/edit_workspace/index.html", "web/edit_workspace/icons.js", "web/edit_workspace/app.js", "web/edit_workspace/recipes.js", "web/edit_workspace/style.css",
    "web/comfy_extension/edit_studio.js", "web/edit_workspace/review.js", "web/edit_workspace/scratchpad.js",
    "web/edit_workspace/sharing.js", "web/edit_workspace/wiring.js", "web/edit_workspace/templates.js",
    "web/edit_workspace/mesh-viewer.bundle.js", "web/edit_workspace/three.LICENSE",
)


def install(comfy_root):
    comfy_root = Path(comfy_root).expanduser().resolve()
    if not ((comfy_root / "main.py").is_file() or (comfy_root / "custom_nodes").is_dir()):
        raise ValueError("Choose the ComfyUI directory containing main.py or custom_nodes.")
    extension = comfy_root / "custom_nodes/scratchpad"
    legacy = comfy_root / "custom_nodes/grw-edit-studio"
    if legacy.is_dir() and not legacy.is_symlink():
        shutil.rmtree(legacy)
    package = extension / "studio"
    extension.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / ENTRYPOINT, extension / "__init__.py")
    for name in STUDIO_FILES:
        destination = package / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / name, destination)
    print(f"Scratchpad installed at {extension}. Restart ComfyUI Desktop.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--comfy-root", type=Path, required=True)
    args = parser.parse_args()
    install(args.comfy_root)
