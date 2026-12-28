<div align="center">

# Scratchpad

**The open-source, BYOK, Glass Box creative canvas inside ComfyUI Desktop.**  
*An open alternative to closed cloud canvas tools like xFigura & Fuser.ai — zero subscription markup, native OS Keychain security, and one-click **Open in ComfyUI** graphs.*

[![Release](https://img.shields.io/github/v/release/KnuckKnuck0123/Scratchpad?include_prereleases&label=Release&color=2ea043)](https://github.com/KnuckKnuck0123/Scratchpad/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-white.svg)](LICENSE)
[![Platform: Windows & macOS](https://img.shields.io/badge/Platform-Windows%20%7C%20Apple%20Silicon%20macOS-1f6feb.svg)](#quick-install)
[![ComfyUI Desktop](https://img.shields.io/badge/ComfyUI-Desktop%20Extension-2ea043.svg)](#quick-install)
[![Models: 1,478 Fal Endpoints](https://img.shields.io/badge/Fal%20Catalog-1%2C478%20Models-8957e5.svg)](#visual-showcase)
[![Security: BYOK Keychain](https://img.shields.io/badge/BYOK-OS%20Keychain%20Only-f0883e.svg)](#byok-security--privacy)

</div>

<p align="center">
  <img src="docs/img/scratchpad-promo.gif" alt="Scratchpad Launch Reel — Bring Your Own API Key: Retro Robot Toy, Pickle Planet Chair Branching & 3D, and Reference + Prompt Translucent Retro Camera" width="100%">
</p>
<p align="center">
  <em>Start with a sketch → Branch into anything → Reference + Prompt → Bring it to life with native audio. Retro Robot Toy, Pickle Planet Lounge Chair (multi-model branching + 3D GLB), and a frosted translucent Retro Compact Camera — powered by your own API key and openable in ComfyUI in one click.</em>
</p>

---

## Why Scratchpad?

Closed node-based AI canvases lock your prompts, media, and pricing behind proprietary SaaS walls. **Scratchpad** gives studios, workshops, architects, and industrial designers a clean freeform node canvas powered directly by **your own API keys** and **ComfyUI Desktop**.

| Capability | Closed SaaS Canvas Tools | Scratchpad (Glass Box) |
| --- | --- | --- |
| **Pricing & Keys** | Monthly seat fee + token markup | **100% Free & MIT** — bring your own Fal / Gemini / Ollama key at raw provider cost |
| **Under the Hood** | Black-box proprietary pipelines | **Glass Box:** Click **Open in ComfyUI** on any card or result to inspect and tweak its live LiteGraph workflow |
| **Model Selection** | Limited curated presets | **1,478 active Fal models** auto-mapped + Google Gemini + Local Ollama + zero-cost local tools |
| **Credential Storage** | Cloud account / plaintext tokens | **Windows Credential Manager** & **macOS Keychain** — never written to disk or shared bundles |
| **Portability** | Proprietary cloud lock-in | Portable `.scratchpad.zip` bundles with full visual lineage, masks, 3D GLBs & estimates |

---

## Visual Showcase

### 1. Sketch → Multi-Model Fan-Out & Comparison Boards
Start from a quick tablet/mouse drawing, snap a notebook sketch (like the **Snip Crab Tape Dispenser** below), or drop any image straight onto the board. Fan out **FLUX 3.1 Edit**, **Nano Banana 3**, and **Seedream 5.5 Edit** side by side behind a single pre-run cost review (`Run All`), auto-build a `Comparison board`, or wipe live in the **Lightbox**.

<p align="center">
  <img src="docs/img/hero-tape-dispenser-lightbox.png" alt="Scratchpad Sketch-to-Render Before/After Wipe on Snip Crab Tape Dispenser" width="100%">
</p>
<p align="center">
  <em>Lined-notebook sketch → industrial design product render inside Scratchpad's Lightbox Before/After wipe — inspectable or exportable to a native ComfyUI graph in one click.</em>
</p>

<table>
  <tr>
    <td width="50%">
      <img src="docs/img/tape-dispenser-canvas.png" alt="Snip Crab Tape Dispenser workflow canvas" width="100%">
      <p align="center"><em>Snip Crab Tape Dispenser: Classic Spine + Sketch-to-Render branching</em></p>
    </td>
    <td width="50%">
      <img src="docs/img/pavilion-multimodel-canvas.png" alt="Architectural Pavilion Multi-Model Fan-Out" width="100%">
      <p align="center"><em>Pavilion Concept Study: 3 models wired into an auto Comparison Board</em></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/img/before-after-lightbox.png" alt="Cross-card Before/After Lightbox compare" width="100%">
      <p align="center"><em>Cross-card A/B Lightbox slider (compare any stage vs Original Source or sibling model)</em></p>
    </td>
    <td width="50%">
      <img src="docs/img/welcome-sketch.png" alt="Scratchpad welcome sketch canvas and starter templates" width="100%">
      <p align="center"><em>Zero-friction start screen: Pen canvas, drag-and-drop, and 1-click starter templates</em></p>
    </td>
  </tr>
</table>

---

### 2. Creative Core Workflows, Video, 3DGS Splats & PBR Studio
Generate, restyle, extend, and inspect across images, video, 3D meshes, and 3D Gaussian Splats without spinning up multi-GB local GPU weights:
- **Creative Image Workflows:** `Image from References` (1–4 wired reference images with no camera lock), `Change Camera Angle` (orbit presets & sliders), `Expand / Outpaint` (`16:9`, `9:16`, `21:9`, or `+25%` zoom out), and `Relight` (`Golden Hour`, `Blue Hour`, `Soft`, `Studio`, `Dramatic`, `Neon`).
- **Video & Foley Audio:** `Text to Video`, `Reference to Video` (1–4 images), `Still to video` (including `FLUX 3 Max Keyframes` and `First→Last Frame`), `Video to Video / Extend`, `Add Sound / Foley` (`Kling Video-to-Audio`), plus free local `Extract Frame` (with hover scrub slider) and `Join Video Clips`.
- **Analyze & PBR Materials:** `Depth Map` (`Depth Anything V2`, `Marigold V2`), `Material ID Pass` (`SAM 2 Auto-Segment`), `Detect Elements` (`Florence-2`), `PBR Material Pack` & 6-map `Extract PBR Maps` (`PATINA PBR`, 1-click `.zip` download).
- **Interactive 3D GLB & 3DGS Splat (`.ply`):** Inspect Three.js `.glb` meshes (`Trellis 2`, `Meshy`) and offline WebGL2 **3D Gaussian Splats (`.ply`)** (`Sperid Labs Idol`, `SAM 3D Objects`) right inside any card — with 1-click **`Snap` / `Snapshot → Board`** to drop any orbited angle back onto the canvas as an Image card.

<table>
  <tr>
    <td width="50%">
      <img src="docs/img/vision-pbr-passes.png" alt="Depth Map, Material ID Pass, and 6-map Extract PBR Maps canvas" width="100%">
      <p align="center"><em>Depth Anything V2 + SAM 2 Material ID + PATINA 6-map Extract PBR Maps</em></p>
    </td>
    <td width="50%">
      <img src="docs/img/lounge-chair-3d.png" alt="Interactive 3D GLB Model Viewer inside Scratchpad" width="100%">
      <p align="center"><em>Interactive local Three.js GLB viewer generated from a concept render</em></p>
    </td>
  </tr>
</table>

---

### 3. Workshop-Ready Inspector, Templates & Cost Control
- **Node Inspector:** Switch aspect ratios (`Auto`, `16:9`, `4:3`, `1:1`, `3:4`, `9:16`), lock or randomize seeds, apply 1-click **Style Presets & Filters** (*Daylight Timber*, *Golden Hour*, *Minimal Concrete*, *Studio Scale Model*, *Watercolor Wash*, *Product Studio*, *Pop Art*, *Blueprint*, *Clay Model*), and sync prompts across sibling cards.
- **Live Scratchboard, Multi-Image Drop & Redline Markup:** Paste (`Ctrl+V`) or drop up to 12 images anywhere on the board, run multiple cards in parallel, scrub video frames (`Grab`), draw **On-Card Redline Markup** (`Pen`, `Arrow`, `Circle` → `Send → Edit`), or export a `2400px` **Pin-Up Contact Sheet PNG**.
- **Studio Mode, Light Mode & Living Wires:** Toggle media-first edge-to-edge **Studio Mode** cards, **Architectural Daylight Light Mode** (or Obsidian Dark Mode), inline **Muse Video 2** playback with native audio toggle, glowing branch energy wires, and double-click / drag-wire **Quick-Spawn** menus.
- **Fast Run & Cost Control:** Optional **Fast Run** confirmation bypass (`$0.10`, `$0.25`, `$0.50`) for single-card jobs alongside inline `Generate · ~$X.XX` cost hints and session spend tracking (`$0.00` pill in the top bar).
- **Visual Project Hub:** Separate **Saved**, **Drafts**, and **Trash** tabs with live search, thumbnails, inline header rename, and 1-click `Clear all drafts`.
- **Save Your Own Templates:** Arrange any custom multi-card graph and save it directly into the template gallery for workshops or teams.
- **Pre-Run Cost Review & Session Spend Pill:** Every paid node quotes estimated provider pricing before execution and tracks estimated session spend (`$0.00` pill in the top bar).

<p align="center">
  <img src="docs/img/inspector-presets.png" alt="Node Inspector with Style Presets, Aspect Ratio, and Seed controls" width="85%">
</p>

---

## Quick Install

### Prerequisites
- [ComfyUI Desktop](https://github.com/Comfy-Org/Comfy-Desktop) (Windows or Apple Silicon macOS) installed and launched at least once.
- Close ComfyUI Desktop before running the installer.

### Option 1 — 1-Click Installer (Recommended for Windows & macOS)

1. Download **`scratchpad-v1.0.0-beta.5.zip`** from [**Releases → Latest**](https://github.com/KnuckKnuck0123/Scratchpad/releases/latest) and unzip it.
2. Double-click the setup script for your OS:
   - **Windows:** double-click **`install.bat`**
   - **macOS (Apple Silicon):** double-click **`install.command`** *(if Gatekeeper asks, right-click → **Open**)*
3. The script automatically detects **ComfyUI Desktop v2 & v1** (or lets you drag-and-drop a custom ComfyUI folder), installs `fal-client` + `certifi` into ComfyUI's `.venv`, deploys Scratchpad into `custom_nodes/scratchpad`, and verifies imports cleanly.
4. Restart **ComfyUI Desktop**, click **Scratchpad** in the sidebar → **Open Scratchpad**.

### Option 2 — ComfyUI Manager (`Install via Git URL`)

1. Open **ComfyUI Manager → Install via Git URL**.
2. Paste `https://github.com/KnuckKnuck0123/Scratchpad` and restart ComfyUI Desktop.

*(Or `git clone https://github.com/KnuckKnuck0123/Scratchpad.git` inside `custom_nodes/` and install `requirements.txt` into ComfyUI's Python environment.)*

<details>
<summary>Option 3 — Manual / CLI Install (Auto-Detecting)</summary>

Windows (PowerShell):
```powershell
& 'C:\path\to\ComfyUI\.venv\Scripts\python.exe' .\tools\install_studio.py --install-deps --verify
```

macOS (Terminal):
```sh
"$HOME/Documents/ComfyUI/.venv/bin/python" ./tools/install_studio.py --install-deps --verify
```

Pass `--comfy-root <path>` if your ComfyUI folder is in a custom location.

</details>

### Connect Your Key
1. Create an API key on [fal.ai/dashboard/keys](https://fal.ai/dashboard/keys) using the **API** preset.
2. Inside Scratchpad, open **Settings → Fal.ai API Key**, paste your key, and click **Verify & Save Fal Key**.

*(Optional)* Configure **Google Gemini** or local **Ollama** (`http://127.0.0.1:11434/v1`) under **Settings → Experimental providers**.

---

## BYOK Security & Privacy

Scratchpad is built **local-first for studio & classroom environments**:
- **OS Keychain Only:** API keys are persisted exclusively in **Windows Credential Manager** or **macOS Keychain** (`Security.framework`). Keys are never written into `project.json`, local provider config files, or environment dumps.
- **No Unintended Calls:** Localhost-only CSRF & origin checks protect settings endpoints, and every paid job binds a temporary per-job client only after you confirm the **Cost Review** dialog.
- **Clean `.scratchpad.zip` Sharing:** Shared project bundles carry your images, masks, graph layout, model choices, and estimates — **never** API keys, `.ini` files, or raw provider logs.

---

## Documentation

- [**Tester Beta Setup & Sharing Guide**](docs/SCRATCHPAD_BETA.md)
- [**Studio Canvas & Recipes Reference**](docs/STUDIO_CANVAS.md)
- [**Product Roadmap (v1.0 → v2.0)**](docs/ROADMAP.md)
- [**Developer / Agent Guide**](AGENTS.md)

---

## License

Released under the [MIT License](LICENSE). Bundles local Three.js viewer runtime (`web/edit_workspace/three.LICENSE`).
