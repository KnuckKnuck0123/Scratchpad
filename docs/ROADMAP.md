# Scratchpad Roadmap

## North Star

An open-source, BYOK, **Glass Box ComfyUI-first** creative playground and alternative to xFigura and Fuser.ai — **so easy and fun anyone can use it** (illustrators, product designers, photographers, students, hobbyists, and architects alike), with effortless visual workflows on top and real inspectable ComfyUI graphs underneath.

---

## Shipped — `v1.0.0-beta.1` (Public Workshop Release)

Live on GitHub: [KnuckKnuck0123/Scratchpad](https://github.com/KnuckKnuck0123/Scratchpad) · [Release `v1.0.0-beta.1`](https://github.com/KnuckKnuck0123/Scratchpad/releases/tag/v1.0.0-beta.1)

### Capabilities in `v1.0.0-beta.1`
- **Easy Cross-Platform Install:** 1-click Windows (`install.bat`) and Apple Silicon macOS (`install.command`) installers, ComfyUI Manager (`Install via Git URL`) + `pyproject.toml` support, and auto-detecting `tools/install_studio.py`.
- **3 Core Pillars & 10 Templates:** `Sketch → Render`, `Generate from Scratch`, and `Image Edit`, backed by 10 starter templates (`Sketch → Multi-Model Render`, `Generate from Scratch`, `Image Edit (Multi-Option)`, `Day / Dusk / Night Study`, `Moodboard Style Transfer`, `Concept → Video & 3D`, `Material & Facade Study`, `Render Passes & Analysis Pack`, `PBR Material Studio`, `Blank Canvas`) plus custom user-saved templates.
- **1,466 Fal Endpoints + Vision & PBR Suite:** Curated Top Picks + universal catalog mapping, `Depth Map` (`Depth Anything V2`), `Material ID Pass` (`SAM 2`), `Detect Elements` (`Florence-2`), `PBR Material Pack`, and 6-map `Extract PBR Maps` (`PATINA`), plus Seedance Video and Trellis 2 / Meshy 3D GLB viewer.
- **Project Hub & Workspace UX:** `Saved` / `Drafts` / `Trash` visual cards, inline rename, `Run All` combined batch queue, per-card version switcher (`‹ 2 / 3 ›`), cross-card Before/After Lightbox compare, Node Inspector (`Aspect ratio`, `Seed`, 9 `Style presets`), and session spend pill (`$0.00`).
- **BYOK Security & Glass Box:** Keys saved exclusively in Windows Credential Manager or macOS Keychain, stripped from `.scratchpad.zip` bundles, with 1-click **Open in ComfyUI** export on every card and Lightbox stage.

---

## Immediate Priority — `v1.0.x` Interface, UX & Core Reliability Polish

Focus on craft, usability, and core workflow smoothness **before adding more features**:

- **Broad Creative Appeal ("Easy & Fun for Everyone"):** Broaden default starter sketches, presets, prompts, and UI copy beyond architecture so any creator (product design, illustration, photography, concept art, prop/character design, or architecture) feels immediately at home on first launch.
- **Canvas & Interaction Polish:** Make panning, zooming, drag-to-wire, port snapping, card resizing/truncation, Inspector controls, Lightbox comparisons, and keyboard shortcuts feel buttery and obvious for first-time users.
- **Clarity & Empty/Error States:** Tighten card hierarchy, playful/helpful inline hints, clear actionable API error messages, and clean onboarding/Project Hub flow so there is zero guesswork.
- **Cross-Platform Smoke Tests:** Complete physical Apple Silicon Mac verification (`install.command` Gatekeeper + native macOS Keychain prompts) and clean Windows `install.bat` / ComfyUI Manager install verification, and tidy the `README.md` footer link to the private companion repo.

---

## Phase 1 — `v1.1` First-Class Google Gemini Suite (and Pause Ollama)

Promote **Google Gemini (AI Studio BYOK)** to a first-class cloud provider alongside Fal.ai, and **pause / axe Ollama** to keep Settings and node shelves clean for workshops.

- **Axe Ollama (Deferred):** Remove active Ollama clutter from Settings tabs and workshop templates so users aren't confused configuring local LLM servers (revisit only if explicitly requested later).
- **Gemini Settings First-Class Card:** Promote Google AI Studio BYOK alongside Fal in **Settings** (`MacKeyStore` / `WindowsKeyStore`, header `.key-dot` indicator, direct AI Studio key verification).
- **Gemini LLM Card (Multimodal Thinking Partner):**
  - Input: optional connected image(s) / sketch + creative role preset (`Prompt Director`, `Creative Critique`, `Style & Material Palette`, `Sketch-to-Prompt`) + custom question/prompt.
  - Output: text port wires cleanly into downstream `Prompt` inputs on Fal or Gemini Render/Video cards, plus saves `.txt` critiques in `.scratchpad.zip` bundles.
- **Gemini Image Card:**
  - Direct Google AI Studio image generation & multi-reference image editing (**Nano Banana** / `gemini-3.1-flash-image`, `gemini-2.5-flash-image`) with aspect ratio control, style references, and Before/After Lightbox parity.
- **Gemini Video Card:**
  - Direct Google AI Studio video generation & generative editing (**Gemini Omni 1.2 Flash** / `gemini-omni-1.2-flash` / **Veo**) supporting text-to-video, image-to-video, first-and-last-frame transitions, and optional native audio toggle — wired through the existing local MP4 download, `ffprobe`/`PyAV` inspection, and project playback player.
- **Glass Box Parity:** Every Gemini LLM, Image, and Video card exports cleanly to native ComfyUI nodes via **Open in ComfyUI**.

---

## Phase 2 — `v1.2` Multi-Provider LLM Integration (Big 3 + OpenRouter)

Unify best-in-class LLM intelligence directly inside Scratchpad with clean BYOK key management across the major cloud providers:

- **Supported Providers (OS Keychain Only):** **Google (Gemini)**, **OpenAI**, **Anthropic (Claude)**, and **OpenRouter** (giving access to hundreds of models behind one key).
- **Unified Prompt & Vision Card UX:** Switch providers/models cleanly on any LLM card (multimodal image/sketch critique, prompt expansion, structured art direction, style/material palettes, and motion prompt writing) with honest token/cost previews and downstream `prompt_source` wiring into Image and Video nodes.
- **Zero Settings Bloat:** Clean per-provider connection status dots and key storage exclusively in Windows Credential Manager / macOS Keychain.

---

## Phase 3 — `v1.5` Compounding Canvas & Exploratory Local ComfyUI Utilities

Only once the core UX and Gemini/LLM suites feel dialed in:

- **Compounding Canvas Primitives ("Fuser Mode"):** Topological DAG execution (`Run to Here` / `Run Pipeline`), reusable **Prompt Node**, **Image / Swatch Reference Node**, persistent **Custom Filter Library** (`.custom_filters.json`), marquee multi-select, and workshop sticky notes.
- **Exploratory Lightweight ComfyUI-Native Utilities (`$0.00`, Deferred):** Potential fast CPU / Apple-Silicon-friendly helpers such as `Make Tileable / Seamless Check`, local `Depth → Normal Map`, `Color Grade / Exposure`, `Crop / Pad / Aspect Fit`, `Lineart / Canny Edge`, and `Mask Grow / Feather / Invert` — kept strictly lightweight so laptop/Mac workshop users never need multi-GB weights.

---

## Phase 4 — `v2.0` Hybrid Local GPU & Community Ecosystem

- **Optional Local GPU Workflows:** Opt-in local ComfyUI checkpoints, LoRAs, and ControlNets for discrete-GPU workstations alongside Fal, Gemini, OpenAI, Anthropic, and OpenRouter BYOK.
- **Shareable Workshop Template Packs & Registry:** Packaged studio/workshop template packs and official ComfyUI Registry publishing (`pyproject.toml` already included).
