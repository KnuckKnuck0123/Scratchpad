"""Local image-edit workspace backed by the installed ComfyUI HTTP API."""

from __future__ import annotations

import base64
import copy
from datetime import datetime, timezone
import io
import json
from pathlib import Path
import re
import shutil
import threading
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import uuid

from PIL import Image, ImageDraw, ImageOps
import numpy as np

from update_fal_catalog import collect_models, fetch_page, build_catalog, write_catalog
import studio_comfy_graph
import studio_cost
import studio_media
import studio_models
from time import monotonic

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web" / "edit_workspace"
LOCK = threading.RLock()
CATALOG_LOCK = threading.Lock()
TEXT_IMAGE_COUNTS = {"text_image": 1, "text_image_four": 4}
TEXT_IMAGE_SIZE = (1024, 768)
ASPECT_SIZES = {
    "1:1": (1024, 1024),
    "4:3": (1024, 768),
    "3:4": (768, 1024),
    "16:9": (1344, 768),
    "9:16": (768, 1344),
    "21:9": (1536, 640),
}
BRIA_RELIGHT_TYPES = {
    "golden_hour": "golden hour warm sunset lighting",
    "blue_hour": "cool blue hour twilight lighting",
    "soft": "soft overcast daylight lighting",
    "studio": "clean diffused studio softbox lighting",
    "dramatic": "dramatic rim lighting with deep shadows",
    "neon": "vibrant neon night lighting",
    "natural": "natural daylight lighting",
}
RENDER_OPERATIONS = ("render_a", "render_b", "render", "sketch_render")
LIVE_BOARD_ID = "00000000-0000-4000-8000-000000000001"


def write_json(path, value):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, indent=2), encoding="utf-8")
    temporary.replace(path)


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


