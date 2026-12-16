# Scratchpad beta for Windows and macOS

Scratchpad is an extension for ComfyUI Desktop. You can sketch, browse models, open shared projects, and review saved images, videos, and meshes before connecting a Fal key. Generations run through Fal and are billed to the account that owns the connected key.

## Install

1. Install ComfyUI Desktop and start the instance once.
2. Extract the Scratchpad beta ZIP. Close ComfyUI Desktop and open PowerShell or Terminal in the extracted folder.
3. Substitute the backend folder containing `main.py` and `custom_nodes` and use the Python executable from that instance. The examples assume the environment is in `.venv` under the backend folder. Use the environment’s actual path if Desktop put it elsewhere.

```powershell
$comfy = 'C:\path\to\ComfyUI'
$python = "$comfy\.venv\Scripts\python.exe"
uv pip install --python $python -r requirements.txt
& $python .\tools\install_studio.py --comfy-root $comfy
```

```sh
comfy='/path/to/ComfyUI'
python="$comfy/.venv/bin/python"
uv pip install --python "$python" -r requirements.txt
"$python" ./tools/install_studio.py --comfy-root "$comfy"
```

4. Reopen ComfyUI Desktop and choose **Scratchpad → Open Scratchpad**. If the instance has pip already, `python -m pip install -r requirements.txt` with that instance's Python also works.

The macOS build targets Apple Silicon ComfyUI Desktop. The beta has been exercised on Windows. Native Keychain behavior still needs a Mac tester. [ComfyUI Desktop requirements](https://github.com/Comfy-Org/Comfy-Desktop)

## Connect to Fal

Create a key with the **API** preset on the [Fal key dashboard](https://fal.ai/dashboard/keys). Paste it into **Scratchpad → Settings → Fal API key** and select **Verify and save**. The check uses a read-only Fal call. Scratchpad stores the key in Windows Credential Manager or macOS Keychain and uses it for Scratchpad jobs. **Disconnect** disables paid Scratchpad runs on this device until you connect again. Existing ComfyUI workflows keep using their own configuration.

## Open or share a project

To open a `.scratchpad.zip`, select **Import project**. Import creates a local copy with its own project identity. Open the video card and press Play to review a saved clip without generating it again.

To send a project to another tester, select **Share project → Download project bundle**. Share that ZIP separately from the installer. It contains the project’s images, masks, references, model selections, recipe links, and saved media. It also includes saved cost estimates when available. Review the project’s prompts and assets before sharing. API keys and raw provider logs stay on the original device.
