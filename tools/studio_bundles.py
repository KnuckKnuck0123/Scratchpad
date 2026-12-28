"""Versioned local project exchange. Bundles never contain raw run requests or credentials."""

import json
import math
from pathlib import Path
import re
import shutil
import tempfile
import uuid
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile

from PIL import Image


MAX_BUNDLE = 1024 ** 3
MAX_MANIFEST = 1024 ** 2
MAX_FILES = 2048
MANIFEST = "scratchpad.json"
WINDOWS_DEVICES = {"aux", "con", "nul", "prn", *(f"com{i}" for i in range(1, 10)), *(f"lpt{i}" for i in range(1, 10))}
MEDIA_EXTENSIONS = {"image": ".png", "video": ".mp4", "mesh": ".glb", "gsplat": ".ply", "text": ".txt"}
CORE_CARDS = ("source", "a", "b", "selected", "edit", "export")


def text(value, limit=12000):
    if not isinstance(value, str) or len(value) > limit:
        raise ValueError("Invalid text in the bundle.")
    return value


def identifier(value):
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", text(value, 100)):
        raise ValueError("Invalid stage or recipe identifier.")
    return value


def filename(value):
    if (not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}\.(png|mp4|glb|ply|txt)", text(value, 165))
            or value.split(".", 1)[0].lower() in WINDOWS_DEVICES):
        raise ValueError("Invalid media filename in the bundle.")
    return value


def integer(value, low=0, high=10**10):
    if type(value) is not int or not low <= value <= high:
        raise ValueError("Invalid number in the bundle.")
    return value


def number(value):
    if type(value) not in (int, float) or not math.isfinite(value) or abs(value) > 10**9:
        raise ValueError("Invalid canvas or media measurement.")
    return value


def position(value):
    return {"x": number(value["x"]), "y": number(value["y"])}


def shape(data, fields):
    return {field: parser(data[field]) for field, parser in fields.items() if field in data}


def _frame_time(value):
    parsed = round(number(value), 3)
    if not 0.0 <= parsed <= 3600.0:
        raise ValueError("Invalid frame timestamp.")
    return parsed


def _collage_layout(value):
    if not isinstance(value, dict):
        raise ValueError("Invalid collage layout.")
    bg = text(str(value.get("bg") or "dark"), 20)
    raw_layers = value.get("layers") or []
    if not isinstance(raw_layers, list):
        raise ValueError("Invalid collage layers.")
    layers = [
        {"x": number(layer["x"]), "y": number(layer["y"]),
         "w": number(layer["w"]), "z": integer(int(layer.get("z", idx)), 0, 100)}
        for idx, layer in enumerate(raw_layers[:8])
    ]
    return {"bg": bg, "layers": layers}


def recipe_data(item):
    item_id = identifier(item["id"])
    if not re.fullmatch(r"recipe-[0-9a-f-]{36}", item_id):
        raise ValueError("Invalid recipe card identifier.")
    return {"id": item_id, "type": identifier(item["type"]), "position": position(item["position"]),
            **shape(item, {"input": text, "inputs": lambda values: [text(v) for v in values],
                           "prompt": text, "prompt_source": text, "endpoint": text, "reference_file": text,
                           "reference_source": text, "title": lambda v: text(v, 200),
                           "hero": lambda v: bool(v), "note_color": lambda v: text(v, 40),
                           "frame_color": lambda v: text(v, 40), "wipe_pos": number, "frame_position": text,
                           "frame_time": _frame_time,
                           "crop_rect": lambda v: {k: number(v[k]) for k in ("x", "y", "w", "h")},
                           "collage_layout": _collage_layout,
                           "frame_size": lambda v: {"w": number(v["w"]), "h": number(v["h"])},
                           "horizontal_angle": number, "vertical_angle": number, "zoom": number,
                           "lighting_style": lambda v: text(v, 80), "light_direction": lambda v: text(v, 40),
                           "expand_mode": lambda v: text(v, 40),
                           "provider": text, "model": text, "system_role": text, "aspect_ratio": text})}


def portable_canvas(canvas):
    if canvas["version"] != 1:
        raise ValueError("This canvas version needs a newer Scratchpad.")
    view = canvas["view"]
    zoom = number(view["zoom"])
    if not 0.01 <= zoom <= 10:
        raise ValueError("Invalid canvas zoom.")
    recipes = [recipe_data(item) for item in canvas.get("recipes", [])]
    if len({recipe["id"] for recipe in recipes}) != len(recipes):
        raise ValueError("Duplicate recipe cards in bundle.")
    return {"version": 1, "view": {**position(view), "zoom": zoom},
            "options": {slot: shape(settings, {"prompt": text, "model": text})
                        for slot, settings in canvas["options"].items() if slot in ("a", "b")},
            "positions": {card: position(value) for card, value in canvas.get("positions", {}).items()
                          if card in CORE_CARDS},
            "recipes": recipes,
            "models": shape(canvas.get("models", {}), dict.fromkeys(("background", "segment", "upscale"), text)),
            **shape(canvas, {**dict.fromkeys(("edit_prompt", "edit_model", "export_stage", "mode", "template_id"), text),
                             "hide_source": lambda v: bool(v), "show_source": lambda v: bool(v)})}


