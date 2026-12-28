# Scratchpad Roadmap

## North Star

An open-source, BYOK, **Glass Box ComfyUI-first** creative playground and alternative to xFigura and Fuser.ai — **so easy and fun anyone can use it** (illustrators, product designers, photographers, students, hobbyists, and architects alike), with effortless visual workflows on top and real inspectable ComfyUI graphs underneath.

---

## Shipped — `v1.0.0-beta.5`

Live on GitHub: [KnuckKnuck0123/Scratchpad](https://github.com/KnuckKnuck0123/Scratchpad) · [Release `v1.0.0-beta.5`](https://github.com/KnuckKnuck0123/Scratchpad/releases/tag/v1.0.0-beta.5)

### Capabilities in `v1.0.0-beta.5`
- **Easy Cross-Platform Install & Registry CI:** 1-click Windows (`install.bat`) and Apple Silicon macOS (`install.command`) installers, ComfyUI Manager (`Install via Git URL`) + `pyproject.toml`, auto-detecting `tools/install_studio.py`, and `.github/workflows/publish.yml`.
- **Live Scratchboard & Parallel Freeform Canvas (`beta.2`–`beta.5`):** Opens straight onto a persistent live Scratchboard with `Ctrl+V`/multi-drop image cards, `Prompt Node`, `Sticky Note`, `Section Frame`, Pan/Select marquee box (`H`/`V`), concurrent per-card cloud execution, **Architectural Daylight Light Mode**, and Dark Mode.
- **Creative Core Suite & 1,478 Active Fal Endpoints:** `Image from References` (1–4 wired images, no camera lock), `Change Camera Angle`, `Expand / Outpaint`, `Relight`, `Sketch → Render`, `Generate from Scratch`, `Image Edit`, `Depth Map`, `Material ID Pass`, `Detect Elements`, `PBR Material Pack`, and 6-map `Extract PBR Maps`.
- **Video Chaining, Foley & Interactive 3D / 3DGS Splats:** `Text to Video`, `Reference to Video` (1–4 images), `Still to video` (`FLUX 3 Max Keyframes`, `First→Last Frame`, `Muse Video 2`), `Video to Video / Extend`, `Add Sound / Foley`, free local `Extract Frame` (hover scrub slider) + `Join Video Clips`, Three.js `.glb` mesh viewer, and offline WebGL2 **3D Gaussian Splat (`.ply`)** viewer with **`Snapshot → Board`**.
- **Daily-Driver Tools:** **On-Card Redline Markup** (`Pen`/`Arrow`/`Circle` → `Send → Edit`), **Fast Run** threshold (`$0.10`/`$0.25`/`$0.50`) + inline cost hints, and 1-click `2400px` **Pin-Up Contact Sheet PNG** export.
- **BYOK Security & Glass Box:** Keys saved exclusively in Windows Credential Manager or macOS Keychain, stripped from `.scratchpad.zip` bundles, with 1-click **Open in ComfyUI** export on every card and Lightbox stage.

---

## Immediate Next Milestones (Pre-Gemini)

Focus on **chained pipelines ("Fuser Mode")** and **universal onboarding/distribution**:

- **Track 1 — True Chained Pipelines ("Fuser Mode"):** Topological DAG execution (`Run Chain` / `Run to Here`) so wired multi-step flows (`Prompt → Image → Relight → Video → Add Foley`) execute end-to-end in one click; zero-cost local **Collage / Moodboard Compositor** node; and 1-click **`Describe Image → Shared Prompt`** right-click helper.
- **Track 2 — Universal Non-Architecture Starter Templates & ComfyUI Registry:** Add creative non-architecture starter templates (*Moodboard → Hero*, *Product Turnaround → 3DGS Splat*, *Relight + Outpaint Trio*, *Video + Foley Reel*, *Redline Sketch → Pin-Up Sheet*), keep `fal_endpoint_catalog.json` fresh, and activate automated **ComfyUI Registry** publishing (`REGISTRY_ACCESS_TOKEN`).
- **Live Desktop & Cross-Platform Smoke Verification:** Finish live end-to-end Desktop QA across Dark/Light Mode (including live `3DGS .ply` orbit + snapshot) and Apple Silicon macOS `install.command` checks.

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
