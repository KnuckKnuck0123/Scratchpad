# Scratchpad — ComfyUI-First Glass Box Canvas

## Architecture Map
- `tools/` — Core Python modules (`edit_workspace.py`, `studio_models.py`, `studio_media.py`, `studio_cost.py`, `studio_credentials.py`, `studio_bundles.py`, `studio_comfy_graph.py`, `scratchpad_nodes.py`, `install_studio.py`).
- `comfyui_nodes/edit_studio/__init__.py` — ComfyUI aiohttp server routes (`/edit-workspace/*`) and node registrations.
- `web/edit_workspace/` — Frontend UI (`index.html`, `style.css`, `icons.js`, `app.js`, `recipes.js`, `templates.js`, `wiring.js`, `scratchpad.js`, `review.js`, `sharing.js`, `mesh-viewer.bundle.js`).
- `web/comfy_extension/edit_studio.js` — LiteGraph host bridge (`Scratchpad.Canvas`).
- `catalog/` — `fal_endpoint_catalog.json`, `studio_recipes.json`, `workshop_templates.json`.
- `tests/` — Pytest suite (must stay mock-only and offline-safe).

## Critical Rules
- **Dual-Allowlist Rule:** Every new static file under `web/edit_workspace/` MUST be added to BOTH `comfyui_nodes/edit_studio/__init__.py` (`asset()`) AND `tools/install_studio.py` (`STUDIO_FILES`), or it will 404 or miss deployment.
- **Product Focus:** Prioritize visual craft, ease of use, and real Fal model access first. Keep experimental LLM and local-only nodes/templates behind `"advanced": true` opt-in toggles.
- **Identity:** Extension folder is always `custom_nodes/scratchpad` (never `grw-edit-studio`).

## Deploy & Verification
- **Deploy:**
  `c:\Users\nknuckles\Documents\ComfyUI-Installs\Comfy\ComfyUI\.venv\Scripts\python.exe scratchpad\tools\install_studio.py --comfy-root c:\Users\nknuckles\Documents\ComfyUI-Installs\Comfy\ComfyUI`
  Frontend HTML/CSS/JS changes take effect on browser reload; Python backend changes require restarting ComfyUI Desktop.
- **JS Check:** Run `node --check` on every `.js` file in `web/edit_workspace/` (excluding `mesh-viewer.bundle.js`) and `web/comfy_extension/edit_studio.js`.
- **Tests:** `Push-Location scratchpad; ..\Comfy\ComfyUI\.venv\Scripts\python.exe -m pytest tests -q`
- **Live QA:** Verify `http://127.0.0.1:8188/edit-workspace/` read-only with zero console/HTTP errors and zero paid submissions.
