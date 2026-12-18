"""Build the credential-free Scratchpad extension ZIP for Desktop testers."""

import argparse
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from install_studio import ENTRYPOINT, ROOT, STUDIO_FILES


def build(destination):
    files = {
        "START-HERE.md": "docs/SCRATCHPAD_BETA.md",
        "LICENSE": "LICENSE",
        "pyproject.toml": "pyproject.toml",
        "install.bat": "install.bat",
        "install.command": "install.command",
        "tools/install_studio.py": "tools/install_studio.py",
        "tools/install_windows.ps1": "tools/install_windows.ps1",
        "requirements.txt": "requirements.txt",
    }
    for name in (ENTRYPOINT, *STUDIO_FILES):
        files[name] = name
    with ZipFile(destination, "w", compression=ZIP_DEFLATED) as bundle:
        for entry, source in sorted(files.items()):
            path = ROOT / source
            if entry == "install.command":
                info = ZipInfo(entry)
                info.create_system = 3  # Unix
                info.external_attr = 0o100755 << 16
                bundle.writestr(info, path.read_bytes(), compress_type=ZIP_DEFLATED)
            else:
                bundle.write(path, entry)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    build(parser.parse_args().destination)
