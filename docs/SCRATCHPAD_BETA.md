# Scratchpad beta for Windows and macOS

Scratchpad is a ComfyUI Desktop extension (`custom_nodes/scratchpad`). Before connecting an API key, you can sketch, browse 1,466 Fal models, run free local tools, open shared `.scratchpad.zip` projects, and review saved images, videos, and 3D meshes. Paid cloud jobs run through Fal and are billed to the account that owns the connected key.

## Install

1. Install [ComfyUI Desktop](https://github.com/Comfy-Org/Comfy-Desktop) and start it once so its environment is initialized.
2. Extract the Scratchpad beta ZIP. Close ComfyUI Desktop, then open PowerShell (Windows) or Terminal (macOS) inside the extracted folder.
3. Point the commands below at your ComfyUI backend folder (the directory containing `main.py` and `custom_nodes`) and its Python executable. The examples assume Desktop created `.venv` inside that folder; substitute your actual path if Desktop placed it elsewhere.

Windows (PowerShell):

```powershell
$comfy = 'C:\path\to\ComfyUI'
$python = "$comfy\.venv\Scripts\python.exe"
uv pip install --python $python -r requirements.txt
& $python .\tools\install_studio.py --comfy-root $comfy
```

macOS (Apple Silicon Terminal):

```sh
comfy="$HOME/Documents/ComfyUI"
python="$comfy/.venv/bin/python"
uv pip install --python "$python" -r requirements.txt
"$python" ./tools/install_studio.py --comfy-root "$comfy"
```

> On macOS ComfyUI Desktop, `install_studio.py` accepts either a standalone folder containing `main.py` or a ComfyUI Desktop user folder containing `custom_nodes/` (such as `~/Documents/ComfyUI`). If your ComfyUI Python environment uses `pip` instead of `uv`, run `"$python" -m pip install -r requirements.txt` with that same Python executable before running `tools/install_studio.py`.

4. `install_studio.py` installs Scratchpad into `custom_nodes/scratchpad` (replacing any legacy `custom_nodes/grw-edit-studio` folder while keeping your saved projects intact). Reopen ComfyUI Desktop, click **Scratchpad** in the sidebar, and choose **Open Scratchpad**.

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
- **Glass Box (`Open in ComfyUI`):** Click **Open in ComfyUI** (on a card or inside the Lightbox) to convert any Scratchpad pipeline into a native ComfyUI workflow graph and load it straight onto the ComfyUI Desktop canvas.

## Open or share a project (`.scratchpad.zip`)

- **Open a shared project:** Click **Projects → Import…** (or **⋯ → Import project…**) and choose a `.scratchpad.zip` file. Import creates a local copy with its own project ID so you can inspect images, play saved videos, or orbit 3D GLB models without re-running paid jobs.
- **Share a project:** Click **⋯ → Share project… → Download project bundle** (or **Share** from the **Projects** Hub). Send that `.scratchpad.zip` separately from the installer ZIP. It packages your images, masks, references, node graph, model selections, saved media, and cost estimates when available—review prompts and assets before sharing. API keys and raw provider logs stay strictly on your device.
