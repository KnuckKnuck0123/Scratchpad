# Scratchpad Roadmap

## North Star

An open-source, BYOK, **Glass Box ComfyUI-first** alternative to xFigura and Fuser.ai: an effortless visual creative canvas on top, with inspectable and exportable native ComfyUI graphs underneath.

---

## Milestone 1 — v1.0 Workshop Release (Near-Term End Goal)

Deliver a stable, self-contained ComfyUI Desktop extension (`custom_nodes/scratchpad`) ready for live workshop testers on Windows and macOS.

### Shipped Capabilities

- **3 Core Pillars:** `Sketch → Render`, `Generate from Scratch`, and `Image Edit`, backed by pre-wired starter templates (`Sketch → Multi-Model Render`, `Generate from Scratch`, `Image Edit (Multi-Option)`, `Day / Dusk / Night Study`, `Moodboard Style Transfer`, `Concept → Video & 3D`, `Material & Facade Study`, `Blank Canvas`, plus experimental `LLM Prompt Lab` and `100% Free Local Studio`).
- **Fal Model Discovery:** 1,466 Fal endpoints searchable in-app alongside curated **Top Picks** and node-compatibility filtering.
- **Visual Project Hub:** `Projects` Hub organized into `Saved`, `Drafts`, and `Trash` tabs with search, thumbnail previews, and inline project title rename.
- **Batch Execution & Live Status:** Live running indicator on active cards and toolbar plus a `Run All` batch queue with combined pre-run cost review.
- **Canvas & Inspector Controls:** Node Inspector `Aspect ratio` presets, `Seed` input/randomizer, `Style presets` & Filters, and canvas drag-and-drop image references.
- **Version History & Cross-Card Comparison:** Per-card version switcher (`‹ 2 / 3 ›`), cross-card before/after Lightbox with `Compare with` stage picker and swipe slider, local `Comparison board`, and an interactive 3D GLB viewer.
- **Fal Vision & Cloud PBR Passes:** `Analyze` and `Materials` nodes supporting Fal Vision passes (`Depth` / `Material ID` / `Detect`) and cloud `PATINA PBR Material / Extract` (`fal-ai/patina/material/extract`).
- **Session Spend Tracker & Local Keychain:** Header spend pill (`$0.00`, click to reset) for running API cost awareness, with provider keys stored in Windows Credential Manager or macOS Keychain and excluded from `.scratchpad.zip` bundles.
- **Glass Box Bridge (`Open in ComfyUI`):** One-click conversion from any card or Lightbox stage into a topological native ComfyUI workflow graph loaded directly onto the ComfyUI canvas.

### Exit Steps to Cut v1.0

1. **Clean ComfyUI Desktop Restart & Live Verification:** Restart ComfyUI Desktop and run one live verification pass across the new PBR and Vision endpoints (`fal-ai/patina/material/extract`, `fal-ai/image-preprocessors/depth-anything/v2`, and `fal-ai/sam2/auto-segment`).
2. **Clean Git Commits & Release Tagging:** Commit verified changes cleanly and apply the `v1.0-workshop-beta` tag on both `scratchpad` and `comfyui-fal-workflows`.
3. **Portable Beta ZIP & Fresh-Instance Test:** Build the portable beta archive with `tools/build_scratchpad_beta.py` and test installation and launch on a fresh Windows/macOS ComfyUI Desktop instance.

---

## Milestone 2 — v1.5 Open-Source Fuser Primitives ("Compound Everything on One Canvas")

Deepen multi-step composability so complex multi-stage creative pipelines stay effortless on a single board.

- **Topological DAG Queue:** Add `Run to Here` and `Run Pipeline` actions that resolve upstream dependencies and execute multi-stage subgraphs cleanly in topological order.
- **Reusable Prompt & Reference Primitives:** Add a free reusable **Prompt Node** and a visual **Image / Swatch Reference Node** with multi-port fan-out wiring into downstream generators and edits.
- **Custom Filter Library & Workshop Pin-Up Tools:** Persist user-created **Custom Filter Library** presets in `.custom_filters.json`, and add workshop pin-up tools (marquee multi-select and canvas sticky notes).

---

## Milestone 3 — v2.0 Multi-Provider & Local Hybrid BYOK

Broaden zero-cost local execution and pluggable cloud providers without sacrificing Glass Box portability.

- **Local GPU Hybrid Workflows:** Add zero-cost local GPU tools when desired, including local Depth → Normal Map generation and native ComfyUI checkpoints, LoRAs, and ControlNets.
- **First-Class Provider Plugins:** Add **Replicate**, **OpenAI Image**, and **Gemini Imagen / Veo** provider plugins on top of `ProviderRegistry`.
- **Shareable Template Packs:** Support packaged, shareable community and studio template packs for workshops, courses, and architectural teams.
