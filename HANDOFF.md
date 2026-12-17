# Scratchpad handoff

## December 17, 2026

Implemented **Scratchpad v2 ("Glass Box" ComfyUI-First Canvas)** and completed the **`comfyui-fal-workflows` cleanup**:

- **Sibling `comfyui-fal-workflows` cleanup:** Removed 22 legacy Scratchpad/Studio Canvas files and directories so `comfyui-fal-workflows` is a pure, free native ComfyUI + Fal workflow pack (37 GUI graphs, 28 API graphs, 10 native test modules, `50 passed, 22 subtests passed`).
- **Glass Box ComfyUI Bridge (`tools/studio_comfy_graph.py`, `POST api/export-comfy-graph`, `edit_studio.js`):** Any Scratchpad card, recipe, or saved stage converts to a topological left-to-right LiteGraph workflow JSON (`version: 0.4`, wired links, preserved widget values, group frame, and explanatory `Note` node) and opens directly on ComfyUI's native canvas via **Open in ComfyUI** (or downloads `.comfyui.json` when standalone).
- **Freeform Drag-to-Wire, Templates, Fan-Out & Undo/Redo (`wiring.js`, `templates.js`, `catalog/workshop_templates.json`):**
  - Port-to-port drag wiring connects image stages or LLM text outputs (`prompt_source`) directly to downstream cards; dropping onto empty canvas opens the recipe library at the drop coordinates.
  - Double-click or select + `Delete`/`Backspace` disconnects wires; **Undo / Redo** (`Ctrl+Z`/`Ctrl+Y`, 25 steps) and **Tidy canvas** auto-layout are built into the toolbar.
  - **Freeform mode** collapses the 5 downstream spine cards (`Studio Spine` toggle restores them anytime).
  - **6 Workshop Starter Templates** (`sketch-multimodel`, `material-study`, `prompt-lab`, `concept-to-3d-video`, `local-free-studio`, `blank-freeform`) + **Fan out models…** modal for side-by-side multi-model comparison with optional auto-wired Comparison board.
- **Multi-Provider BYOK, LLM Thinking Partner & Free Local Nodes (`studio_credentials.py`, `studio_models.py`, `studio_cost.py`, `scratchpad_nodes.py`):**
  - `ProviderRegistry` adds **Google Gemini** (AI Studio key in OS keychain / `GEMINI_API_KEY`) and **LLM / Local Ollama** (loopback Ollama without key, or OpenAI-compatible URL + Bearer key) alongside Fal, exposed in **Settings** (`/edit-workspace/settings/providers`).
  - Added **LLM Design Partner** (`llm_partner` -> `.txt` stages in `media` & `.scratchpad.zip` bundles), **Gemini Direct Render** (`gemini_render`), **Local Canny Edges** (`local_canny`), and **Local Lanczos Upscale** (`local_upscale`).
- **Deployment & Verification (offline, zero paid API calls):**
  - Deployed to `Comfy/ComfyUI/custom_nodes/scratchpad` via `tools/install_studio.py` (removing legacy `grw-edit-studio`).
  - Built and validated beta archive via `tools/build_scratchpad_beta.py` (29 files, zero credentials).
  - `pytest` passed 45 tests in `scratchpad`; `node --check` passed on all 9 JS files.

## Resume

1. Restart **ComfyUI Desktop** so it picks up `ScratchpadLLMPartner`, `ScratchpadGeminiGenerate`, and the updated `scratchpad` custom node routes/assets.
2. Open **Scratchpad → Open Scratchpad**, test **Workshop templates** (try **100% Free Local Studio** first for zero-cost verification), drag wires between ports, and click **Open in ComfyUI** to verify the Glass Box handoff on the native ComfyUI canvas.
3. Optional: add a Gemini key or point **Settings → LLM / Local Ollama** at a running local Ollama instance to run `LLM Design Partner` live.