def stage_data(stage):
    kind = stage.get("media_type", "image")
    file = filename(stage["file"])
    if MEDIA_EXTENSIONS.get(kind) != Path(file).suffix:
        raise ValueError("A stage file does not match its media type.")
    observed = {"width": integer, "height": integer, "duration_seconds": number, "fps": number,
                "codec": text, "container": text, "format": text, "splat_count": integer,
                "probe": text, "has_audio": lambda value: value is True}
    requested = {**dict.fromkeys(("duration", "resolution", "output_format", "codec", "aspect_ratio"), lambda v: v if type(v) in (int, str) else None),
                 **dict.fromkeys(("texture_size", "decimation_target", "target_polycount"), integer),
                 **dict.fromkeys(("generate_audio", "should_remesh", "should_texture"), lambda v: v is True)}
    result = {"id": identifier(stage["id"]), "operation": identifier(stage["operation"]),
              "file": file, "media_type": kind,
              **shape(stage, {"width": integer, "height": integer, "bytes": integer, "sha256": text,
                              "text": lambda value: text(value, 50000),
                              "base_stage": lambda value: identifier(value) if value else None,
                              "recipe_id": lambda value: identifier(value) if value else None,
                              "preview_file": filename, "reference_file": filename, "batch_id": identifier, "variation": integer,
                              "outside_changed_pixels": integer, "endpoint": lambda value: text(value) if value else None,
                              "map_type": text, "frame_time": _frame_time,
                              "observed": lambda value: shape(value, observed),
                              "requested": lambda value: shape(value, requested), "estimate_usd": number})}
    return result


def portable_project(project):
    width = integer(project["width"], 1, 40000)
    height = integer(project["height"], 1, 40000)
    if width * height > 40_000_000:
        raise ValueError("The project image exceeds the supported size.")
    stages = [stage_data(stage) for stage in project["stages"]]
    stage_ids = {stage["id"] for stage in stages}
    if len(stage_ids) != len(stages) or (project.get("active_base") and project["active_base"] not in stage_ids):
        raise ValueError("The project contains an invalid stage selection.")
    return {"name": text(project["name"], 100), "width": width, "height": height,
            "mask": filename(project["mask"]), "mask_revision": integer(project["mask_revision"]),
            "active_base": project.get("active_base"), "job": None, "jobs": {}, "stages": stages,
            "base_masks": {identifier(key): filename(value) for key, value in project["base_masks"].items()},
            "references": [{"file": filename(ref["file"]), "name": text(ref["name"], 512)}
                           for ref in project.get("references", [])],
            "canvas": portable_canvas(project["canvas"])}


def assets(project):
    files = {"source.png", "mask.png", project["mask"], *project["base_masks"].values()}
    files.update(ref["file"] for ref in project["references"])
    for stage in project["stages"]:
        files.add(stage["file"])
        if stage.get("preview_file"):
            files.add(stage["preview_file"])
        if stage.get("reference_file"):
            files.add(stage["reference_file"])
    if len(files) >= MAX_FILES or len({name.casefold() for name in files}) != len(files):
        raise ValueError("Too many assets or conflicting asset names.")
    return files


def check_media(path, expected_size=None):
    if path.suffix == ".png":
        with Image.open(path) as image:
            if image.format != "PNG" or image.width * image.height > 40_000_000:
                raise ValueError("A bundle image is not a supported PNG.")
            if expected_size and image.size != expected_size:
                raise ValueError("The source or mask does not match the project size.")
            image.verify()
    elif path.suffix == ".txt":
        if path.stat().st_size > MAX_MANIFEST:
            raise ValueError("A text stage exceeds the supported size.")
        try:
            path.read_text(encoding="utf-8")
        except UnicodeDecodeError as error:
            raise ValueError("A text stage is not valid UTF-8.") from error
    elif path.suffix == ".ply":
        with path.open("rb") as item:
            head = item.read(4096)
        if not head.startswith((b"ply\n", b"ply\r\n")) or b"end_header" not in head:
            raise ValueError("A Gaussian splat file has an invalid PLY header.")
    else:
        with path.open("rb") as item:
            head = item.read(12)
        if (path.suffix == ".mp4" and head[4:8] != b"ftyp") or (
                path.suffix == ".glb" and (head[:8] != b"glTF\x02\x00\x00\x00"
                                           or int.from_bytes(head[8:12], "little") != path.stat().st_size)):
            raise ValueError("A video or mesh has an invalid media header.")


