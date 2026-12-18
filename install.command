#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "=================================================="
echo "  Scratchpad for ComfyUI Desktop - macOS Setup"
echo "=================================================="
echo

HELPER_PY=""
for candidate in \
  "/Applications/Comfy Desktop.app/Contents/Resources/bootstrap-python/bin/python3" \
  "$HOME/Applications/Comfy Desktop.app/Contents/Resources/bootstrap-python/bin/python3" \
  "$HOME/Documents/ComfyUI/.venv/bin/python" \
  "$HOME/Documents/ComfyUI/.venv/bin/python3" \
  "/opt/homebrew/bin/python3" \
  "/usr/local/bin/python3"; do
  if [[ -x "$candidate" ]]; then
    HELPER_PY="$candidate"
    break
  fi
done

if [[ -z "$HELPER_PY" ]] && command -v python3 >/dev/null 2>&1; then
  found_py="$(command -v python3)"
  if [[ "$found_py" != "/usr/bin/python3" ]]; then
    HELPER_PY="$found_py"
  fi
fi

# Never invoke /usr/bin/python3 unless CLT/Xcode is installed (otherwise macOS pops up a CLT dialog).
if [[ -z "$HELPER_PY" ]] && [[ -x "/usr/bin/python3" ]] && xcode-select -p >/dev/null 2>&1; then
  HELPER_PY="/usr/bin/python3"
fi

COMFY_ROOT=""
if [[ -n "$HELPER_PY" ]]; then
  COMFY_ROOT=$("$HELPER_PY" -c 'import sys; sys.path.insert(0, "tools"); import install_studio; r = install_studio.detect_comfy_root(); print(r or "")' 2>/dev/null || true)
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
  input_path="${input_path#"${input_path%%[![:space:]]*}"}"
  input_path="${input_path%"${input_path##*[![:space:]]}"}"
  input_path="${input_path%\"}"
  input_path="${input_path#\"}"
  input_path="${input_path%\'}"
  input_path="${input_path#\'}"
  input_path="${input_path//\\ / }"
  input_path="${input_path/#\~/$HOME}"
  if [[ -f "$input_path/main.py" ]] || [[ -d "$input_path/custom_nodes" ]]; then
    COMFY_ROOT="$input_path"
  elif [[ -f "$input_path/ComfyUI/main.py" ]] || [[ -d "$input_path/ComfyUI/custom_nodes" ]]; then
    COMFY_ROOT="$input_path/ComfyUI"
  else
    echo "[ERROR] '$input_path' does not contain main.py or custom_nodes."
  fi
done

echo "Found ComfyUI folder: $COMFY_ROOT"

PY_EXE=""
for candidate in \
  "$COMFY_ROOT/.venv/bin/python" \
  "$COMFY_ROOT/.venv/bin/python3" \
  "$COMFY_ROOT/../.venv/bin/python" \
  "$COMFY_ROOT/../.venv/bin/python3"; do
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
for candidate in \
  "$(dirname "$COMFY_ROOT")/standalone-env/bin/uv" \
  "$(dirname "$COMFY_ROOT")/standalone-env/uv"; do
  if [[ -x "$candidate" ]]; then
    UV_EXE="$candidate"
    break
  fi
done
if [[ -z "$UV_EXE" ]] && command -v uv >/dev/null 2>&1; then
  UV_EXE="$(command -v uv)"
elif [[ -z "$UV_EXE" ]]; then
  for candidate in \
    "/Applications/Comfy Desktop.app/Contents/Resources/bootstrap-python/bin/uv" \
    "/Applications/Comfy Desktop.app/Contents/Resources/uv/macos/uv" \
    "/Applications/ComfyUI.app/Contents/Resources/bootstrap-python/bin/uv" \
    "/Applications/ComfyUI.app/Contents/Resources/uv/macos/uv" \
    "$HOME/Applications/Comfy Desktop.app/Contents/Resources/bootstrap-python/bin/uv" \
    "$HOME/Applications/ComfyUI.app/Contents/Resources/uv/macos/uv"; do
    if [[ -x "$candidate" ]]; then
      UV_EXE="$candidate"
      break
    fi
  done
fi

if [[ -n "$UV_EXE" ]]; then
  "$UV_EXE" pip install --python "$PY_EXE" -r requirements.txt
else
  "$PY_EXE" -m pip install -r requirements.txt
fi

echo "Installing Scratchpad into $COMFY_ROOT/custom_nodes/scratchpad..."
"$PY_EXE" ./tools/install_studio.py --comfy-root "$COMFY_ROOT" --verify

echo
echo "=================================================="
echo "  Scratchpad installed cleanly!"
echo "  1. Restart ComfyUI Desktop"
echo "  2. Click 'Scratchpad' -> 'Open Scratchpad'"
echo "  3. Connect your Fal key in Settings"
echo "=================================================="