class Workspace:
    def __init__(self, comfy_root, comfy_url, input_dir=None, output_dir=None, credentials=None, providers=None):
        self.root = comfy_root.resolve()
        self.input = Path(input_dir or self.root / "input").resolve()
        self.output = Path(output_dir or self.root / "output").resolve()
        self.url = comfy_url.rstrip("/")
        self.providers = providers
        self.credentials = credentials or (providers.fal if providers else None)
        self.scoped_prompts_ready = False
        self.projects = self.input / "edit_workspace"
        self.projects.mkdir(parents=True, exist_ok=True)
        legacy = self.root / "input/edit_workspace"
        if legacy != self.projects and legacy.is_dir():
            for project in legacy.glob("*/project.json"):
                destination = self.projects / project.parent.name
                if not destination.exists():
                    shutil.copytree(project.parent, destination)
        self.catalog_status = {"refreshing": False, "error": None}

    def api(self, route, payload=None):
        data = None if payload is None else json.dumps(payload).encode()
        request = Request(self.url + route, data=data, headers={"Content-Type": "application/json"})
        try:
            with urlopen(request, timeout=15) as response:
                return json.load(response)
        except HTTPError as error:
            raise ValueError(error.read().decode(errors="replace")[:2500]) from error

    def path(self, project_id):
        if str(uuid.UUID(project_id)) != project_id:
            raise ValueError("Invalid project identifier.")
        return self.projects / project_id

    def _sync_jobs(self, project):
        jobs = project.get("jobs")
        if not isinstance(jobs, dict):
            jobs = {}
            project["jobs"] = jobs
        legacy = project.get("job")
        if isinstance(legacy, dict) and legacy.get("id") and legacy["id"] not in jobs:
            jobs[legacy["id"]] = legacy
        if not jobs:
            project["job"] = None
        else:
            save_failed = next((j for j in jobs.values() if isinstance(j, dict) and j.get("state") == "save_failed"), None)
            project["job"] = save_failed if save_failed is not None else list(jobs.values())[-1]
        return jobs

    def _has_active_jobs(self, project):
        return bool(self._sync_jobs(project))

    def _job_conflict(self, project, data):
        jobs = self._sync_jobs(project)
        if not jobs:
            return False
        recipe_id = data.get("recipe_id")
        operation = data.get("operation")
        for job in jobs.values():
            if not isinstance(job, dict):
                continue
            if recipe_id is not None:
                if job.get("recipe_id") == recipe_id:
                    return True
            else:
                if job.get("recipe_id") is None and job.get("operation") == operation:
                    return True
        return False

    def read(self, project_id, *, include_trashed=False):
        project = json.loads((self.path(project_id) / "project.json").read_text(encoding="utf-8"))
        if project.get("trashed_at") and not include_trashed:
            raise ValueError("Restore this project from Trash before opening or editing it.")
        project.setdefault("active_base", None)
        project.setdefault("base_masks", {"source": project["mask"]})
        project.setdefault("canvas", {"version": 1, "options": {}, "view": {"x": 40, "y": 40, "zoom": 0.8}})
        self._sync_jobs(project)
        return project

    def save(self, project):
        if isinstance(project.get("jobs"), dict) and project.get("job") is None and len(project["jobs"]) == 1:
            project["jobs"].clear()
        self._sync_jobs(project)
        write_json(self.path(project["id"]) / "project.json", project)

    def _project_mtime_iso(self, project_id):
        mtime = (self.path(project_id) / "project.json").stat().st_mtime
        return datetime.fromtimestamp(mtime, timezone.utc).isoformat()

    def _preview_file(self, project):
        stages = project.get("stages") or []
        for stage in reversed(stages):
            if (stage.get("media_type") or "image") == "image" and stage.get("operation") != "segment":
                file_name = stage.get("file")
                if file_name and not file_name.endswith((".mp4", ".glb")):
                    return file_name
                if stage.get("preview_file"):
                    return stage["preview_file"]
                if file_name:
                    return file_name
        if stages and stages[-1].get("preview_file"):
            return stages[-1]["preview_file"]
        return "source.png"

    def list_projects(self, *, trashed=False, include_live_board=False):
        projects = (self.read(path.parent.name, include_trashed=True)
                    for path in self.projects.glob("*/project.json"))
        items = [
            project for project in projects
            if bool(project.get("trashed_at")) == trashed
            and (include_live_board or not project.get("live_board"))
        ]
        if trashed:
            items.sort(key=lambda project: project["trashed_at"], reverse=True)
        else:
            items.sort(
                key=lambda project: project.get("updated_at") or self._project_mtime_iso(project["id"]),
                reverse=True,
            )
        return items

    def list_project_summaries(self, *, trashed=False):
        summaries = []
        for project in self.list_projects(trashed=trashed):
            mtime_iso = self._project_mtime_iso(project["id"])
            summaries.append({
                **project,
                "draft": bool(project.get("draft", False)),
                "updated_at": project.get("updated_at") or mtime_iso,
                "preview_file": self._preview_file(project),
                "stage_count": len(project.get("stages", [])),
                "card_count": len((project.get("canvas") or {}).get("recipes", [])),
            })
        if trashed:
            summaries.sort(key=lambda item: item["trashed_at"], reverse=True)
        else:
            summaries.sort(key=lambda item: item["updated_at"], reverse=True)
        return summaries

    def custom_templates_path(self):
        return self.projects / ".custom_templates.json"

    def _read_custom_templates(self):
        path = self.custom_templates_path()
        if not path.is_file():
            return []
        try:
            items = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []
        if not isinstance(items, list):
            return []
        return [{**item, "custom": True} for item in items if isinstance(item, dict)]

    def list_templates(self, builtin_path):
        doc = json.loads(Path(builtin_path).read_text(encoding="utf-8"))
        custom = self._read_custom_templates()
        return {"version": doc.get("version", 1), "templates": [*doc.get("templates", []), *custom]}

    def save_template(self, data):
        with LOCK:
            title = str(data.get("title") or "").strip()[:80]
            if not title:
                raise ValueError("Enter a template name.")
            cards = data.get("cards")
            if not isinstance(cards, list) or not (1 <= len(cards) <= 12):
                raise ValueError("Templates must include between 1 and 12 cards.")
            template = {
                "id": "custom-" + str(uuid.uuid4())[:8],
                "title": title,
                "group": str(data.get("group") or "Custom").strip()[:40] or "Custom",
                "start_mode": "text" if data.get("start_mode") == "text" else "sketch",
                "mode": "freeform",
                "description": str(data.get("description") or "Custom Scratchpad workflow.").strip()[:200] or "Custom Scratchpad workflow.",
                "custom": True,
                "cards": copy.deepcopy(cards),
            }
            custom = self._read_custom_templates()
            custom.append(template)
            write_json(self.custom_templates_path(), custom)
            return template

    def delete_template(self, template_id):
        with LOCK:
            custom = self._read_custom_templates()
            remaining = [item for item in custom if item.get("id") != template_id]
            if len(remaining) == len(custom):
                raise ValueError("Custom template not found.")
            write_json(self.custom_templates_path(), remaining)
            return {"deleted": template_id}

    def get_or_create_live_board(self):
        with LOCK:
            directory = self.path(LIVE_BOARD_ID)
            project_file = directory / "project.json"
            if project_file.is_file():
                project = self.read(LIVE_BOARD_ID, include_trashed=True)
                changed = False
                if project.get("trashed_at"):
                    project.pop("trashed_at", None)
                    changed = True
                if not project.get("live_board"):
                    project["live_board"] = True
                    changed = True
                if changed:
                    project["updated_at"] = _now_iso()
                    self.save(project)
                return self.poll(project)
            directory.mkdir(parents=True, exist_ok=True)
            image = Image.new("RGB", TEXT_IMAGE_SIZE, "white")
            image.save(directory / "source.png")
            Image.new("L", image.size).save(directory / "mask.png")
            now = _now_iso()
            project = {
                "id": LIVE_BOARD_ID,
                "name": "Scratchboard",
                "live_board": True,
                "draft": True,
                "width": image.width,
                "height": image.height,
                "mask": "mask.png",
                "mask_revision": 0,
                "stages": [],
                "references": [],
                "job": None,
                "jobs": {},
                "active_base": None,
                "base_masks": {"source": "mask.png"},
                "canvas": {
                    "version": 1,
                    "mode": "freeform",
                    "hide_source": True,
                    "options": {},
                    "view": {"x": 40, "y": 40, "zoom": 0.8},
                    "recipes": [],
                },
                "created_at": now,
                "updated_at": now,
            }
            self.save(project)
            return project

    def reset_live_board(self, data=None):
        with LOCK:
            project = self.get_or_create_live_board()
            if self._has_active_jobs(project):
                raise ValueError("Wait for the active stage before clearing the board.")
            directory = self.path(LIVE_BOARD_ID)
            for item in directory.iterdir():
                if item.name in ("project.json", "source.png", "mask.png"):
                    continue
                if item.is_dir() and not item.is_symlink():
                    shutil.rmtree(item)
                else:
                    item.unlink(missing_ok=True)
            has_image = bool(data and data.get("image"))
            image = self.image(data["image"]).convert("RGB") if has_image else Image.new("RGB", TEXT_IMAGE_SIZE, "white")
            image.save(directory / "source.png")
            Image.new("L", image.size).save(directory / "mask.png")
            now = _now_iso()
            project.update({
                "name": "Scratchboard",
                "live_board": True,
                "draft": True,
                "width": image.width,
                "height": image.height,
                "mask": "mask.png",
                "mask_revision": 0,
                "stages": [],
                "references": [],
                "job": None,
                "jobs": {},
                "job_errors": {},
                "active_base": None,
                "base_masks": {"source": "mask.png"},
                "canvas": {
                    "version": 1,
                    "mode": "freeform",
                    "hide_source": not has_image,
                    "options": {},
                    "view": {"x": 40, "y": 40, "zoom": 0.8},
                    "recipes": [],
                },
                "updated_at": now,
            })
            project.pop("error", None)
            self.save(project)
            return project

    def snapshot_board(self, project, name=None):
        with LOCK:
            if project.get("live_board"):
                cleaned = str(name or "").strip()[:100]
                if not cleaned:
                    cleaned = "Board " + datetime.now().strftime("%b %d %H:%M")
                cloned = self.duplicate(project)
                cloned["name"] = cleaned
                cloned.pop("live_board", None)
                cloned.pop("draft", None)
                cloned["updated_at"] = _now_iso()
                self.save(cloned)
                return cloned
            return self.promote(project, name)

    def add_media_image(self, project, data):
        with LOCK:
            encoded_img = data.get("image")
            if not encoded_img:
                raise ValueError("Provide an image to add to the board.")
            img = self.image(encoded_img)
            img = img.convert("RGBA") if "A" in img.getbands() else img.convert("RGB")
            stage_id = "img-" + str(uuid.uuid4())
            name = "media-" + str(uuid.uuid4()) + ".png"
            img.save(self.path(project["id"]) / name)
            stage = {
                "id": stage_id,
                "operation": "image_node",
                "media_type": "image",
                "file": name,
                "recipe_id": data.get("recipe_id"),
                "width": img.width,
                "height": img.height,
                "name": str(data.get("name") or "Image")[:100],
            }
            project.setdefault("stages", []).append(stage)
            project["updated_at"] = _now_iso()
            self.save(project)
            return {"project": project, "stage": stage}

    def set_trashed(self, project_id, trashed):
        with LOCK:
            project = self.read(project_id, include_trashed=True)
            if trashed and self._has_active_jobs(project):
                raise ValueError("Wait for the active stage before moving this project to Trash.")
            if trashed:
                project.setdefault("trashed_at", datetime.now(timezone.utc).isoformat())
            else:
                project.pop("trashed_at", None)
            self.save(project)
            return project

    def rename(self, project, name):
        cleaned = str(name or "").strip()[:100]
        if not cleaned:
            raise ValueError("Enter a project name.")
        project["name"] = cleaned
        project["updated_at"] = _now_iso()
        self.save(project)
        return project

    def promote(self, project, name=None):
        project.pop("draft", None)
        if name is not None:
            cleaned = str(name).strip()[:100]
            if cleaned:
                project["name"] = cleaned
        project["updated_at"] = _now_iso()
        self.save(project)
        return project

    def duplicate(self, project):
        with LOCK:
            source_dir = self.path(project["id"])
            new_id = str(uuid.uuid4())
            dest = self.path(new_id)
            shutil.copytree(source_dir, dest, ignore=shutil.ignore_patterns("*.tmp"))
            now = _now_iso()
            cloned = copy.deepcopy(project)
            cloned["id"] = new_id
            cloned["name"] = project["name"][:88] + " (copy)"
            cloned["job"] = None
            cloned["jobs"] = {}
            cloned["created_at"] = now
            cloned["updated_at"] = now
            cloned.pop("job_errors", None)
            cloned.pop("live_board", None)
            cloned.pop("trashed_at", None)
            cloned.pop("draft", None)
            self.save(cloned)
            return cloned

    def purge(self, project_id):
        with LOCK:
            directory = self.path(project_id)
            project = self.read(project_id, include_trashed=True)
            if self._has_active_jobs(project):
                raise ValueError("Wait for the active stage before deleting this project.")
            shutil.rmtree(directory)
            return {"deleted": project_id}

    def clear_drafts(self, keep_id=None):
        with LOCK:
            removed = 0
            for project in self.list_projects(trashed=False):
                if project.get("draft") is True and project["id"] != keep_id and not self._has_active_jobs(project):
                    shutil.rmtree(self.path(project["id"]))
                    removed += 1
            return {"removed": removed}

    def empty_trash(self):
        with LOCK:
            removed = 0
            for project in self.list_projects(trashed=True):
                if not self._has_active_jobs(project):
                    shutil.rmtree(self.path(project["id"]))
                    removed += 1
            return {"removed": removed}

    def image(self, encoded):
        content = base64.b64decode(encoded.split(",", 1)[-1], validate=True)
        image = Image.open(io.BytesIO(content))
        if image.width * image.height > 40_000_000:
            raise ValueError("Use an image under 40 megapixels.")
        image.load()
        return image

    def create(self, data):
        project_id = str(uuid.uuid4())
        directory = self.path(project_id)
        image = (Image.new("RGB", TEXT_IMAGE_SIZE, "white") if data.get("start") == "text"
                 else self.image(data["image"]).convert("RGB"))
        directory.mkdir()
        image.save(directory / "source.png")
        Image.new("L", image.size).save(directory / "mask.png")
        now = _now_iso()
        project = {"id": project_id, "name": data.get("name", "Untitled image")[:100],
                   "width": image.width, "height": image.height, "mask": "mask.png",
                   "mask_revision": 0, "stages": [], "job": None, "jobs": {}, "active_base": None,
                   "base_masks": {"source": "mask.png"},
                   "canvas": {"version": 1, "options": {}, "view": {"x": 40, "y": 40, "zoom": 0.8}},
                   "created_at": now, "updated_at": now}
        if data.get("draft"):
            project["draft"] = True
        self.save(project)
        return project

    def _catalog(self):
        return json.loads((ROOT / "catalog/fal_endpoint_catalog.json").read_text(encoding="utf-8"))

    def pavilion_sketch(self):
        img = Image.new("RGB", TEXT_IMAGE_SIZE, "#faf8f4")
        draw = ImageDraw.Draw(img)
        ink = "#1c1c1c"
        light = "#8a8a8a"
        # Horizon & site lines
        draw.line([(40, 560), (984, 560)], fill=light, width=2)
        draw.line([(40, 595), (984, 575)], fill=light, width=1)
        # Water / reflecting pool plane
        draw.polygon([(120, 560), (880, 560), (960, 700), (60, 700)], outline=light, width=2)
        for y in (600, 635, 670):
            draw.line([(160, y), (840, y)], fill="#cfcac0", width=1)
        # Concrete core wall
        draw.rectangle([280, 310, 470, 560], outline=ink, width=3)
        draw.line([(335, 310), (335, 560)], fill=light, width=1)
        draw.line([(415, 310), (415, 560)], fill=light, width=1)
        # Cantilevered upper pavilion roof & floor slab
        draw.polygon([(150, 275), (860, 235), (880, 268), (150, 305)], outline=ink, width=4)
        draw.polygon([(170, 445), (830, 435), (830, 465), (170, 475)], outline=ink, width=3)
        # Mullions & glazing
        for x in (230, 310, 520, 620, 720, 810):
            top_y = int(288 - (x - 150) * 0.035)
            bot_y = int(455 - (x - 170) * 0.015)
            draw.line([(x, top_y), (x, bot_y)], fill=ink, width=2)
        # Plinth steps down to water
        draw.polygon([(220, 520), (760, 515), (790, 560), (190, 560)], outline=ink, width=2)
        draw.line([(205, 540), (775, 537)], fill=light, width=2)
        # Minimalist tree massing on left & right
        draw.ellipse([75, 290, 195, 420], outline=light, width=2)
        draw.line([(135, 420), (135, 560)], fill=ink, width=2)
        draw.ellipse([845, 350, 945, 455], outline=light, width=2)
        draw.line([(895, 455), (895, 560)], fill=ink, width=2)
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        return self.create({
            "name": "Cantilever Pavilion Sketch",
            "image": base64.b64encode(buf.getvalue()).decode("ascii"),
            "draft": True,
        })

    def sample(self):
        path = self.output / "recipes/reference_guided_demo_00001_.png"
        if not path.exists():
            path = self.root / "output/recipes/reference_guided_demo_00001_.png"
        project = self.create({"name": "Building edit study",
                               "image": base64.b64encode(path.read_bytes()).decode(),
                               "draft": True})
        mask = self.root / "output/recipes/region_edit/facade_mask_00004_.png"
        if mask.exists():
            project = self.save_mask(project, {"mask": base64.b64encode(mask.read_bytes()).decode()})
        return project

    def save_mask(self, project, data):
        mask = self.image(data["mask"]).convert("L")
        if mask.size != (project["width"], project["height"]):
            raise ValueError("The mask must match the source dimensions.")
        revision = project["mask_revision"] + 1
        name = f"mask-{revision:04}.png"
        mask.save(self.path(project["id"]) / name)
        project.update(mask=name, mask_revision=revision)
        project.setdefault("base_masks", {})[project.get("active_base") or "source"] = name
        project["updated_at"] = _now_iso()
        self.save(project)
        return project

    def base_file(self, project):
        selected = project.get("active_base")
        if selected is None:
            return "source.png"
        return next(stage["file"] for stage in project["stages"] if stage["id"] == selected)

    def select(self, project, stage_id):
        if self._has_active_jobs(project):
            raise ValueError("Wait for the current stage before changing its input.")
        if stage_id is not None:
            stage = next((s for s in project["stages"] if s["id"] == stage_id), None)
            if not stage or stage["operation"] == "segment" or stage.get("media_type", "image") != "image":
                raise ValueError("Select a completed render or edit.")
            if (stage.get("width", project["width"]), stage.get("height", project["height"])) != (project["width"], project["height"]):
                raise ValueError("Select an original-size result for editing; upscale after the edits.")
        project.setdefault("base_masks", {})[project.get("active_base") or "source"] = project["mask"]
        project["active_base"] = stage_id
        key = stage_id or "source"
        if key not in project["base_masks"]:
            project["mask_revision"] += 1
            name = f"mask-{project['mask_revision']:04}.png"
            Image.new("L", (project["width"], project["height"])).save(self.path(project["id"]) / name)
            project["base_masks"][key] = name
        project["mask"] = project["base_masks"][key]
        project["updated_at"] = _now_iso()
        self.save(project)
        return project

    def save_canvas(self, project, data):
        canvas = data["canvas"]
        if not isinstance(canvas, dict) or canvas.get("version") != 1:
            raise ValueError("Unsupported canvas version.")
        if len(json.dumps(canvas)) > 250000:
            raise ValueError("Canvas settings exceed the supported size.")
        project["canvas"] = canvas
        project["updated_at"] = _now_iso()
        self.save(project)
        return project

    def reference(self, project, data):
        name = "reference-" + str(uuid.uuid4()) + ".png"
        self.image(data["image"]).convert("RGB").save(self.path(project["id"]) / name)
        project.setdefault("references", []).append({"file": name, "name": data.get("name", "Style reference")[:100]})
        self.save(project)
        return project

    def upload_world_stage(self, project, stage_ref):
        if not self.credentials:
            raise ValueError("Connect your Fal API key in Scratchpad Settings first.")
        ref = stage_ref or "source"
        if ref == "selected":
            ref = project.get("active_base") or "source"
        if isinstance(ref, str) and ref.startswith("recipe:"):
            raise ValueError("Run the connected upstream image card first.")
        if ref == "source":
            fname = "source.png"
        else:
            stage = next((s for s in project.get("stages", []) if s["id"] == ref), None)
            if not stage or stage.get("operation") == "segment" or stage.get("media_type", "image") != "image":
                raise ValueError("Choose a completed image as the World starting frame.")
            fname = stage["file"]
        directory = self.path(project["id"]).resolve()
        path = (directory / fname).resolve()
        path.relative_to(directory)
        if not path.is_file():
            raise ValueError("Starting image could not be found on disk.")
        image_url = self.credentials.upload_image_bytes(path.read_bytes(), file_name=path.name)
        return {"image_url": image_url, "file": fname}

    def run_context(self, project, data):
        context = copy.deepcopy(project)
        op = data["operation"]
        if op in ("local_video_join", "local_collage"):
            return context
        if "input_stage" not in data or op in (*TEXT_IMAGE_COUNTS, "pbr_text", "text_video", "multi_ref", "ref_video"):
            return context
        if data.get("input_stage") in ("none", None, "") and op in studio_models.DIRECT_OPERATIONS:
            return context
        selected = data["input_stage"]
        if selected == "selected":
            selected = project.get("active_base") or "source"
        if isinstance(selected, str) and selected.startswith("recipe:"):
            raise ValueError("Run the connected upstream card first before running this card.")
        stage = next((s for s in project["stages"] if s["id"] == selected), None)
        if op in ("video_edit", "video_audio", "local_last_frame"):
            if not stage or stage.get("media_type") != "video":
                raise ValueError("Choose a completed video clip for this node.")
            context["active_video"] = stage["id"]
            return context
        if selected != "source" and (not stage or stage["operation"] == "segment" or stage.get("media_type", "image") != "image"):
            raise ValueError("Choose a completed image for this recipe.")
        if stage and (stage["width"], stage["height"]) != (project["width"], project["height"]) and op in ("edit", "remove", "cutout"):
            raise ValueError("Use an original-size image before editing or selecting. Upscale after editing.")
        context["active_base"] = None if selected == "source" else selected
        context["mask"] = project.get("base_masks", {}).get(context["active_base"] or "source", "mask.png")
        return context

    def _resolve_video_stage(self, project, stage_id):
        if isinstance(stage_id, str) and stage_id.startswith("recipe:"):
            raise ValueError("Run the connected upstream video card first.")
        stage = next((s for s in project.get("stages", []) if s["id"] == stage_id and s.get("media_type") == "video"), None)
        if not stage:
            raise ValueError("Choose a completed video clip for this node.")
        return stage

    def prepare(self, project, data):
        """Build and inspect a curated request without uploads or submission."""
        operation = data["operation"]
        if operation not in studio_media.MEDIA_RECIPES and operation != "sketch_render":
            raise ValueError("Setup checks are available for sketch rendering, video, and 3D recipes.")
        context = self.run_context(project, data)
        catalog = self._catalog()
        studio_models.validate_model(operation, data.get("endpoint"), catalog)
        graph = self.graph(context, data, "setup-check")
        provider = graph["4"]
        node_name = provider["class_type"]
        endpoint = provider["inputs"]["endpoint"]
        info = self.api("/object_info/" + node_name)
        choices = info.get(node_name, {}).get("input", {}).get("required", {}).get("endpoint", [[]])[0]
        if endpoint not in choices:
            raise ValueError("The curated media node/endpoint is unavailable. Update the installed adapters and catalog.")
        if operation == "text_video":
            return {"operation": operation, "endpoint": endpoint, "input_stage": None,
                    "input_file": None, "settings": json.loads(provider["inputs"]["extra_arguments"]), "graph": graph,
                    "planned_provider_jobs": 1, "planned_image_uploads": 0,
                    "submitted": False, "estimated_cost_usd": None,
                    "cost_status": "Not quoted; provider charges apply when Generate is pressed."}
        if operation == "ref_video":
            files = self._resolve_multi_image_files(project, data, max_images=4)
            for file in files:
                with Image.open(self.path(project["id"]) / file) as image:
                    image.verify()
            return {"operation": operation, "endpoint": endpoint, "input_stage": context["active_base"] or "source",
                    "input_file": files[0], "settings": json.loads(provider["inputs"]["extra_arguments"]), "graph": graph,
                    "planned_provider_jobs": 1, "planned_image_uploads": len(files),
                    "submitted": False, "estimated_cost_usd": None,
                    "cost_status": "Not quoted; provider charges apply when Generate is pressed."}
        if operation in ("video_edit", "video_audio"):
            v_stage = self._resolve_video_stage(context, context.get("active_video") or data.get("input_stage"))
            vpath = self.path(project["id"]) / v_stage["file"]
            if not vpath.is_file():
                raise ValueError("Input video clip could not be found.")
            return {"operation": operation, "endpoint": endpoint, "input_stage": v_stage["id"],
                    "input_file": v_stage["file"], "settings": json.loads(provider["inputs"]["extra_arguments"]), "graph": graph,
                    "planned_provider_jobs": 1, "planned_image_uploads": 1 + int("image_1" in provider["inputs"]),
                    "submitted": False, "estimated_cost_usd": None,
                    "cost_status": "Not quoted; provider charges apply when Generate is pressed."}
        files = [self.base_file(context)]
        if operation == "sketch_render" and "image_2" in provider["inputs"]:
            ref_file = data.get("reference_file")
            if not ref_file and data.get("reference_stage"):
                ref_file = self._resolve_reference_stage_file(project, data["reference_stage"])
            if ref_file:
                files.append(ref_file)
        for file in files:
            with Image.open(self.path(project["id"]) / file) as image:
                image.verify()
        return {"operation": operation, "endpoint": endpoint, "input_stage": context["active_base"] or "source",
                "input_file": files[0], "settings": json.loads(provider["inputs"]["extra_arguments"]), "graph": graph,
                "planned_provider_jobs": 1, "planned_image_uploads": len(files), "submitted": False,
                "estimated_cost_usd": None, "cost_status": "Not quoted; provider charges apply when Generate is pressed."}

    def _resolve_reference_stage_file(self, project, ref_stage):
        if isinstance(ref_stage, str) and ref_stage.startswith("recipe:"):
            raise ValueError("Run the connected style reference card first.")
        if ref_stage == "source":
            return "source.png"
        stage = next((s for s in project.get("stages", []) if s["id"] == ref_stage), None)
        if not stage or stage.get("operation") == "segment" or stage.get("media_type", "image") != "image":
            raise ValueError("Choose a completed image as the style reference.")
        return stage["file"]

    def _resolve_multi_image_files(self, project, data, max_images=4):
        raw_refs = []
        if isinstance(data.get("stages"), list) and data["stages"]:
            raw_refs.extend(data["stages"])
        elif data.get("input_stage") not in (None, "", "none"):
            raw_refs.append(data["input_stage"])
        if data.get("reference_stage") not in (None, "", "none"):
            raw_refs.append(data["reference_stage"])
        valid_ref_files = {r["file"] for r in project.get("references", [])}
        files = []
        seen = set()
        for ref in raw_refs:
            if not ref or ref == "none":
                continue
            if isinstance(ref, str) and ref.startswith("recipe:"):
                raise ValueError("Run the connected upstream card first before running this card.")
            resolved = project.get("active_base") or "source" if ref == "selected" else ref
            if resolved == "source":
                fname = "source.png"
            else:
                stage = next((s for s in project.get("stages", []) if s["id"] == resolved), None)
                if not stage or stage.get("operation") == "segment" or stage.get("media_type", "image") != "image":
                    raise ValueError("Choose completed image cards as references.")
                fname = stage["file"]
            if fname not in seen:
                seen.add(fname)
                files.append(fname)
        ref_file = data.get("reference_file")
        if ref_file and ref_file in valid_ref_files and ref_file not in seen:
            files.append(ref_file)
        if not files:
            raise ValueError("Connect or choose at least one completed image.")
        return files[:max_images]

    @staticmethod
    def _compute_outpaint_padding(input_w, input_h, target_ratio):
        w = max(1, int(input_w))
        h = max(1, int(input_h))
        ratio_map = {
            "16:9": 16 / 9,
            "9:16": 9 / 16,
            "4:3": 4 / 3,
            "3:4": 3 / 4,
            "1:1": 1.0,
            "21:9": 21 / 9,
        }
        desired = ratio_map.get(str(target_ratio or "").strip())
        cur = w / h
        if not desired or abs(cur - desired) / max(desired, 1e-6) < 0.02:
            px = min(2048, max(64, round(w * 0.25)))
            py = min(2048, max(64, round(h * 0.25)))
            return px, px, py, py
        if cur < desired:
            target_w = round(h * desired)
            extra_w = max(32, target_w - w)
            left = min(2048, extra_w // 2)
            right = min(2048, extra_w - left)
            return left, right, 0, 0
        target_h = round(w / desired)
        extra_h = max(32, target_h - h)
        top = min(2048, extra_h // 2)
        bottom = min(2048, extra_h - top)
        return 0, 0, top, bottom

    @staticmethod
    def _compose_collage(directory, files, layout):
        w, h = 1280, 960
        spec = layout if isinstance(layout, dict) else {}
        bg_mode = str(spec.get("bg") or "dark").strip().lower()
        bg_color = {"light": (244, 243, 239, 255), "transparent": (0, 0, 0, 0)}.get(bg_mode, (18, 19, 23, 255))
        canvas = Image.new("RGBA", (w, h), bg_color)
        raw_layers = spec.get("layers") if isinstance(spec.get("layers"), list) else []
        defaults = [
            {"x": 0.04, "y": 0.06, "w": 0.44, "z": 0},
            {"x": 0.52, "y": 0.06, "w": 0.44, "z": 1},
            {"x": 0.04, "y": 0.52, "w": 0.44, "z": 2},
            {"x": 0.52, "y": 0.52, "w": 0.44, "z": 3},
        ]
        entries = []
        for idx, fname in enumerate(files):
            layer = raw_layers[idx] if idx < len(raw_layers) and isinstance(raw_layers[idx], dict) else defaults[idx % len(defaults)]
            entries.append((int(layer.get("z", idx)), idx, fname, layer))
        entries.sort(key=lambda item: (item[0], item[1]))
        for _, _, fname, layer in entries:
            with Image.open(directory / fname) as src:
                img = src.convert("RGBA")
                target_w = max(32, min(w, round(float(layer.get("w", 0.44)) * w)))
                target_h = max(32, min(h, round(img.height * (target_w / max(1, img.width)))))
                resized = img.resize((target_w, target_h), Image.Resampling.LANCZOS)
                px = round(float(layer.get("x", 0.05)) * w)
                py = round(float(layer.get("y", 0.05)) * h)
                px = max(-target_w + 16, min(w - 16, px))
                py = max(-target_h + 16, min(h - 16, py))
                canvas.alpha_composite(resized, dest=(px, py))
        return canvas if bg_mode == "transparent" else canvas.convert("RGB")

    def _compute_crop_box(self, image_size, crop_rect):
        img_w, img_h = image_size
        rect = crop_rect if isinstance(crop_rect, dict) else {}
        nx = max(0.0, min(1.0, float(rect.get("x", 0.15))))
        ny = max(0.0, min(1.0, float(rect.get("y", 0.15))))
        nw = max(0.01, min(1.0, float(rect.get("w", 0.7))))
        nh = max(0.01, min(1.0, float(rect.get("h", 0.7))))
        px = max(0, min(img_w - 1, round(nx * img_w)))
        py = max(0, min(img_h - 1, round(ny * img_h)))
        min_w = min(16, img_w)
        min_h = min(16, img_h)
        pw = max(min_w, min(img_w - px, round(nw * img_w)))
        ph = max(min_h, min(img_h - py, round(nh * img_h)))
        if px + pw > img_w:
            px = max(0, img_w - pw)
        if py + ph > img_h:
            py = max(0, img_h - ph)
        return px, py, pw, ph

    def graph(self, project, data, run_id):
        directory = self.path(project["id"])
        base_file = "source.png" if data["operation"] in ("render_a", "render_b") else self.base_file(project)
        source = (directory / base_file).relative_to(self.input).as_posix()
        mask = (directory / project["mask"]).relative_to(self.input).as_posix()
        nodes = {}
        def node(key, kind, **inputs):
            nodes[str(key)] = {"class_type": kind, "inputs": inputs}
        operation = data["operation"]
        raw_aspect = str(data.get("aspect_ratio") or "auto").strip()
        aspect_ratio = raw_aspect if raw_aspect in ASPECT_SIZES else "auto"
        prefix = f"edit_workspace/{project['id']}/{run_id}"
        if operation in TEXT_IMAGE_COUNTS:
            prompt = data.get("prompt", "").strip()
            if not prompt:
                raise ValueError("Describe the image you want to generate.")
            endpoint = data["endpoint"]
            studio_models.validate_model(operation, endpoint, self._catalog())
            target_size = ASPECT_SIZES.get(aspect_ratio, TEXT_IMAGE_SIZE)
            arguments = studio_models.text_arguments(
                endpoint, target_size, TEXT_IMAGE_COUNTS[operation], aspect_ratio=aspect_ratio
            )
            raw_seed = data.get("seed")
            seed = int(raw_seed) if raw_seed not in (None, "") else -1
            node(4, "ScratchpadFalRender", endpoint=endpoint, prompt=prompt, seed=seed,
                 aspect_ratio=aspect_ratio, extra_arguments=json.dumps(arguments))
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
            node(10, "PreviewAny", source=["4", 1])
            return nodes
        if operation == "llm_partner":
            prompt = data.get("prompt", "").strip()
            if not prompt:
                raise ValueError("Enter a prompt or question for the AI partner.")
            if "provider" in data and data["provider"] not in (None, "", "gemini"):
                raise ValueError("Unsupported LLM provider.")
            endpoint = data.get("endpoint") or "gemini-2.5-flash"
            studio_models.validate_model(operation, endpoint)
            raw_model = data.get("model")
            if raw_model not in (None, "") and str(raw_model).strip() not in studio_models.LLM_MODELS:
                raise ValueError("Choose a compatible model for this recipe.")
            model = (str(raw_model).strip() if raw_model not in (None, "") else endpoint)
            system_role = data.get("system_role") or "Prompt Director"
            partner_inputs = {
                "provider": "gemini",
                "model": model,
                "system_role": system_role,
                "prompt": prompt,
            }
            if data.get("input_stage") and data.get("input_stage") != "none":
                node(1, "LoadImage", image=source)
                partner_inputs["image"] = ["1", 0]
            node(4, "ScratchpadLLMPartner", **partner_inputs)
            node(9, "PreviewAny", source=["4", 0])
            return nodes
        if operation == "gemini_render":
            prompt = data.get("prompt", "").strip()
            if not prompt:
                raise ValueError("Describe the image you want to generate.")
            endpoint = data.get("endpoint") or "gemini-2.5-flash-image"
            studio_models.validate_model(operation, endpoint)
            aspect_ratio = data.get("aspect_ratio") or "auto"
            gemini_inputs = {
                "model": endpoint,
                "prompt": prompt,
                "aspect_ratio": aspect_ratio,
            }
            if data.get("input_stage") and data.get("input_stage") != "none":
                node(1, "LoadImage", image=source)
                gemini_inputs["image_1"] = ["1", 0]
            node(4, "ScratchpadGeminiGenerate", **gemini_inputs)
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
            node(10, "PreviewAny", source=["4", 1])
            return nodes
        if operation == "local_crop":
            with Image.open(directory / base_file) as img:
                img_size = img.size
            px, py, pw, ph = self._compute_crop_box(img_size, data.get("crop_rect"))
            node(1, "LoadImage", image=source)
            node(4, "ImageCrop", image=["1", 0], width=pw, height=ph, x=px, y=py)
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
            return nodes
        if operation == "local_canny":
            node(1, "LoadImage", image=source)
            node(4, "Canny", image=["1", 0],
                 low_threshold=float(data.get("low_threshold", 0.4)),
                 high_threshold=float(data.get("high_threshold", 0.8)))
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
            return nodes
        if operation == "local_upscale":
            image_ref = source
            base_width, base_height = project["width"], project["height"]
            if project.get("active_base"):
                active = next((s for s in project["stages"] if s["id"] == project["active_base"]), None)
                if active and active.get("width") and active.get("height"):
                    base_width, base_height = active["width"], active["height"]
            elif data.get("stage"):
                chosen = next((s for s in project["stages"] if s["id"] == data["stage"]), None)
                if data["stage"] == "source":
                    chosen = {"file": "source.png", "width": project["width"], "height": project["height"]}
                if not chosen or chosen.get("operation") == "segment" or chosen.get("media_type", "image") != "image":
                    raise ValueError("Choose a completed image stage to upscale.")
                image_ref = (directory / chosen["file"]).relative_to(self.input).as_posix()
                base_width = chosen.get("width", base_width)
                base_height = chosen.get("height", base_height)
            node(1, "LoadImage", image=image_ref)
            if data.get("upscale_model"):
                node(3, "UpscaleModelLoader", model_name=data["upscale_model"])
                node(4, "ImageUpscaleWithModel", upscale_model=["3", 0], image=["1", 0])
            else:
                scale = int(data.get("scale", 2))
                width = int(data.get("width") or base_width * scale)
                height = int(data.get("height") or base_height * scale)
                node(4, "ImageScale", image=["1", 0],
                     upscale_method=data.get("upscale_method", "lanczos"),
                     width=width, height=height, crop="disabled")
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
            return nodes
        if operation == "local_collage":
            files = self._resolve_multi_image_files(project, data, max_images=4)
            w, h = 1280, 960
            bg_mode = str((data.get("collage_layout") or {}).get("bg") or "dark").strip().lower()
            bg_int = 16053231 if bg_mode == "light" else 1184535
            node(20, "EmptyImage", width=w, height=h, batch_size=1, color=bg_int)
            previous = ["20", 0]
            raw_layers = (data.get("collage_layout") or {}).get("layers") or []
            defaults = [
                {"x": 0.04, "y": 0.06, "w": 0.44, "z": 0},
                {"x": 0.52, "y": 0.06, "w": 0.44, "z": 1},
                {"x": 0.04, "y": 0.52, "w": 0.44, "z": 2},
                {"x": 0.52, "y": 0.52, "w": 0.44, "z": 3},
            ]
            for idx, fname in enumerate(files):
                layer = raw_layers[idx] if idx < len(raw_layers) and isinstance(raw_layers[idx], dict) else defaults[idx % len(defaults)]
                tw = max(32, min(w, round(float(layer.get("w", 0.44)) * w)))
                th = max(32, min(h, round(tw * 0.75)))
                px = max(0, min(w - 16, round(float(layer.get("x", 0.04)) * w)))
                py = max(0, min(h - 16, round(float(layer.get("y", 0.06)) * h)))
                key = 21 + idx * 3
                node(key, "LoadImage", image=(directory / fname).relative_to(self.input).as_posix())
                node(key + 1, "ImageScale", image=[str(key), 0], upscale_method="lanczos", width=tw, height=th, crop="disabled")
                node(key + 2, "ImageCompositeMasked", destination=previous, source=[str(key + 1), 0],
                     x=px, y=py, resize_source=False)
                previous = [str(key + 2), 0]
            node(9, "SaveImage", images=previous, filename_prefix=prefix)
            return nodes
        if operation == "describe_image":
            node(1, "LoadImage", image=source)
            node(4, "ScratchpadFalRender", endpoint=data["endpoint"], prompt="", image_1=["1", 0],
                 seed=-1, aspect_ratio="auto", extra_arguments="{}")
            node(9, "PreviewAny", source=["4", 1])
            return nodes
        if operation == "depth":
            node(1, "LoadImage", image=source)
            node(4, "ScratchpadFalRender", endpoint=data["endpoint"], prompt="", image_1=["1", 0],
                 seed=-1, aspect_ratio="auto", extra_arguments="{}")
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
            node(10, "PreviewAny", source=["4", 1])
            return nodes
        if operation == "material_id":
            node(1, "LoadImage", image=source)
            node(4, "ScratchpadFalRender", endpoint=data["endpoint"], prompt="", image_1=["1", 0],
                 seed=-1, aspect_ratio="auto", extra_arguments=json.dumps({"output_format": "png"}))
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
            node(10, "PreviewAny", source=["4", 1])
            return nodes
        if operation == "detect":
            endpoint = data["endpoint"]
            prompt = data.get("prompt", "windows, roof, facade, trees, person").strip()
            if not prompt and endpoint == "fal-ai/florence-2-large/open-vocabulary-detection":
                raise ValueError("Describe the objects or elements to detect.")
            node(1, "LoadImage", image=source)
            node(4, "ScratchpadFalRender", endpoint=endpoint, prompt=prompt, image_1=["1", 0],
                 seed=-1, aspect_ratio="auto", extra_arguments="{}")
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
            node(10, "PreviewAny", source=["4", 1])
            return nodes
        if operation in ("pbr_text", "pbr_extract"):
            endpoint = data["endpoint"]
            raw_seed = data.get("seed")
            seed = int(raw_seed) if raw_seed not in (None, "") else -1
            if operation == "pbr_text":
                studio_models.validate_model(operation, endpoint)
                prompt = data.get("prompt", "").strip()
                if not prompt:
                    raise ValueError("Describe the PBR material you want to generate.")
                node(4, "ScratchpadFalRender", endpoint=endpoint, prompt=prompt, seed=seed,
                     aspect_ratio="auto", extra_arguments=json.dumps({"output_format": "png"}))
            else:
                node(1, "LoadImage", image=source)
                pbr_prompt = (data.get("prompt") or "").strip() or "main surface material"
                node(4, "ScratchpadFalRender", endpoint=endpoint, prompt=pbr_prompt,
                     image_1=["1", 0], seed=seed, aspect_ratio="auto",
                     extra_arguments=json.dumps({"output_format": "png"}))
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
            node(10, "PreviewAny", source=["4", 1])
            return nodes
        if operation == "text_video":
            contract = studio_media.media_contract(data, self._catalog())
            node(4, contract["node"], endpoint=contract["endpoint"],
                 prompt=data.get("prompt", "").strip(), seed=-1,
                 aspect_ratio=aspect_ratio, extra_arguments=json.dumps(contract["arguments"]))
            node(9, "PreviewAny", source=["4", 1])
            return nodes
        if operation == "ref_video":
            contract = studio_media.media_contract(data, self._catalog())
            files = self._resolve_multi_image_files(project, data, max_images=4)
            slot_keys = (1, 6, 7, 8)
            img_wires = {}
            for idx, fname in enumerate(files):
                nid = slot_keys[idx]
                node(nid, "LoadImage", image=(directory / fname).relative_to(self.input).as_posix())
                img_wires[f"image_{idx + 1}"] = [str(nid), 0]
            node(4, contract["node"], endpoint=contract["endpoint"],
                 prompt=data.get("prompt", "").strip(), seed=-1,
                 aspect_ratio=aspect_ratio, extra_arguments=json.dumps(contract["arguments"]),
                 **img_wires)
            node(9, "PreviewAny", source=["4", 1])
            return nodes
        if operation == "multi_ref":
            prompt = data.get("prompt", "").strip()
            if not prompt:
                raise ValueError("Describe what to generate from these references.")
            files = self._resolve_multi_image_files(project, data, max_images=4)
            slot_keys = (1, 6, 7, 8)
            img_wires = {}
            first_path = directory / files[0]
            if first_path.is_file():
                with Image.open(first_path) as first_img:
                    input_w, input_h = first_img.size
            else:
                input_w, input_h = project["width"], project["height"]
            for idx, fname in enumerate(files):
                nid = slot_keys[idx]
                node(nid, "LoadImage", image=(directory / fname).relative_to(self.input).as_posix())
                img_wires[f"image_{idx + 1}"] = [str(nid), 0]
            target_w, target_h = (
                ASPECT_SIZES[aspect_ratio] if aspect_ratio in ASPECT_SIZES else (input_w, input_h)
            )
            extra = {"output_format": "png"}
            if data["endpoint"].startswith(("fal-ai/flux-2", "blackforestlabs/flux-3", "bytedance/seedream")):
                extra["image_size"] = {"width": target_w, "height": target_h}
            elif "nano-banana" in data["endpoint"]:
                extra.update(resolution="1K", num_images=1)
            raw_seed = data.get("seed")
            seed = int(raw_seed) if raw_seed not in (None, "") else 421
            node(4, "ScratchpadFalRender", endpoint=data["endpoint"], prompt=prompt,
                 seed=seed, aspect_ratio=aspect_ratio, extra_arguments=json.dumps(extra), **img_wires)
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
            node(10, "PreviewAny", source=["4", 1])
            return nodes
        if operation in ("video_edit", "video_audio"):
            v_stage = self._resolve_video_stage(project, project.get("active_video") or data.get("input_stage"))
            video_rel = (directory / v_stage["file"]).relative_to(self.input).as_posix()
            contract = studio_media.media_contract(data, self._catalog())
            render_inputs = dict(
                endpoint=contract["endpoint"],
                prompt=data.get("prompt", "").strip(),
                seed=-1,
                aspect_ratio="auto",
                video_file=video_rel,
                extra_arguments=json.dumps(contract["arguments"]),
            )
            if operation == "video_edit":
                ref_name = None
                ref_file = data.get("reference_file")
                if ref_file and ref_file in {r["file"] for r in project.get("references", [])}:
                    ref_name = ref_file
                elif data.get("reference_stage"):
                    ref_name = self._resolve_reference_stage_file(project, data["reference_stage"])
                if ref_name:
                    node(6, "LoadImage", image=(directory / ref_name).relative_to(self.input).as_posix())
                    render_inputs["image_1"] = ["6", 0]
            node(4, contract["node"], **render_inputs)
            node(9, "PreviewAny", source=["4", 1])
            return nodes
        if operation in ("local_last_frame", "local_video_join"):
            node(1, "EmptyImage", width=project["width"], height=project["height"], batch_size=1, color=1118481)
            node(9, "SaveImage", images=["1", 0], filename_prefix=prefix)
            return nodes
        node(1, "LoadImage", image=source)
        node(2, "LoadImage", image=mask)
        node(3, "ImageToMask", image=["2", 0], channel="red")
        if operation in RENDER_OPERATIONS:
            prompt = data.get("prompt", "").strip()
            if not prompt:
                raise ValueError("Describe this render option.")
            base_path = directory / base_file
            if base_path.is_file():
                with Image.open(base_path) as base_img:
                    input_w, input_h = base_img.size
            else:
                input_w, input_h = project["width"], project["height"]
            target_w, target_h = (
                ASPECT_SIZES[aspect_ratio] if aspect_ratio in ASPECT_SIZES else (input_w, input_h)
            )
            extra = {"output_format": "png"}
            if data["endpoint"].startswith(("fal-ai/flux-2", "blackforestlabs/flux-3", "bytedance/seedream")):
                extra["image_size"] = {"width": target_w, "height": target_h}
            elif "nano-banana" in data["endpoint"]:
                extra.update(resolution="1K", num_images=1)
            direction = ("Turn image 1 from a sketch into a finished render. Preserve its subject, silhouette, "
                         "viewpoint, proportions, placement of parts, and overall composition. Treat draft marks "
                         "as construction lines and render resolved surfaces and edges. " if operation == "sketch_render"
                         else "Render image 1 preserving its camera, massing, proportions and openings. ")
            raw_seed = data.get("seed")
            seed = int(raw_seed) if raw_seed not in (None, "") else 421
            node(4, "ScratchpadFalRender", endpoint=data["endpoint"],
                 prompt=direction + prompt,
                 image_1=["1", 0], seed=seed, aspect_ratio=aspect_ratio, extra_arguments=json.dumps(extra))
            reference_name = None
            reference = data.get("reference_file")
            if reference:
                if reference not in {r["file"] for r in project.get("references", [])}:
                    raise ValueError("Choose a saved style reference.")
                reference_name = reference
            elif data.get("reference_stage"):
                reference_name = self._resolve_reference_stage_file(project, data["reference_stage"])
            if reference_name:
                node(6, "LoadImage", image=(directory / reference_name).relative_to(self.input).as_posix())
                nodes["4"]["inputs"]["image_2"] = ["6", 0]
                nodes["4"]["inputs"]["prompt"] += " Image 2 supplies only the material, lighting and visual style. Keep image 1's subject and layout."
            node(5, "ImageScale", image=["4", 0], upscale_method="lanczos",
                 width=target_w, height=target_h, crop="disabled")
            node(9, "SaveImage", images=["5", 0], filename_prefix=prefix)
        elif operation in studio_media.MEDIA_RECIPES:
            contract = studio_media.media_contract(data, self._catalog())
            image_input = ["1", 0]
            # Flatten transparent subjects onto white before RGB-only provider upload.
            if operation == "mesh":
                with Image.open(directory / base_file) as subject:
                    if "A" in subject.getbands() and subject.getchannel("A").getextrema()[0] < 255:
                        node(5, "InvertMask", mask=["1", 1])
                        node(6, "EmptyImage", width=subject.width, height=subject.height, batch_size=1, color=16777215)
                        node(7, "ImageCompositeMasked", destination=["6", 0], source=["1", 0],
                             mask=["5", 0], x=0, y=0, resize_source=False)
                        image_input = ["7", 0]
            render_inputs = dict(
                endpoint=contract["endpoint"],
                image_1=image_input,
                prompt=(
                    data.get("prompt", "").strip()
                    if (operation == "video" or (operation == "gsplat" and contract["endpoint"] == "fal-ai/sam-3/3d-objects"))
                    else ""
                ),
                seed=421 if contract["endpoint"] == "fal-ai/trellis-2" else -1,
                aspect_ratio="auto",
                extra_arguments=json.dumps(contract["arguments"]),
            )
            if operation == "video":
                ref_name = None
                ref_file = data.get("reference_file")
                if ref_file and ref_file in {r["file"] for r in project.get("references", [])}:
                    ref_name = ref_file
                elif data.get("reference_stage"):
                    ref_name = self._resolve_reference_stage_file(project, data["reference_stage"])
                if ref_name:
                    node(6, "LoadImage", image=(directory / ref_name).relative_to(self.input).as_posix())
                    render_inputs["image_2"] = ["6", 0]
            node(4, contract["node"], **render_inputs)
            node(9, "PreviewAny", source=["4", 1])
        elif operation == "segment":
            node(4, "ScratchpadFalSegment", endpoint=data["endpoint"], image=["1", 0],
                 prompt=data.get("prompt", "building"), max_masks=1, extra_arguments="{}")
            node(5, "MaskToImage", mask=["4", 1])
            node(9, "SaveImage", images=["5", 0], filename_prefix=prefix)
        elif operation in ("edit", "remove"):
            pixels = np.asarray(Image.open(directory / project["mask"]).convert("L"))
            if not np.any(pixels > 0):
                raise ValueError("Paint or segment a region before running this edit.")
            prompt = data.get("prompt", "").strip()
            if not prompt:
                raise ValueError("Describe the change or object to remove.")
            if operation == "remove":
                prompt = ("Remove the object inside the white mask in image 2 from image 1. "
                          "Reconstruct the scene behind it using surrounding textures, perspective and light. "
                          "Preserve all other objects and the camera. Object to remove: " + prompt)
            else:
                prompt = ("Edit image 1 using image 2 as a mask reference. White is the region to change. "
                          "Preserve the camera, geometry and all unselected content. " + prompt)
            extra = {"output_format": "png"}
            if data["endpoint"].startswith(("fal-ai/flux-2", "blackforestlabs/flux-3", "bytedance/seedream")):
                extra["image_size"] = {"width": project["width"], "height": project["height"]}
            elif "nano-banana" in data["endpoint"]:
                extra.update(resolution="1K", num_images=1)
            raw_seed = data.get("seed")
            edit_seed = int(raw_seed) if raw_seed not in (None, "") else 421
            node(4, "ScratchpadFalRender", endpoint=data["endpoint"], prompt=prompt, image_1=["1", 0],
                 image_2=["2", 0], seed=edit_seed, aspect_ratio="auto",
                 extra_arguments=json.dumps(extra))
            node(5, "ImageCompositeMasked", destination=["1", 0], source=["4", 0],
                 x=0, y=0, resize_source=True, mask=["3", 0])
            node(8, "SaveImage", images=["4", 0], filename_prefix=prefix + "_candidate")
            node(9, "SaveImage", images=["5", 0], filename_prefix=prefix)
        elif operation == "cutout":
            pixels = np.asarray(Image.open(directory / project["mask"]).convert("L"))
            if not np.any(pixels > 0):
                raise ValueError("Paint or segment the subject to keep.")
            node(4, "InvertMask", mask=["3", 0])
            node(5, "JoinImageWithAlpha", image=["1", 0], alpha=["4", 0])
            node(9, "SaveImage", images=["5", 0], filename_prefix=prefix)
        elif operation == "background":
            node(4, "ScratchpadFalRender", endpoint=data.get("endpoint", "fal-ai/birefnet/v2"), prompt="",
                 image_1=["1", 0], extra_arguments=json.dumps({"output_format": "png", "output_mask": True}))
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
        elif operation == "compare":
            choices = data.get("stages", [])
            if not isinstance(choices, list) or not 2 <= len(choices) <= 4:
                raise ValueError("Choose two to four images for the comparison board.")
            tile_w = min(project["width"], 1024)
            tile_h = max(1, round(project["height"] * tile_w / project["width"]))
            node(20, "EmptyImage", width=tile_w * 2, height=tile_h * ((len(choices) + 1) // 2), batch_size=1, color=1118481)
            previous = ["20", 0]
            for index, selected in enumerate(choices):
                stage = next((s for s in project["stages"] if s["id"] == selected and s["operation"] != "segment" and s.get("media_type", "image") == "image"), None)
                if selected != "source" and not stage:
                    raise ValueError("A comparison input is no longer available.")
                filename = "source.png" if selected == "source" else stage["file"]
                key = 21 + index * 3
                node(key, "LoadImage", image=(directory / filename).relative_to(self.input).as_posix())
                node(key + 1, "ImageScale", image=[str(key), 0], upscale_method="lanczos", width=tile_w, height=tile_h, crop="disabled")
                node(key + 2, "ImageCompositeMasked", destination=previous, source=[str(key + 1), 0],
                     x=(index % 2) * tile_w, y=(index // 2) * tile_h, resize_source=False)
                previous = [str(key + 2), 0]
            node(9, "SaveImage", images=previous, filename_prefix=prefix)
        elif operation in ("upscale", "export"):
            stage = next((s for s in project["stages"] if s["id"] == data.get("stage")), None)
            if data.get("stage") == "source":
                stage = {"file": "source.png"}
            if not stage or stage.get("operation") == "segment" or stage.get("media_type", "image") != "image":
                raise ValueError("Choose a completed image stage to upscale.")
            node(1, "LoadImage", image=(directory / stage["file"]).relative_to(self.input).as_posix())
            image_input = ["1", 0]
            if operation == "upscale":
                endpoint = data["endpoint"]
                if endpoint.startswith("topaz/"):
                    settings = {"upscale_factor": 2, "output_format": "png"}
                    if endpoint == studio_models.TOPAZ_CREATIVE:
                        settings.update(model="Bloom 2", color_preservation=True)
                    else:
                        settings.update(model="High Fidelity V2", face_enhancement=False)
                elif endpoint == "bria/increase-resolution":
                    settings = {"desired_increase": 2}
                else:
                    settings = {}
                node(4, "ScratchpadFalRender", endpoint=endpoint, prompt="", image_1=["1", 0],
                     extra_arguments=json.dumps(settings))
                image_input = ["4", 0]
            node(9, "SaveImage", images=image_input, filename_prefix=prefix)
        elif operation == "outpaint":
            base_path = directory / base_file
            if base_path.is_file():
                with Image.open(base_path) as base_img:
                    input_w, input_h = base_img.size
            else:
                input_w, input_h = project["width"], project["height"]
            target_ratio = str(data.get("aspect_ratio") or data.get("expand_mode") or "16:9").strip()
            endpoint = data["endpoint"]
            left, right, top, bottom = self._compute_outpaint_padding(input_w, input_h, target_ratio)
            if endpoint == "fal-ai/flux-2-pro/outpaint":
                extra = {"expand_left": left, "expand_right": right, "expand_top": top,
                         "expand_bottom": bottom, "output_format": "png"}
            elif endpoint == "fal-ai/bria/expand":
                extra = {"canvas_size": [input_w + left + right, input_h + top + bottom],
                         "original_image_size": [input_w, input_h],
                         "original_image_location": [left, top]}
            else:
                extra = {"output_format": "png"}
                if target_ratio in ASPECT_SIZES:
                    extra["aspect_ratio"] = target_ratio
            raw_seed = data.get("seed")
            seed = int(raw_seed) if raw_seed not in (None, "") else 421
            node(4, "ScratchpadFalRender", endpoint=endpoint, prompt=data.get("prompt", "").strip(),
                 image_1=["1", 0], seed=seed, aspect_ratio="auto", extra_arguments=json.dumps(extra))
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
        elif operation == "camera_angle":
            endpoint = data["endpoint"]
            h_angle = max(0.0, min(360.0, float(data.get("horizontal_angle", 45))))
            max_v = 60.0 if "flux-2-lora-gallery/multiple-angles" in endpoint else 90.0
            min_v = 0.0 if "flux-2-lora-gallery/multiple-angles" in endpoint else -30.0
            v_angle = max(min_v, min(max_v, float(data.get("vertical_angle", 0))))
            zoom_val = max(0.0, min(10.0, float(data.get("zoom", 5))))
            extra = {"horizontal_angle": h_angle, "vertical_angle": v_angle,
                     "zoom": zoom_val, "output_format": "png"}
            raw_seed = data.get("seed")
            seed = int(raw_seed) if raw_seed not in (None, "") else 421
            node(4, "ScratchpadFalRender", endpoint=endpoint, prompt=data.get("prompt", "").strip(),
                 image_1=["1", 0], seed=seed, aspect_ratio="auto", extra_arguments=json.dumps(extra))
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
        elif operation == "relight":
            endpoint = data["endpoint"]
            style = str(data.get("lighting_style") or "golden_hour").strip()
            direction = str(data.get("light_direction") or "side").strip()
            if endpoint == "bria/fibo-edit/relight":
                extra = {"light_type": BRIA_RELIGHT_TYPES.get(style, style),
                         "light_direction": direction}
            else:
                extra = {"lighting_style": style}
            raw_seed = data.get("seed")
            seed = int(raw_seed) if raw_seed not in (None, "") else 421
            node(4, "ScratchpadFalRender", endpoint=endpoint, prompt=data.get("prompt", "").strip(),
                 image_1=["1", 0], seed=seed, aspect_ratio="auto", extra_arguments=json.dumps(extra))
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
        else:
            raise ValueError("Unknown operation.")
        # Preserve the provider result, including error strings, for inspection before acceptance.
        if operation in (*RENDER_OPERATIONS, "outpaint", "camera_angle", "relight", "segment", "edit", "remove", "background", "upscale"):
            node(10, "PreviewAny", source=["4", 2 if operation == "segment" else 1])
        return nodes

    def quote(self, project, data):
        if self._job_conflict(project, data):
            raise ValueError("Wait for the active stage on this card to finish.")
        if data["operation"] in studio_cost.LOCAL_OPERATIONS:
            raise ValueError("This operation runs locally.")
        studio_models.validate_model(data["operation"], data.get("endpoint"), self._catalog())
        graph = self.graph(self.run_context(project, data), data, "cost-preview")
        estimate = studio_cost.estimate(graph, self.input)
        if data["operation"] == "sketch_render":
            estimate["image_uploads"] = 1 + int("image_2" in graph["4"]["inputs"])
        if data["operation"] in ("gemini_render", "llm_partner"):
            if self.providers:
                estimate["credential_source"] = self.providers.status()["gemini"]["source"]
        elif self.credentials:
            estimate["credential_source"] = self.credentials.status()["source"]
        token = str(uuid.uuid4())
        quotes = getattr(self, "_quotes", {})
        self._quotes = {key: value for key, value in quotes.items() if value[0] > monotonic()}
        self._quotes[token] = (monotonic() + 300, project["id"], graph, estimate)
        return {**estimate, "token": token}

    def run_reviewed(self, project, data):
        fields = ("operation", "endpoint", "prompt", "prompt_source", "seed", "stage", "stages", "input_stage",
                  "reference_file", "reference_stage", "crop_rect", "collage_layout", "frame_position", "frame_time",
                  "horizontal_angle", "vertical_angle", "zoom", "lighting_style", "light_direction", "expand_mode",
                  "recipe_id", "provider", "model", "system_role", "aspect_ratio",
                  "low_threshold", "high_threshold", "upscale_model", "scale", "upscale_method", "width", "height")
        request = {field: data[field] for field in fields if field in data}
        token = data.get("quote_token")
        skip_quote = request["operation"] in studio_cost.LOCAL_OPERATIONS
        if not skip_quote:
            quote = getattr(self, "_quotes", {}).pop(token, None)
            if not quote or quote[0] <= monotonic() or quote[1] != project["id"]:
                raise ValueError("Review a fresh cost estimate before submitting.")
            if quote[2] != self.graph(self.run_context(project, request), request, "cost-preview"):
                raise ValueError("The inputs changed. Review the updated estimate before submitting.")
            request["cost_estimate"] = quote[3]
        return self.run(project, request)

    def require_scoped_prompt_support(self):
        if self.scoped_prompts_ready:
            return
        try:
            self.api("/prompt", {"prompt": {}, "prompt_id": "scratchpad-capability-check"})
        except ValueError as error:
            if '"invalid_prompt_id"' in str(error):
                self.scoped_prompts_ready = True
                return
        raise ValueError("Update ComfyUI Desktop before running with a Scratchpad-managed Fal key.")

    def run(self, project, data):
        if self._job_conflict(project, data):
            raise ValueError("Wait for the active stage on this card to finish.")
        operation = data["operation"]
        catalog = self._catalog()
        endpoint = data.get("endpoint")
        studio_models.validate_model(operation, endpoint, catalog)
        if operation == "local_crop":
            run_id = str(uuid.uuid4())
            context = self.run_context(project, data)
            graph = self.graph(context, data, run_id)
            base_name = self.base_file(context)
            directory = self.path(project["id"])
            with Image.open(directory / base_name) as source_img:
                mode_img = source_img.convert("RGBA") if "A" in source_img.getbands() else source_img.convert("RGB")
                px, py, pw, ph = self._compute_crop_box(mode_img.size, data.get("crop_rect"))
                cropped = mode_img.crop((px, py, px + pw, py + ph))
            target = directory / (run_id + ".png")
            cropped.save(target)
            snapshot = {
                "id": run_id,
                "operation": operation,
                "request": data,
                "base_file": base_name,
                "base_stage": context.get("active_base"),
                "recipe_id": data.get("recipe_id"),
                "mask": None,
                "graph": graph,
                "created": datetime.now(timezone.utc).isoformat(),
            }
            write_json(directory / (run_id + ".json"), snapshot)
            stage = {
                "id": run_id,
                "operation": "local_crop",
                "media_type": "image",
                "file": target.name,
                "base_stage": context.get("active_base"),
                "recipe_id": data.get("recipe_id"),
                "width": pw,
                "height": ph,
            }
            project.setdefault("stages", []).append(stage)
            project["updated_at"] = _now_iso()
            self.save(project)
            return project
        if operation == "local_collage":
            run_id = str(uuid.uuid4())
            context = self.run_context(project, data)
            directory = self.path(project["id"])
            files = self._resolve_multi_image_files(project, data, max_images=4)
            layout = data.get("collage_layout") if isinstance(data.get("collage_layout"), dict) else {}
            composed = self._compose_collage(directory, files, layout)
            target = directory / (run_id + ".png")
            composed.save(target, format="PNG")
            graph = self.graph(context, data, run_id)
            snapshot = {
                "id": run_id,
                "operation": operation,
                "request": data,
                "base_file": files[0],
                "base_stage": (data.get("stages") or [data.get("input_stage")])[0] if (data.get("stages") or data.get("input_stage")) else None,
                "recipe_id": data.get("recipe_id"),
                "mask": None,
                "graph": graph,
                "created": _now_iso(),
            }
            write_json(directory / (run_id + ".json"), snapshot)
            stage = {
                "id": run_id,
                "operation": "local_collage",
                "media_type": "image",
                "file": target.name,
                "base_stage": snapshot["base_stage"],
                "recipe_id": data.get("recipe_id"),
                "width": composed.width,
                "height": composed.height,
            }
            project.setdefault("stages", []).append(stage)
            project.pop("error", None)
            project["updated_at"] = _now_iso()
            self.save(project)
            return project
        if operation == "local_last_frame":
            run_id = str(uuid.uuid4())
            context = self.run_context(project, data)
            v_stage = self._resolve_video_stage(project, context.get("active_video") or data.get("input_stage"))
            directory = self.path(project["id"])
            target = directory / (run_id + ".png")
            position = "first" if data.get("frame_position") == "first" else "last"
            raw_time = data.get("frame_time")
            frame_time = None
            if raw_time is not None and str(raw_time).strip() != "":
                try:
                    frame_time = float(raw_time)
                except (TypeError, ValueError) as error:
                    raise ValueError("Frame timestamp must be a valid number.") from error
                if not 0.0 <= frame_time <= 3600.0:
                    raise ValueError("Frame timestamp must be between 0 and 3600 seconds.")
            w, h = studio_media.extract_video_frame(directory / v_stage["file"], target, position=position, time_seconds=frame_time)
            graph = self.graph(context, data, run_id)
            snapshot = {
                "id": run_id,
                "operation": operation,
                "request": data,
                "base_file": None,
                "base_stage": v_stage["id"],
                "recipe_id": data.get("recipe_id"),
                "mask": None,
                "graph": graph,
                "created": _now_iso(),
            }
            write_json(directory / (run_id + ".json"), snapshot)
            stage = {
                "id": run_id,
                "operation": "local_last_frame",
                "media_type": "image",
                "file": target.name,
                "base_stage": v_stage["id"],
                "recipe_id": data.get("recipe_id"),
                "width": w,
                "height": h,
                **({"frame_time": round(frame_time, 3)} if frame_time is not None else {}),
            }
            project.setdefault("stages", []).append(stage)
            project.pop("error", None)
            project["updated_at"] = _now_iso()
            self.save(project)
            return project
        if operation == "local_video_join":
            run_id = str(uuid.uuid4())
            choices = [c for c in (data.get("stages") or []) if c and c != "none"]
            if not 2 <= len(choices) <= 6:
                raise ValueError("Wire 2 to 6 completed video clips to join.")
            directory = self.path(project["id"])
            clip_stages = [self._resolve_video_stage(project, sid) for sid in choices]
            clip_paths = [directory / st["file"] for st in clip_stages]
            target = directory / (run_id + ".mp4")
            poster = directory / (run_id + "_poster.png")
            facts = studio_media.join_videos(clip_paths, target, poster_png=poster)
            context = self.run_context(project, data)
            graph = self.graph(context, data, run_id)
            snapshot = {
                "id": run_id,
                "operation": operation,
                "request": data,
                "base_file": None,
                "base_stage": clip_stages[0]["id"],
                "recipe_id": data.get("recipe_id"),
                "mask": None,
                "graph": graph,
                "created": _now_iso(),
            }
            write_json(directory / (run_id + ".json"), snapshot)
            stage = {
                "id": run_id,
                "operation": "local_video_join",
                "file": target.name,
                "base_stage": clip_stages[0]["id"],
                "recipe_id": data.get("recipe_id"),
                "preview_file": poster.name if poster.is_file() else clip_stages[0].get("preview_file"),
                **facts,
            }
            project.setdefault("stages", []).append(stage)
            project.pop("error", None)
            project["updated_at"] = _now_iso()
            self.save(project)
            return project
        if operation not in studio_cost.LOCAL_OPERATIONS and operation not in studio_models.DIRECT_OPERATIONS:
            role = "image-segmentation" if operation == "segment" else "image-upscale" if operation == "upscale" else None
            category = {"video": "image-to-video", "ref_video": "image-to-video",
                        "text_video": "text-to-video", "video_edit": "video-to-video",
                        "video_audio": "video-to-audio", "mesh": "image-to-3d", "gsplat": "image-to-3d",
                        "describe_image": "vision", "pbr_text": "text-to-image",
                        **dict.fromkeys(TEXT_IMAGE_COUNTS, "text-to-image")}.get(operation, "image-to-image")
            allowed = catalog["roles"][role] if role else catalog["categories"][category]
            if endpoint not in allowed and endpoint not in studio_models.MODELS.get(operation, {}):
                raise ValueError("Choose an endpoint from the task's model list.")
        run_id = str(uuid.uuid4())
        context = self.run_context(project, data)
        graph = self.graph(context, data, run_id)
        has_image_input = bool(data.get("input_stage") and data.get("input_stage") != "none")
        if operation in ("video_edit", "video_audio"):
            v_stage = self._resolve_video_stage(project, context.get("active_video") or data.get("input_stage"))
            snapshot_base_file = v_stage.get("preview_file") or "source.png"
            snapshot_base_stage = v_stage["id"]
        else:
            snapshot_base_file = "source.png" if operation in ("render_a", "render_b") else self.base_file(context)
            snapshot_base_stage = None if operation in ("render_a", "render_b") else context.get("active_base")
        snapshot = {"id": run_id, "operation": operation, "request": data,
                    "base_file": snapshot_base_file,
                    "base_stage": snapshot_base_stage,
                    "recipe_id": data.get("recipe_id"),
                    "mask": context["mask"], "graph": graph, "created": datetime.now(timezone.utc).isoformat()}
        if operation in (*TEXT_IMAGE_COUNTS, "pbr_text", "text_video") or (operation in studio_models.DIRECT_OPERATIONS and not has_image_input):
            snapshot.update(base_file=None, base_stage=None, mask=None)
        if operation in studio_media.MEDIA_RECIPES or operation in (*TEXT_IMAGE_COUNTS, "pbr_text") or operation in ("sketch_render", "multi_ref"):
            if operation in ("multi_ref", "ref_video"):
                planned_uploads = sum(1 for k in ("image_1", "image_2", "image_3", "image_4") if k in graph["4"]["inputs"])
            else:
                planned_uploads = int(operation not in (*TEXT_IMAGE_COUNTS, "pbr_text", "text_video"))
            if operation == "sketch_render" and "image_2" in graph["4"]["inputs"]:
                planned_uploads += 1
            snapshot["usage"] = {"planned_provider_jobs": 1, "planned_image_uploads": planned_uploads,
                                 "estimated_cost_usd": (data.get("cost_estimate") or {}).get("usd"),
                                 "actual_cost_usd": None, "test_generation": False}
        write_json(self.path(project["id"]) / (run_id + ".json"), snapshot)
        job_entry = {
            "id": run_id,
            "operation": operation,
            "recipe_id": data.get("recipe_id"),
            "endpoint": endpoint,
            "started_at": _now_iso(),
            "state": "submitting",
        }
        jobs = self._sync_jobs(project)
        jobs[run_id] = job_entry
        self._sync_jobs(project)
        scoped = False
        try:
            if operation not in studio_cost.LOCAL_OPERATIONS:
                if operation in ("gemini_render", "llm_partner"):
                    if self.providers:
                        self.require_scoped_prompt_support()
                        scoped = self.providers.bind_gemini(run_id)
                elif self.credentials:
                    self.require_scoped_prompt_support()
                    scoped = self.credentials.bind(run_id)
            self.save(project)
        except Exception:
            if scoped:
                if self.credentials:
                    self.credentials.release(run_id)
                if self.providers:
                    self.providers.release_all(run_id)
            jobs.pop(run_id, None)
            if isinstance(project.get("job"), dict) and project["job"].get("id") == run_id:
                project["job"] = None
            self._sync_jobs(project)
            self.save(project)
            raise
        try:
            payload = {"prompt": graph, "extra_data": {"edit_workspace": snapshot}}
            if scoped:
                payload["prompt_id"] = run_id
            response = self.api("/prompt", payload)
            if response.get("node_errors") or not response.get("prompt_id"):
                raise ValueError(json.dumps(response.get("node_errors", response))[:1500])
            job_entry.update(prompt_id=response["prompt_id"], state="running")
            self._sync_jobs(project)
        except (ValueError, HTTPError):
            if scoped:
                if self.credentials:
                    self.credentials.release(run_id)
                if self.providers:
                    self.providers.release_all(run_id)
            jobs.pop(run_id, None)
            if isinstance(project.get("job"), dict) and project["job"].get("id") == run_id:
                project["job"] = None
            self._sync_jobs(project)
            self.save(project)
            raise
        except Exception:
            job_entry["state"] = "submission_unknown"
            self._sync_jobs(project)
            self.save(project)
            raise
        self.save(project)
        return project

    def poll(self, project):
        if isinstance(project.get("job"), dict) and project["job"].get("id") and not project.get("jobs"):
            project.setdefault("jobs", {})[project["job"]["id"]] = project["job"]
        jobs = self._sync_jobs(project)
        if not jobs:
            return project
        for job in list(jobs.values()):
            self._poll_single_job(project, job)
        self._sync_jobs(project)
        return project

    def _finish_job(self, project, job, *, error=None):
        jobs = self._sync_jobs(project)
        jobs.pop(job["id"], None)
        if isinstance(project.get("job"), dict) and project["job"].get("id") == job["id"]:
            project["job"] = None
        recipe_key = job.get("recipe_id") or job["id"]
        if error is None:
            if isinstance(project.get("job_errors"), dict):
                project["job_errors"].pop(recipe_key, None)
                if not project["job_errors"]:
                    project.pop("job_errors", None)
            project.pop("error", None)
        else:
            project.setdefault("job_errors", {})[recipe_key] = str(error)
            project["error"] = str(error)
        self._sync_jobs(project)
        project["updated_at"] = _now_iso()
        self.save(project)

    def _poll_single_job(self, project, job):
        if not job or job.get("state") == "save_failed":
            return project
        if job.get("asset_url"):
            return self.save_media_result(project, job=job)
        if "prompt_id" not in job:
            queue = self.api("/queue")
            entries = queue.get("queue_running", []) + queue.get("queue_pending", [])
            entries += [entry["prompt"] for entry in self.api("/history?max_items=100").values()]
            matching = next((entry for entry in entries
                             if entry[3].get("edit_workspace", {}).get("id") == job["id"]), None)
            if not matching:
                if self.credentials:
                    self.credentials.release(job["id"])
                if self.providers:
                    self.providers.release_all(job["id"])
                self._finish_job(
                    project,
                    job,
                    error="Submission status is unknown. Check the ComfyUI queue before retrying.",
                )
                return project
            job.update(prompt_id=matching[1], state="running")
            self._sync_jobs(project)
            self.save(project)
        history = self.api("/history/" + job["prompt_id"]).get(job["prompt_id"])
        if not history:
            queue = self.api("/queue")
            if isinstance(queue, dict):
                active = queue.get("queue_running", []) + queue.get("queue_pending", [])
                in_queue = any(isinstance(entry, (list, tuple)) and len(entry) > 1 and entry[1] == job["prompt_id"]
                               for entry in active)
                if in_queue:
                    return project
            if self.credentials:
                self.credentials.release(job["id"])
            if self.providers:
                self.providers.release_all(job["id"])
            self._finish_job(
                project,
                job,
                error="Previous run was interrupted (ComfyUI restarted or queue cleared). You can try again.",
            )
            return project
        if self.credentials:
            self.credentials.release(job["id"])
        if self.providers:
            self.providers.release_all(job["id"])
        directory = self.path(project["id"])
        write_json(directory / (job["id"] + "-history.json"), history)
        try:
            if history["status"]["status_str"] != "success":
                errors = [m[1].get("exception_message", "") for m in history["status"]["messages"]
                          if m[0] == "execution_error"]
                raise ValueError(" ".join(errors)[:1200] or "ComfyUI execution failed.")
            outputs = history["outputs"]
            if job["operation"] in studio_media.MEDIA_RECIPES:
                job["asset_url"] = studio_media.result_url(outputs.get("9", {}))
                job["state"] = "saving"
                self._sync_jobs(project)
                self.save(project)
                return self.save_media_result(project, job=job)
            raw = json.dumps(outputs.get("10", {}))
            if "FAL API Error:" in raw:
                raise ValueError(raw[:1200])
            if job["operation"] in (*TEXT_IMAGE_COUNTS, "pbr_text", "pbr_extract"):
                map_types = None
                meta_list = outputs.get("10", {}).get("text") or []
                if meta_list and isinstance(meta_list[0], str) and meta_list[0].strip():
                    try:
                        parsed_meta = json.loads(meta_list[0])
                        if isinstance(parsed_meta, dict) and isinstance(parsed_meta.get("map_types"), list):
                            map_types = parsed_meta["map_types"]
                    except (ValueError, TypeError):
                        map_types = None
                return self.save_text_images(project, outputs["9"]["images"], map_types=map_types, job=job)
            if job["operation"] in ("llm_partner", "describe_image"):
                raw_text = outputs.get("9", {}).get("text", [])
                text_content = "\n".join(str(item) for item in raw_text) if isinstance(raw_text, list) else str(raw_text)
                target = directory / (job["id"] + ".txt")
                target.write_text(text_content, encoding="utf-8")
                snapshot = json.loads((directory / (job["id"] + ".json")).read_text(encoding="utf-8"))
                inputs4 = snapshot.get("graph", {}).get("4", {}).get("inputs", {})
                endpoint = snapshot.get("request", {}).get("endpoint") or inputs4.get("model") or inputs4.get("provider")
                stage = {
                    "id": job["id"],
                    "operation": job["operation"],
                    "media_type": "text",
                    "file": target.name,
                    "text": text_content,
                    "prompt_id": job["prompt_id"],
                    "recipe_id": snapshot.get("recipe_id"),
                    "base_stage": snapshot.get("base_stage"),
                    "endpoint": endpoint,
                }
                project["stages"].append(stage)
                self._finish_job(project, job)
                return project
            item = outputs["9"]["images"][0]
            result_path = (self.output / item["subfolder"] / item["filename"]).resolve()
            result_path.relative_to(self.output)
            target = directory / (job["id"] + ".png")
            shutil.copy2(result_path, target)
            stage = {"id": job["id"], "operation": job["operation"], "file": target.name,
                     "prompt_id": job["prompt_id"]}
            snapshot = json.loads((directory / (job["id"] + ".json")).read_text())
            stage["base_stage"] = snapshot.get("base_stage")
            stage["recipe_id"] = snapshot.get("recipe_id")
            inputs4 = snapshot.get("graph", {}).get("4", {}).get("inputs", {})
            endpoint = inputs4.get("endpoint") or inputs4.get("model") or snapshot.get("request", {}).get("endpoint")
            if endpoint:
                stage["endpoint"] = endpoint
            if job["operation"] == "sketch_render" and snapshot["request"].get("reference_file"):
                stage["reference_file"] = snapshot["request"]["reference_file"]
            with Image.open(target) as result:
                if job["operation"] == "background":
                    if result.mode != "RGBA" or result.getextrema()[3][0] == 255:
                        raise ValueError("The provider did not return a transparent PNG.")
                    project["mask_revision"] += 1
                    name = f"mask-{project['mask_revision']:04}.png"
                    result.getchannel("A").save(directory / name)
                    if project.get("active_base") == snapshot.get("base_stage"):
                        project["mask"] = name
                    project.setdefault("base_masks", {})[snapshot.get("base_stage") or "source"] = name
                if job["operation"] == "segment":
                    arr = np.asarray(result.convert("L"))
                    if result.size != (project["width"], project["height"]) or not np.any(arr > 0):
                        raise ValueError("No usable selection. Try another phrase or paint the mask.")
                    project["mask_revision"] += 1
                    name = f"mask-{project['mask_revision']:04}.png"
                    result.convert("L").save(directory / name)
                    if project.get("active_base") == snapshot.get("base_stage"):
                        project["mask"] = name
                    project.setdefault("base_masks", {})[snapshot.get("base_stage") or "source"] = name
                if job["operation"] in ("edit", "remove"):
                    snapshot = json.loads((directory / (job["id"] + ".json")).read_text())
                    source = np.asarray(Image.open(directory / snapshot.get("base_file", "source.png")).convert("RGB"))
                    selection = np.asarray(Image.open(directory / snapshot["mask"]).convert("L"))
                    actual = np.asarray(result.convert("RGB"))
                    changed = np.any(actual != source, axis=2)
                    outside = int(changed[selection == 0].sum())
                    if outside:
                        raise ValueError("Pixels outside the selection changed.")
                    if not np.any(changed):
                        raise ValueError("The output is identical to the source.")
                    stage["outside_changed_pixels"] = outside
                stage["width"], stage["height"] = result.size
            project["stages"].append(stage)
            self._finish_job(project, job)
        except Exception as error:
            self._finish_job(project, job, error=error)
        return project

    def export_comfy_graph(self, project, data):
        directory = self.path(project["id"])
        stage_id = data.get("stage_id")
        if stage_id:
            stage = next((s for s in project["stages"] if s["id"] == stage_id), None)
            snapshot_id = stage.get("batch_id") if stage else None
            if not snapshot_id:
                if (directory / f"{stage_id}.json").is_file():
                    snapshot_id = stage_id
                elif re.fullmatch(r".+-[1-4]", str(stage_id)):
                    candidate = str(stage_id).rsplit("-", 1)[0]
                    if (directory / f"{candidate}.json").is_file():
                        snapshot_id = candidate
            if not snapshot_id or not (directory / f"{snapshot_id}.json").is_file():
                raise ValueError("Saved workflow snapshot not found for this stage.")
            snapshot = json.loads((directory / f"{snapshot_id}.json").read_text(encoding="utf-8"))
            api_graph = snapshot["graph"]
            for raw_node in api_graph.values():
                if isinstance(raw_node, dict) and raw_node.get("class_type") == "ScratchpadLLMPartner":
                    node_inputs = raw_node.get("inputs") or {}
                    if node_inputs.get("provider", "gemini") != "gemini" or (
                        node_inputs.get("model") and node_inputs.get("model") not in studio_models.LLM_MODELS
                    ):
                        raise ValueError("This saved stage used a removed LLM provider and cannot be exported.")
            title = data.get("title") or snapshot.get("operation", "Scratchpad Graph")
            summary = data.get("summary") or f"Saved {snapshot.get('operation', 'stage')} workflow"
        else:
            context = self.run_context(project, data)
            api_graph = self.graph(context, data, "glass-box-preview")
            title = data.get("title") or data.get("operation", "Scratchpad Graph")
            summary = data.get("summary") or f"Live {data.get('operation', 'recipe')} workflow"
        gui_graph = studio_comfy_graph.api_graph_to_comfy_gui(api_graph, title=title, summary=summary)
        return {
            "title": title,
            "graph": gui_graph,
            "api_graph": api_graph,
            "node_count": len(gui_graph["nodes"]),
            "summary": summary,
        }

    def save_text_images(self, project, images, *, map_types=None, job=None):
        job = job or project["job"]
        count = TEXT_IMAGE_COUNTS.get(job["operation"])
        if count is not None and len(images) != count:
            raise ValueError(f"Expected {count} generated images, received {len(images)}.")
        if not images:
            raise ValueError("Expected generated images, received none.")
        directory = self.path(project["id"])
        snapshot = json.loads((directory / (job["id"] + ".json")).read_text())
        width, height = project["width"], project["height"]
        stages = []
        endpoint = snapshot.get("request", {}).get("endpoint")
        is_pbr = job["operation"] in ("pbr_text", "pbr_extract")
        for idx, image in enumerate(images):
            index = idx + 1
            path = (self.output / image["subfolder"] / image["filename"]).resolve()
            path.relative_to(self.output)
            stage_id = f"{job['id']}-{index}"
            file = stage_id + ".png"
            with Image.open(path) as result:
                if is_pbr:
                    stage_w, stage_h = result.size
                    result.convert("RGB").save(directory / file)
                else:
                    if endpoint in (studio_models.SCHNELL, studio_models.FLUX_DEV, studio_models.FLUX_KREA, studio_models.Z_IMAGE, studio_models.KREA_3):
                        valid_size = result.size == TEXT_IMAGE_SIZE
                    elif endpoint == studio_models.NANO_BANANA_3:
                        valid_size = 768 <= min(result.size) and max(result.size) <= 1600
                    else:
                        valid_size = min(result.size) >= 256 and max(result.size) <= 4096
                    if not valid_size:
                        raise ValueError("The generated image did not match the requested resolution.")
                    stage_w, stage_h = width, height
                    ImageOps.fit(result.convert("RGB"), (width, height), Image.Resampling.LANCZOS).save(directory / file)
            entry = {"id": stage_id, "file": file, "operation": job["operation"],
                     "prompt_id": job["prompt_id"], "recipe_id": snapshot.get("recipe_id"),
                     "endpoint": endpoint, "batch_id": job["id"], "variation": index,
                     "width": stage_w, "height": stage_h}
            if snapshot.get("base_stage") is not None:
                entry["base_stage"] = snapshot["base_stage"]
            if map_types and idx < len(map_types):
                entry["map_type"] = map_types[idx]
            stages.append(entry)
        project["stages"].extend(stages)
        self._finish_job(project, job)
        return project

    def save_media_result(self, project, job=None):
        job = job or project["job"]
        directory = self.path(project["id"])
        snapshot = json.loads((directory / (job["id"] + ".json")).read_text())
        contract = studio_media.media_contract(snapshot["request"], self._catalog())
        arguments = snapshot.get("graph", {}).get("4", {}).get("inputs", {}).get("extra_arguments")
        if arguments:
            contract = {**contract, "arguments": json.loads(arguments)}
        target = directory / (job["id"] + contract["extension"])
        try:
            if not target.exists():
                studio_media.download(job["asset_url"], target)
            facts = studio_media.delivered_asset(target, contract)
            preview_name = snapshot.get("base_file")
            if job["operation"] == "video_edit" or not preview_name or not (directory / preview_name).is_file():
                poster_name = job["id"] + "_poster.png"
                try:
                    studio_media.extract_video_frame(target, directory / poster_name, position="first")
                    preview_name = poster_name
                except Exception:
                    pass
            stage = {"id": job["id"], "operation": job["operation"], "file": target.name,
                     "prompt_id": job["prompt_id"], "base_stage": snapshot.get("base_stage"),
                     "recipe_id": snapshot.get("recipe_id"), "preview_file": preview_name,
                     "endpoint": contract["endpoint"], "requested": contract["arguments"], **facts}
            if not any(old["id"] == stage["id"] for old in project["stages"]):
                project["stages"].append(stage)
            self._finish_job(project, job)
        except Exception as error:
            job["state"] = "save_failed"
            self._sync_jobs(project)
            project["error"] = "Generation completed; local download needs retry. " + str(error)[:900]
            project["updated_at"] = _now_iso()
            self.save(project)
        return project

    def retry_media_save(self, project, job_id=None):
        jobs = self._sync_jobs(project)
        target_job = None
        if job_id and job_id in jobs and jobs[job_id].get("asset_url"):
            target_job = jobs[job_id]
        else:
            target_job = next((j for j in jobs.values() if isinstance(j, dict) and j.get("asset_url")), None)
        if not target_job:
            raise ValueError("There is no completed media output to download again.")
        target_job["state"] = "saving"
        self._sync_jobs(project)
        return self.save_media_result(project, job=target_job)

    def refresh(self, force=False):
        if not CATALOG_LOCK.acquire(blocking=False):
            return
        self.catalog_status.update(refreshing=True, error=None)
        try:
            path = ROOT / "catalog/fal_endpoint_catalog.json"
            existing = json.loads(path.read_text())
            generated = datetime.fromisoformat(existing["generated_at"].replace("Z", "+00:00"))
            if force or (datetime.now(timezone.utc) - generated).total_seconds() > 86400:
                catalog = build_catalog(collect_models(fetch_page))
                if not catalog["models"]:
                    raise ValueError("Fal returned an empty catalog; keeping the previous snapshot.")
                write_catalog(path, catalog)
            self.catalog_status["checked"] = datetime.now(timezone.utc).isoformat()
        except Exception as error:
            self.catalog_status["error"] = str(error)
        finally:
            self.catalog_status["refreshing"] = False
            CATALOG_LOCK.release()

    def refresh_loop(self):
        """Check hourly and fetch a fresh snapshot once it is 24 hours old."""
        while True:
            self.refresh()
            threading.Event().wait(3600)