def export_bundle(directory, project, archive):
    clean = portable_project(project)
    for stage in clean["stages"]:
        run_id = stage.get("batch_id", stage["id"])
        path = directory / (run_id + ".json")
        if path.is_file() and not path.is_symlink():
            snapshot = json.loads(path.read_text(encoding="utf-8"))
            amount = (snapshot.get("request", {}).get("cost_estimate") or {}).get("usd")
            if amount is not None:
                stage["estimate_usd"] = number(amount)
    files = sorted(assets(clean))
    manifest = json.dumps({"format": "scratchpad-project", "version": 1, "project": clean},
                          ensure_ascii=False, allow_nan=False).encode("utf-8")
    if len(manifest) > MAX_MANIFEST:
        raise ValueError("The project manifest exceeds the bundle size limit.")
    total = len(manifest)
    with ZipFile(archive, "w", compression=ZIP_STORED) as bundle:
        for name in files:
            path = directory / name
            if path.is_symlink() or not path.is_file():
                raise ValueError(f"Project asset is missing: {name}")
            total += path.stat().st_size
            if total > MAX_BUNDLE - 1024**2:
                raise ValueError("The project is larger than the 1 GB bundle limit.")
            bundle.write(path, "assets/" + name)
        bundle.writestr(MANIFEST, manifest)


def import_bundle(projects, archive):
    project_id = str(uuid.uuid4())
    try:
        with ZipFile(archive) as bundle:
            entries = bundle.infolist()
            names = {entry.filename for entry in entries}
            if len(entries) > MAX_FILES or len(names) != len(entries):
                raise ValueError("The bundle contains too many entries or duplicate names.")
            if sum(entry.file_size for entry in entries) > MAX_BUNDLE:
                raise ValueError("The project is larger than the 1 GB bundle limit.")
            if bundle.getinfo(MANIFEST).file_size > MAX_MANIFEST:
                raise ValueError("The project manifest exceeds the bundle size limit.")
            manifest = json.loads(bundle.read(MANIFEST))
            if manifest["format"] != "scratchpad-project" or manifest["version"] != 1:
                raise ValueError("Choose a Scratchpad v1 project bundle.")
            project = portable_project(manifest["project"])
            project["id"] = project_id
            files = assets(project)
            if names != {MANIFEST, *("assets/" + name for name in files)}:
                raise ValueError("The bundle contains missing or unexpected files.")
            mask_files = {"source.png", "mask.png", project["mask"], *project["base_masks"].values()}
            with tempfile.TemporaryDirectory(dir=projects, prefix=".scratchpad-import-") as staging:
                local = Path(staging) / project_id
                local.mkdir()
                for name in files:
                    path = local / name
                    with bundle.open("assets/" + name) as source, path.open("wb") as destination:
                        shutil.copyfileobj(source, destination, 1024 * 1024)
                    if name in mask_files and path.suffix != ".png":
                        raise ValueError("A project source or mask is not a PNG.")
                    check_media(path, (project["width"], project["height"]) if name in mask_files else None)
                (local / "project.json").write_text(json.dumps(project, indent=2, allow_nan=False), encoding="utf-8")
                local.rename(projects / project_id)
    except (BadZipFile, KeyError, TypeError, AttributeError, OSError, RuntimeError, Image.DecompressionBombError) as error:
        raise ValueError("The Scratchpad bundle is invalid, incomplete, or could not be read.") from error
    return project


def export_pbr_pack(directory, project, recipe_id, archive, batch_id=None):
    """Export aligned PBR map PNGs for one recipe batch with clean 3D-engine filenames."""
    recipe_id = identifier(recipe_id)
    stages = [
        stage for stage in project.get("stages", [])
        if stage.get("recipe_id") == recipe_id
        and (stage.get("media_type") or "image") == "image"
        and stage.get("file")
    ]
    if not stages:
        raise ValueError("No PBR maps are saved for this card yet.")
    target_batch = identifier(batch_id) if batch_id else stages[-1].get("batch_id")
    if target_batch:
        selected = [stage for stage in stages if stage.get("batch_id") == target_batch]
        if selected:
            stages = selected

    slug = re.sub(r"[^a-z0-9_-]+", "_", (project.get("name") or "material").lower()).strip("_")[:48] or "material"
    kinds = [
        re.sub(r"[^a-z0-9_-]+", "_", str(stage.get("map_type") or f"map_{idx + 1}").lower()).strip("_") or f"map_{idx + 1}"
        for idx, stage in enumerate(stages)
    ]
    totals = {}
    for kind in kinds:
        totals[kind] = totals.get(kind, 0) + 1

    seen = {}
    with ZipFile(archive, "w", compression=ZIP_DEFLATED) as bundle:
        for stage, kind in zip(stages, kinds):
            name = filename(stage["file"])
            path = directory / name
            if path.is_symlink() or not path.is_file():
                raise ValueError(f"PBR map asset is missing: {name}")
            seen[kind] = seen.get(kind, 0) + 1
            suffix = f"_{seen[kind]}" if totals[kind] > 1 else ""
            bundle.write(path, f"{slug}_{kind}{suffix}.png")
    return f"{slug}-pbr-pack.zip", len(stages)
