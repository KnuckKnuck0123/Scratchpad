"""Build the credential-free Scratchpad extension ZIP for Desktop testers."""

import argparse
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from install_studio import ENTRYPOINT, ROOT, STUDIO_FILES


def build(destination):
    files = {"START-HERE.md": "docs/SCRATCHPAD_BETA.md", "LICENSE": "LICENSE",
             "tools/install_studio.py": "tools/install_studio.py", "requirements.txt": "requirements.txt"}
    for name in (ENTRYPOINT, *STUDIO_FILES):
        files[name] = name
    with ZipFile(destination, "w", compression=ZIP_DEFLATED) as bundle:
        for entry, source in sorted(files.items()):
            bundle.write(ROOT / source, entry)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    build(parser.parse_args().destination)
