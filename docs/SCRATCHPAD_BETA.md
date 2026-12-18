# Scratchpad beta for Windows and macOS

Scratchpad is a ComfyUI Desktop extension (`custom_nodes/scratchpad`). Before connecting an API key, you can sketch, browse 1,478 Fal models, run free local tools, open shared `.scratchpad.zip` projects, and review saved images, videos, and 3D meshes. Paid cloud jobs run through Fal and are billed to the account that owns the connected key.

## Install

### Easiest (1-Click Setup)

1. Install [ComfyUI Desktop](https://github.com/Comfy-Org/Comfy-Desktop) and start it once so its Python environment is initialized, then close it.
2. Extract the Scratchpad release ZIP (`scratchpad-v1.0.0-beta.3.zip`):
   - **Windows:** double-click **`install.bat`**
   - **macOS (Apple Silicon):** double-click **`install.command`** *(right-click → **Open** on first run)*
3. Restart ComfyUI Desktop, click **Scratchpad** in the sidebar, and choose **Open Scratchpad**.

> **ComfyUI Manager:** You can also install directly from **Manager → Install via Git URL** using `https://github.com/KnuckKnuck0123/Scratchpad`.

### Manual CLI Install (Auto-Detect or Custom Path)

Windows (PowerShell):

```powershell
$comfy = 'C:\path\to\ComfyUI'
$python = "$comfy\.venv\Scripts\python.exe"
& $python .\tools\install_studio.py --install-deps --verify --comfy-root $comfy
```

macOS (Apple Silicon Terminal):

```sh
comfy="$HOME/Documents/ComfyUI"
python="$comfy/.venv/bin/python"
"$python" ./tools/install_studio.py --install-deps --verify --comfy-root "$comfy"
```

> Both **ComfyUI Desktop v2** (`Comfy Desktop/installations.json`, nested `ComfyUI/` folder, bundled `uv`) and **ComfyUI Desktop v1** (`config.json`) are auto-detected by `install.bat`, `install.command`, and `install_studio.py`, with a drag-and-drop folder prompt if ComfyUI lives in a custom path. `install_studio.py` accepts either a standalone folder containing `main.py` or a ComfyUI Desktop user folder containing `custom_nodes/`.

`install_studio.py` installs Scratchpad into `custom_nodes/scratchpad` (replacing any legacy `custom_nodes/grw-edit-studio` folder while keeping your saved projects intact).

Both Windows and macOS (`darwin`) platforms—including Credential Manager / macOS Keychain bindings, SSL certificates (`certifi`), `Cmd+Z` / `Cmd+Shift+Z` shortcuts, trackpad pinch zoom, and ComfyUI Desktop user-folder installation—are covered in the test suite.

## Connect to Fal

1. Create a key with the **API** preset on the [Fal key dashboard](https://fal.ai/dashboard/keys).
2. In Scratchpad, open **Settings → Fal.ai API Key**, paste your key, and click **Verify & Save Fal Key** (or **Update Fal Key** to replace an existing one).

The verification step uses a read-only Fal call. Scratchpad saves your key in Windows Credential Manager or macOS Keychain and uses it only for Scratchpad jobs. **Disconnect** disables paid Fal runs on this device until you connect again; existing native ComfyUI workflows keep using their own configuration. **Settings** also includes optional **Experimental providers (Google Gemini & Local Ollama)** for BYOK Gemini or free local Ollama workflows.

## Workspace & starter workflow highlights

- **Projects Hub:** Click **Projects** in the header to switch between **Saved**, **Drafts**, and **Trash**, search projects, or click the active project title in the header to rename it inline.
- **Starter Templates:** Launch pre-wired boards from the start screen or **Templates** in the header—including **Sketch → Multi-Model Render**, **Generate from Scratch**, **Image Edit** (**Image Edit (Multi-Option)**), and **Day / Dusk / Night Study**—or save your own layout via **Save canvas as template**.
- **Run & Track Spend:** Run individual cards or click **Run All** in the bottom canvas toolbar to batch all ready cards behind one combined cost review. Watch estimated session spend in the header (`$0.00` pill; click to reset).
- **Inspect, Filter & Compare:** Use the Node Inspector for `Aspect ratio`, `Seed`, `Style presets` & Filters, drag-and-drop image references onto the canvas, flip through per-card versions (`‹ 2 / 3 ›`), and open any image in the Lightbox to pick another stage under **Compare with** for a before/after slider.
- **Analyze & Materials:** Open **+ Add Node** for **Analyze** and **Materials** nodes (Fal vision passes such as depth/detection/segmentation and cloud PBR material extraction) alongside image, video, and 3D cards.
- **Studio Mode, Light Mode & Quick-Spawn:** Toggle media-first **Studio Mode** folded cards in the bottom toolbar, switch between **Architectural Daylight Light Mode** and **Obsidian Dark Mode** in the header, hover video cards (**Meta Muse Video 2** with native audio / **Seedance**) for inline playback, watch glowing branch energy wires on hover/selection, and drag a wire onto empty canvas (or double-click) for the floating **Spawn Node** menu.
- **Instant Delight Exports:** Copy any completed image straight to your clipboard (`Copy image` in the Lightbox or card quickbar), download a 3D-ready **`PBR Material Pack (.zip)`** from `PBR Material Pack` / `Extract PBR Maps` cards, or pick from playful starter sketches (**Crab Tape Dispenser**, **Retro Robot Toy**, **Modern Pavilion**).
- **Glass Box (`Open in ComfyUI`):** Click **Open in ComfyUI** (on a card or inside the Lightbox) to convert any Scratchpad pipeline into a native ComfyUI workflow graph and load it straight onto the ComfyUI Desktop canvas.

## Open or share a project (`.scratchpad.zip`)

- **Open a shared project:** Click **Projects → Import…** (or **⋯ → Import project…**) and choose a `.scratchpad.zip` file. Import creates a local copy with its own project ID so you can inspect images, play saved videos, or orbit 3D GLB models without re-running paid jobs.
- **Share a project:** Click **⋯ → Share project… → Download project bundle** (or **Share** from the **Projects** Hub). Send that `.scratchpad.zip` separately from the installer ZIP. It packages your images, masks, references, node graph, model selections, saved media, and cost estimates when available—review prompts and assets before sharing. API keys and raw provider logs stay strictly on your device.
