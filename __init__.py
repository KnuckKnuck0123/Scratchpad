"""ComfyUI custom-node entrypoint supporting ComfyUI Manager and direct git clone installs."""

import importlib.util
from pathlib import Path
import sys


def _load_extension():
    target = Path(__file__).resolve().parent / "comfyui_nodes/edit_studio/__init__.py"
    spec = importlib.util.spec_from_file_location("_scratchpad_edit_studio", target)
    module = importlib.util.module_from_spec(spec)
    sys.modules["_scratchpad_edit_studio"] = module
    spec.loader.exec_module(module)
    return (
        module.NODE_CLASS_MAPPINGS,
        module.NODE_DISPLAY_NAME_MAPPINGS,
        module.WEB_DIRECTORY,
    )


if "pytest" not in sys.modules:
    NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS, WEB_DIRECTORY = _load_extension()
else:
    NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS, WEB_DIRECTORY = {}, {}, None

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
