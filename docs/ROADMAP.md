# Scratchpad Roadmap

## North Star

An open-source, BYOK, **Glass Box ComfyUI-first** alternative to xFigura and Fuser.ai: an effortless visual creative canvas on top, with inspectable and exportable native ComfyUI graphs underneath.

---

## Shipped — `v1.0.0-beta.1` (Public Workshop Release)

Live on GitHub: [KnuckKnuck0123/Scratchpad](https://github.com/KnuckKnuck0123/Scratchpad) · [Release `v1.0.0-beta.1`](https://github.com/KnuckKnuck0123/Scratchpad/releases/tag/v1.0.0-beta.1)

### Capabilities in `v1.0.0-beta.1`
- **Easy Cross-Platform Install:** 1-click Windows (`install.bat`) and Apple Silicon macOS (`install.command`) installers, ComfyUI Manager (`Install via Git URL`) + `pyproject.toml` support, and auto-detecting `tools/install_studio.py`.
- **3 Core Pillars & 10 Templates:** `Sketch → Render`, `Generate from Scratch`, and `Image Edit`, backed by 10 starter templates (`Sketch → Multi-Model Render`, `Generate from Scratch`, `Image Edit (Multi-Option)`, `Day / Dusk / Night Study`, `Moodboard Style Transfer`, `Concept → Video & 3D`, `Material & Facade Study`, `Render Passes & Analysis Pack`, `PBR Material Studio`, `Blank Canvas`) plus custom user-saved templates.
- **1,466 Fal Endpoints + Vision & PBR Suite:** Curated Top Picks + universal catalog mapping, `Depth Map` (`Depth Anything V2`), `Material ID Pass` (`SAM 2`), `Detect Elements` (`Florence-2`), `PBR Material Pack`, and 6-map `Extract PBR Maps` (`PATINA`), plus Seedance Video and Trellis 2 / Meshy 3D GLB viewer.
- **Project Hub & Workspace UX:** `Saved` / `Drafts` / `Trash` visual cards, inline rename, `Run All` combined batch queue, per-card version switcher (`‹ 2 / 3 ›`), cross-card Before/After Lightbox compare, Node Inspector (`Aspect ratio`, `Seed`, 9 `Style presets`), and session spend pill (`$0.00`).
- **BYOK Security & Glass Box:** Keys saved exclusively in Windows Credential Manager or macOS Keychain, stripped from `.scratchpad.zip` bundles, with 1-click **Open in ComfyUI** export on every card and Lightbox stage.

### Remaining Beta Verification (Quick Checks)
- Physical Apple Silicon Mac smoke test for Gatekeeper (`install.command`) and native macOS Keychain save/read prompts.
- Clean-machine test of `install.bat` and **ComfyUI Manager → Install via Git URL**.
- Clean up or mark coming-soon for the private companion repo link in `README.md`.

---

## Phase 1 — `v1.1` First-Class Gemini Suite & Streamlined Settings

Promote **Google Gemini (AI Studio BYOK)** to a first-class cloud provider alongside Fal.ai, and **pause / axe Ollama** to keep Settings and node shelves clean for workshops.

- **Axe Ollama (Deferred):** Remove active Ollama / generic local-LLM clutter from Settings tabs and workshop templates so users aren't confused configuring local LLM servers (revisit only if explicitly requested later).
- **Gemini Settings First-Class Card:** Promote Google AI Studio BYOK alongside Fal in **Settings** (`MacKeyStore` / `WindowsKeyStore`, header `.key-dot` indicator, direct AI Studio key verification).
- **Gemini LLM Card (Multimodal Thinking Partner):**
  - Input: optional connected image(s) / sketch + system role preset (`Prompt Director`, `Architectural Critique`, `Material Palette`, `Sketch-to-Prompt`) + custom question/prompt.
  - Output: text port wires cleanly into downstream `Prompt` inputs on Fal or Gemini Render/Video cards, plus saves `.txt` critiques in `.scratchpad.zip` bundles.
- **Gemini Image Card:**
  - Direct Google AI Studio image generation & multi-reference image editing (**Nano Banana** / `gemini-3.1-flash-image`, `gemini-2.5-flash-image`) with aspect ratio control, style references, and Before/After Lightbox parity.
- **Gemini Video Card:**
  - Direct Google AI Studio video generation & generative editing (**Gemini Omni 1.2 Flash** / `gemini-omni-1.2-flash` / **Veo**) supporting text-to-video, image-to-video, first-and-last-frame transitions, and optional native audio toggle — wired through the existing local MP4 download, `ffprobe`/`PyAV` inspection, and project playback player.
- **Glass Box Parity:** Every Gemini LLM, Image, and Video card exports cleanly to native ComfyUI nodes via **Open in ComfyUI**.

---

## Phase 2 — `v1.2` Lightweight Local ComfyUI-Native Studio Tools ($0.00)

Zero-cost, fast, CPU- and Apple-Silicon-friendly utilities powered by ComfyUI's own native nodes and lightweight local operations (no heavy multi-GB local checkpoints required).

- **PBR & Texture Utilities (Pairs with Cloud PBR):**
  - **Make Tileable / Seamless Check:** Local image wrap/offset tiling + seam-blend preview for extracted `Extract PBR Maps` outputs.
  - **Depth → Normal Map (Local):** Convert any `Depth Map` pass into a tangent-space Normal map locally in milliseconds.
  - **PBR Channel Adjust:** Lightweight roughness/metalness/height contrast, invert, and levels tweaks right on the canvas.
- **Prep & Post-Processing Utilities:**
  - **Color Grade / Exposure:** Brightness, contrast, saturation, white balance, and subtle LUT/film curve filters.
  - **Crop / Pad / Aspect Fit:** Clean resize, letterbox pad, or aspect crop (`16:9`, `1:1`, `4:3`, `9:16`) before sending to paid APIs.
  - **Lineart / Canny Edge Extract:** Crisp sketch/edge conditioning prep for `Sketch → Render`.
  - **Mask Grow / Feather / Invert:** Quick morphology and edge softness cleanup on painted or SAM masks.
  - **Local Upscale & Pin-Up Comparison Sheet:** Enhanced `Comparison board` (titles, model labels, aspect-clean multi-up layouts for crits) + fast Lanczos/bicubic resize.
- **100% Native Graph Export:** Selecting **Open in ComfyUI** on any local chain produces standard ComfyUI-native utility nodes cleanly wired together.

---

## Phase 3 — `v1.5` Open-Source Fuser Primitives ("Compound Everything on One Canvas")

Deepen multi-step composability so complex multi-stage creative pipelines run effortlessly on one board.

- **Topological DAG Queue (`Run to Here` / `Run Pipeline`):** Resolve upstream dependencies (`Sketch -> Gemini LLM Prompt -> Image Render -> Crop/Grade -> Video` or `PBR Extract -> Make Tileable`), quote combined cost upfront, and execute stages automatically in topological order.
- **Reusable Canvas Primitives:** Dedicated **Prompt Node** (text fan-out to N models), **Image / Swatch Reference Node** (multi-port wiring), and **Canvas Sticky Notes / Marquee Multi-Select** for workshop pin-ups and design crits.
- **Persistent Custom Filter Library:** Save user-defined style & grade recipes in `.custom_filters.json` and reuse them across projects.

---

## Phase 4 — `v2.0` Hybrid Local GPU & Community Ecosystem

- **Optional Local GPU Workflows:** Opt-in local ComfyUI image/LoRA/ControlNet presets for workstations with discrete GPUs, running side-by-side with Fal and Gemini BYOK.
- **Shareable Workshop Template Packs & Registry:** Packaged community/studio template packs and official ComfyUI Registry publishing (`pyproject.toml` already included).
