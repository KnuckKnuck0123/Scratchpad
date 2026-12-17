#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "=================================================="
echo "  Scratchpad for ComfyUI Desktop - macOS Setup"
echo "=================================================="
echo

COMFY_ROOT=""
CFG_PATH="$HOME/Library/Application Support/ComfyUI/config.json"

if [[ -f "$CFG_PATH" ]]; then
  if command -v /usr/bin/python3 >/dev/null 2>&1; then
    COMFY_ROOT=$(/usr/bin/python3 -c '
import json, pathlib, sys
p = pathlib.Path(sys.argv[1])
try:
    d = json.loads(p.read_text(encoding="utf-8"))
    if isinstance(d, dict) and d.get("basePath"):
        print(pathlib.Path(d["basePath"]).expanduser())
except Exception:
    pass
' "$CFG_PATH" || true)
  fi
fi

for candidate in "$COMFY_ROOT" "$HOME/Documents/ComfyUI" "$HOME/ComfyUI"; do
  if [[ -n "$candidate" ]] && { [[ -f "$candidate/main.py" ]] || [[ -d "$candidate/custom_nodes" ]]; }; then
    COMFY_ROOT="$candidate"
    break
  fi
  COMFY_ROOT=""
done

while [[ -z "$COMFY_ROOT" ]]; do
  echo "Could not auto-detect your ComfyUI folder."
  echo "Tip: Drag and drop your ComfyUI folder into Terminal and press Return."
  read -r -p "ComfyUI folder path: " input_path
  input_path="${input_path%\"}"
  input_path="${input_path#\"}"
  input_path="${input_path%\'}"
  input_path="${input_path#\'}"
  input_path="${input_path% }"
  input_path="${input_path/#\~/$HOME}"
  if [[ -f "$input_path/main.py" ]] || [[ -d "$input_path/custom_nodes" ]]; then
    COMFY_ROOT="$input_path"
  else
    echo "[ERROR] '$input_path' does not contain main.py or custom_nodes."
  fi
done

echo "Found ComfyUI folder: $COMFY_ROOT"

PY_EXE=""
for candidate in "$COMFY_ROOT/.venv/bin/python" "$COMFY_ROOT/../.venv/bin/python" "$COMFY_ROOT/.venv/bin/python3"; do
  if [[ -x "$candidate" ]]; then
    PY_EXE="$candidate"
    break
  fi
done

if [[ -z "$PY_EXE" ]]; then
  echo "[ERROR] Could not find Python at $COMFY_ROOT/.venv/bin/python."
  echo "Please launch ComfyUI Desktop once first so it finishes initializing Python."
  exit 1
fi

echo "Using Python: $PY_EXE"
echo "Installing dependencies (fal-client, certifi)..."

UV_EXE=""
if command -v uv >/dev/null 2>&1; then
  UV_EXE="$(command -v uv)"
elif [[ -x "/Applications/ComfyUI.app/Contents/Resources/uv/macos/uv" ]]; then
  UV_EXE="/Applications/ComfyUI.app/Contents/Resources/uv/macos/uv"
fi

if [[ -n "$UV_EXE" ]]; then
  "$UV_EXE" pip install --python "$PY_EXE" -r requirements.txt
else
  "$PY_EXE" -m pip install -r requirements.txt
fi

echo "Installing Scratchpad into $COMFY_ROOT/custom_nodes/scratchpad..."
"$PY_EXE" ./tools/install_studio.py --comfy-root "$COMFY_ROOT"

echo
echo "=================================================="
echo "  Scratchpad installed cleanly!"
echo "  1. Restart ComfyUI Desktop"
echo "  2. Click 'Scratchpad' -> 'Open Scratchpad'"
echo "  3. Connect your Fal key in Settings"
echo "=================================================="
