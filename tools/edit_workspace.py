"""Local image-edit workspace backed by the installed ComfyUI HTTP API."""

from __future__ import annotations

import base64
import copy
from datetime import datetime, timezone
import io
import json
from pathlib import Path
import shutil
import threading
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import uuid

from PIL import Image, ImageOps
import numpy as np

from update_fal_catalog import collect_models, fetch_page, build_catalog, write_catalog
import studio_media
import studio_cost
import studio_models
from time import monotonic

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web" / "edit_workspace"
LOCK = threading.RLock()
CATALOG_LOCK = threading.Lock()
TEXT_IMAGE_COUNTS = {"text_image": 1, "text_image_four": 4}
TEXT_IMAGE_SIZE = (1024, 768)
RENDER_OPERATIONS = ("render_a", "render_b", "render", "sketch_render")


def write_json(path, value):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, indent=2), encoding="utf-8")
    temporary.replace(path)


class Workspace:
    def __init__(self, comfy_root, comfy_url, input_dir=None, output_dir=None, credentials=None):
        self.root = comfy_root.resolve()
        self.input = Path(input_dir or self.root / "input").resolve()
        self.output = Path(output_dir or self.root / "output").resolve()
        self.url = comfy_url.rstrip("/")
        self.credentials = credentials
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

    def read(self, project_id, *, include_trashed=False):
        project = json.loads((self.path(project_id) / "project.json").read_text(encoding="utf-8"))
        if project.get("trashed_at") and not include_trashed:
            raise ValueError("Restore this project from Trash before opening or editing it.")
        project.setdefault("active_base", None)
        project.setdefault("base_masks", {"source": project["mask"]})
        project.setdefault("canvas", {"version": 1, "options": {}, "view": {"x": 40, "y": 40, "zoom": 0.8}})
        return project

    def save(self, project):
        write_json(self.path(project["id"]) / "project.json", project)

    def list_projects(self, *, trashed=False):
        projects = (self.read(path.parent.name, include_trashed=True)
                    for path in self.projects.glob("*/project.json"))
        items = [project for project in projects if bool(project.get("trashed_at")) == trashed]
        if trashed:
            items.sort(key=lambda project: project["trashed_at"], reverse=True)
        return items

    def set_trashed(self, project_id, trashed):
        with LOCK:
            project = self.read(project_id, include_trashed=True)
            if trashed and project["job"]:
                raise ValueError("Wait for the active stage before moving this project to Trash.")
            if trashed:
                project.setdefault("trashed_at", datetime.now(timezone.utc).isoformat())
            else:
                project.pop("trashed_at", None)
            self.save(project)
            return project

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
        project = {"id": project_id, "name": data.get("name", "Untitled image")[:100],
                   "width": image.width, "height": image.height, "mask": "mask.png",
                   "mask_revision": 0, "stages": [], "job": None, "active_base": None,
                   "base_masks": {"source": "mask.png"},
                   "canvas": {"version": 1, "options": {}, "view": {"x": 40, "y": 40, "zoom": 0.8}}}
        self.save(project)
        return project

    def sample(self):
        path = self.output / "recipes/reference_guided_demo_00001_.png"
        if not path.exists():
            path = self.root / "output/recipes/reference_guided_demo_00001_.png"
        project = self.create({"name": "Building edit study",
                               "image": base64.b64encode(path.read_bytes()).decode()})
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
        self.save(project)
        return project

    def base_file(self, project):
        selected = project.get("active_base")
        if selected is None:
            return "source.png"
        return next(stage["file"] for stage in project["stages"] if stage["id"] == selected)

    def select(self, project, stage_id):
        if project["job"]:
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
        self.save(project)
        return project

    def save_canvas(self, project, data):
        canvas = data["canvas"]
        if not isinstance(canvas, dict) or canvas.get("version") != 1:
            raise ValueError("Unsupported canvas version.")
        if len(json.dumps(canvas)) > 50000:
            raise ValueError("Canvas settings exceed the supported size.")
        project["canvas"] = canvas
        self.save(project)
        return project

    def reference(self, project, data):
        if project["job"]:
            raise ValueError("Wait for the active run before adding a reference.")
        name = "reference-" + str(uuid.uuid4()) + ".png"
        self.image(data["image"]).convert("RGB").save(self.path(project["id"]) / name)
        project.setdefault("references", []).append({"file": name, "name": data.get("name", "Style reference")[:100]})
        self.save(project)
        return project

    def run_context(self, project, data):
        context = copy.deepcopy(project)
        if "input_stage" not in data or data["operation"] in TEXT_IMAGE_COUNTS:
            return context
        selected = data["input_stage"]
        if selected == "selected":
            selected = project.get("active_base") or "source"
        stage = next((s for s in project["stages"] if s["id"] == selected), None)
        if selected != "source" and (not stage or stage["operation"] == "segment" or stage.get("media_type", "image") != "image"):
            raise ValueError("Choose a completed image for this recipe.")
        if stage and (stage["width"], stage["height"]) != (project["width"], project["height"]) and data["operation"] not in ("export", "upscale", "compare", "video", "mesh"):
            raise ValueError("Use an original-size image before editing or selecting. Upscale after editing.")
        context["active_base"] = None if selected == "source" else selected
        context["mask"] = project.get("base_masks", {}).get(context["active_base"] or "source", "mask.png")
        return context

    def prepare(self, project, data):
        """Build and inspect a curated request without uploads or submission."""
        operation = data["operation"]
        if operation not in studio_media.MEDIA_RECIPES and operation != "sketch_render":
            raise ValueError("Setup checks are available for sketch rendering, video, and 3D recipes.")
        context = self.run_context(project, data)
        studio_models.validate_model(operation, data.get("endpoint"))
        graph = self.graph(context, data, "setup-check")
        provider = graph["4"]
        node_name = provider["class_type"]
        endpoint = provider["inputs"]["endpoint"]
        info = self.api("/object_info/" + node_name)
        choices = info.get(node_name, {}).get("input", {}).get("required", {}).get("endpoint", [[]])[0]
        if endpoint not in choices:
            raise ValueError("The curated media node/endpoint is unavailable. Update the installed adapters and catalog.")
        files = [self.base_file(context)]
        if operation == "sketch_render" and "image_2" in provider["inputs"]:
            files.append(data["reference_file"])
        for file in files:
            with Image.open(self.path(project["id"]) / file) as image:
                image.verify()
        return {"operation": operation, "endpoint": endpoint, "input_stage": context["active_base"] or "source",
                "input_file": files[0], "settings": json.loads(provider["inputs"]["extra_arguments"]), "graph": graph,
                "planned_provider_jobs": 1, "planned_image_uploads": len(files), "submitted": False,
                "estimated_cost_usd": None, "cost_status": "Not quoted; provider charges apply when Generate is pressed."}

    def graph(self, project, data, run_id):
        directory = self.path(project["id"])
        base_file = "source.png" if data["operation"] in ("render_a", "render_b") else self.base_file(project)
        source = (directory / base_file).relative_to(self.input).as_posix()
        mask = (directory / project["mask"]).relative_to(self.input).as_posix()
        nodes = {}
        def node(key, kind, **inputs):
            nodes[str(key)] = {"class_type": kind, "inputs": inputs}
        operation = data["operation"]
        prefix = f"edit_workspace/{project['id']}/{run_id}"
        if operation in TEXT_IMAGE_COUNTS:
            prompt = data.get("prompt", "").strip()
            if not prompt:
                raise ValueError("Describe the image you want to generate.")
            endpoint = data["endpoint"]
            studio_models.validate_model(operation, endpoint)
            arguments = studio_models.text_arguments(endpoint, TEXT_IMAGE_SIZE, TEXT_IMAGE_COUNTS[operation])
            node(4, "ScratchpadFalRender", endpoint=endpoint, prompt=prompt, seed=int(data.get("seed", -1)),
                 aspect_ratio="auto", extra_arguments=json.dumps(arguments))
            node(9, "SaveImage", images=["4", 0], filename_prefix=prefix)
            node(10, "PreviewAny", source=["4", 1])
            return nodes
        node(1, "LoadImage", image=source)
        node(2, "LoadImage", image=mask)
        node(3, "ImageToMask", image=["2", 0], channel="red")
        if operation in RENDER_OPERATIONS:
            prompt = data.get("prompt", "").strip()
            if not prompt:
                raise ValueError("Describe this render option.")
            extra = {"output_format": "png"}
            if data["endpoint"].startswith("fal-ai/flux-2"):
                extra["image_size"] = {"width": project["width"], "height": project["height"]}
            else:
                extra.update(resolution="1K", num_images=1)
            direction = ("Turn image 1 from a sketch into a finished render. Preserve its subject, silhouette, "
                         "viewpoint, proportions, placement of parts, and overall composition. Treat draft marks "
                         "as construction lines and render resolved surfaces and edges. " if operation == "sketch_render"
                         else "Render image 1 preserving its camera, massing, proportions and openings. ")
            node(4, "ScratchpadFalRender", endpoint=data["endpoint"],
                 prompt=direction + prompt,
                 image_1=["1", 0], seed=int(data.get("seed", 421)), extra_arguments=json.dumps(extra))
            reference = data.get("reference_file")
            if reference:
                if reference not in {r["file"] for r in project.get("references", [])}:
                    raise ValueError("Choose a saved style reference.")
                node(6, "LoadImage", image=(directory / reference).relative_to(self.input).as_posix())
                nodes["4"]["inputs"]["image_2"] = ["6", 0]
                nodes["4"]["inputs"]["prompt"] += " Image 2 supplies only the material, lighting and visual style. Keep image 1's subject and layout."
            node(5, "ImageScale", image=["4", 0], upscale_method="lanczos",
                 width=project["width"], height=project["height"], crop="disabled")
            node(9, "SaveImage", images=["5", 0], filename_prefix=prefix)
        elif operation in studio_media.MEDIA_RECIPES:
            contract = studio_media.media_contract(data)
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
            node(4, contract["node"], endpoint=contract["endpoint"], image_1=image_input,
                 prompt=data.get("prompt", "").strip() if operation == "video" else "",
                 seed=421 if contract["endpoint"] == "fal-ai/trellis-2" else -1, aspect_ratio="auto",
                 extra_arguments=json.dumps(contract["arguments"]))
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
            if data["endpoint"].startswith("fal-ai/flux-2"):
                extra["image_size"] = {"width": project["width"], "height": project["height"]}
            else:
                extra.update(resolution="1K", num_images=1)
            node(4, "ScratchpadFalRender", endpoint=data["endpoint"], prompt=prompt, image_1=["1", 0],
                 image_2=["2", 0], seed=int(data.get("seed", 421)), aspect_ratio="auto",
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
                settings = {"upscale_factor": 2, "output_format": "png"}
                if data["endpoint"] == studio_models.TOPAZ_CREATIVE:
                    settings.update(model="Bloom 2", color_preservation=True)
                else:
                    settings.update(model="High Fidelity V2", face_enhancement=False)
                node(4, "ScratchpadFalRender", endpoint=data["endpoint"], prompt="", image_1=["1", 0],
                     extra_arguments=json.dumps(settings))
                image_input = ["4", 0]
            node(9, "SaveImage", images=image_input, filename_prefix=prefix)
        else:
            raise ValueError("Unknown operation.")
        # Preserve the provider result, including error strings, for inspection before acceptance.
        if operation in (*RENDER_OPERATIONS, "segment", "edit", "remove", "background", "upscale"):
            node(10, "PreviewAny", source=["4", 2 if operation == "segment" else 1])
        return nodes

    def quote(self, project, data):
        if project["job"]:
            raise ValueError("Wait for the active stage to finish.")
        if data["operation"] in studio_cost.LOCAL_OPERATIONS:
            raise ValueError("This operation runs locally.")
        studio_models.validate_model(data["operation"], data.get("endpoint"))
        graph = self.graph(self.run_context(project, data), data, "cost-preview")
        estimate = studio_cost.estimate(graph, self.input)
        if data["operation"] == "sketch_render":
            estimate["image_uploads"] = 1 + int("image_2" in graph["4"]["inputs"])
        if self.credentials:
            estimate["credential_source"] = self.credentials.status()["source"]
        token = str(uuid.uuid4())
        quotes = getattr(self, "_quotes", {})
        self._quotes = {key: value for key, value in quotes.items() if value[0] > monotonic()}
        self._quotes[token] = (monotonic() + 300, project["id"], graph, estimate)
        return {**estimate, "token": token}

    def run_reviewed(self, project, data):
        fields = ("operation", "endpoint", "prompt", "seed", "stage", "stages", "input_stage",
                  "reference_file", "recipe_id")
        request = {field: data[field] for field in fields if field in data}
        token = data.get("quote_token")
        if request["operation"] not in studio_cost.LOCAL_OPERATIONS:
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
        if project["job"]:
            raise ValueError("Wait for the active stage to finish.")
        operation = data["operation"]
        catalog = json.loads((ROOT / "catalog/fal_endpoint_catalog.json").read_text())
        endpoint = data.get("endpoint")
        studio_models.validate_model(operation, endpoint)
        if operation not in studio_cost.LOCAL_OPERATIONS:
            role = "image-segmentation" if operation == "segment" else "image-upscale" if operation == "upscale" else None
            category = {"video": "image-to-video", "mesh": "image-to-3d",
                        **dict.fromkeys(TEXT_IMAGE_COUNTS, "text-to-image")}.get(operation, "image-to-image")
            allowed = catalog["roles"][role] if role else catalog["categories"][category]
            if endpoint not in allowed:
                raise ValueError("Choose an endpoint from the task's model list.")
        run_id = str(uuid.uuid4())
        context = self.run_context(project, data)
        graph = self.graph(context, data, run_id)
        snapshot = {"id": run_id, "operation": operation, "request": data,
                    "base_file": "source.png" if operation in ("render_a", "render_b") else self.base_file(context),
                    "base_stage": None if operation in ("render_a", "render_b") else context.get("active_base"),
                    "recipe_id": data.get("recipe_id"),
                    "mask": context["mask"], "graph": graph, "created": datetime.now(timezone.utc).isoformat()}
        if operation in TEXT_IMAGE_COUNTS:
            snapshot.update(base_file=None, base_stage=None, mask=None)
        if operation in studio_media.MEDIA_RECIPES or operation in TEXT_IMAGE_COUNTS or operation == "sketch_render":
            planned_uploads = int(operation not in TEXT_IMAGE_COUNTS)
            if operation == "sketch_render" and "image_2" in graph["4"]["inputs"]:
                planned_uploads += 1
            snapshot["usage"] = {"planned_provider_jobs": 1, "planned_image_uploads": planned_uploads,
                                 "estimated_cost_usd": (data.get("cost_estimate") or {}).get("usd"),
                                 "actual_cost_usd": None, "test_generation": False}
        write_json(self.path(project["id"]) / (run_id + ".json"), snapshot)
        project["job"] = {"id": run_id, "operation": operation, "state": "submitting"}
        scoped = False
        try:
            if self.credentials and operation not in studio_cost.LOCAL_OPERATIONS:
                scoped = self.credentials.bind(run_id)
                if scoped:
                    self.require_scoped_prompt_support()
            self.save(project)
            payload = {"prompt": graph, "extra_data": {"edit_workspace": snapshot}}
            if scoped:
                payload["prompt_id"] = run_id
            response = self.api("/prompt", payload)
            if response.get("node_errors") or not response.get("prompt_id"):
                raise ValueError(json.dumps(response.get("node_errors", response))[:1500])
            project["job"].update(prompt_id=response["prompt_id"], state="running")
        except (ValueError, HTTPError):
            if scoped:
                self.credentials.release(run_id)
            project["job"] = None
            self.save(project)
            raise
        except Exception:
            project["job"]["state"] = "submission_unknown"
            self.save(project)
            raise
        self.save(project)
        return project

    def poll(self, project):
        job = project["job"]
        if not job:
            return project
        if job.get("state") == "save_failed":
            return project
        if job.get("asset_url"):
            return self.save_media_result(project)
        if "prompt_id" not in job:
            queue = self.api("/queue")
            entries = queue.get("queue_running", []) + queue.get("queue_pending", [])
            entries += [entry["prompt"] for entry in self.api("/history?max_items=100").values()]
            matching = next((entry for entry in entries
                             if entry[3].get("edit_workspace", {}).get("id") == job["id"]), None)
            if not matching:
                project["error"] = "Submission status is unknown. Check the ComfyUI queue before retrying."
                self.save(project)
                return project
            job.update(prompt_id=matching[1], state="running")
            self.save(project)
        history = self.api("/history/" + job["prompt_id"]).get(job["prompt_id"])
        if not history:
            return project
        if self.credentials:
            self.credentials.release(job["id"])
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
                self.save(project)
                return self.save_media_result(project)
            raw = json.dumps(outputs.get("10", {}))
            if "FAL API Error:" in raw:
                raise ValueError(raw[:1200])
            if job["operation"] in TEXT_IMAGE_COUNTS:
                return self.save_text_images(project, outputs["9"]["images"])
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
            endpoint = snapshot.get("graph", {}).get("4", {}).get("inputs", {}).get("endpoint")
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
            project.pop("error", None)
        except Exception as error:
            project["error"] = str(error)
        project["job"] = None
        self.save(project)
        return project

    def save_text_images(self, project, images):
        job = project["job"]
        count = TEXT_IMAGE_COUNTS[job["operation"]]
        if len(images) != count:
            raise ValueError(f"Expected {count} generated images, received {len(images)}.")
        directory = self.path(project["id"])
        snapshot = json.loads((directory / (job["id"] + ".json")).read_text())
        width, height = project["width"], project["height"]
        stages = []
        endpoint = snapshot.get("request", {}).get("endpoint")
        for index, image in enumerate(images, 1):
            path = (self.output / image["subfolder"] / image["filename"]).resolve()
            path.relative_to(self.output)
            stage_id = f"{job['id']}-{index}"
            file = stage_id + ".png"
            with Image.open(path) as result:
                if endpoint == studio_models.NANO_BANANA_3:
                    valid_size = 768 <= min(result.size) and max(result.size) <= 1600
                else:
                    valid_size = result.size == TEXT_IMAGE_SIZE
                if not valid_size:
                    raise ValueError("The generated image did not match the requested resolution.")
                ImageOps.fit(result.convert("RGB"), (width, height), Image.Resampling.LANCZOS).save(directory / file)
            stages.append({"id": stage_id, "file": file, "operation": job["operation"],
                           "prompt_id": job["prompt_id"], "recipe_id": snapshot["recipe_id"],
                           "endpoint": endpoint, "batch_id": job["id"], "variation": index,
                           "width": width, "height": height})
        project["stages"].extend(stages)
        project["job"] = None
        project.pop("error", None)
        self.save(project)
        return project

    def save_media_result(self, project):
        job = project["job"]
        directory = self.path(project["id"])
        snapshot = json.loads((directory / (job["id"] + ".json")).read_text())
        contract = studio_media.media_contract(snapshot["request"])
        arguments = snapshot.get("graph", {}).get("4", {}).get("inputs", {}).get("extra_arguments")
        if arguments:
            contract = {**contract, "arguments": json.loads(arguments)}
        target = directory / (job["id"] + contract["extension"])
        try:
            if not target.exists():
                studio_media.download(job["asset_url"], target)
            facts = studio_media.delivered_asset(target, contract)
            stage = {"id": job["id"], "operation": job["operation"], "file": target.name,
                     "prompt_id": job["prompt_id"], "base_stage": snapshot.get("base_stage"),
                     "recipe_id": snapshot.get("recipe_id"), "preview_file": snapshot["base_file"],
                     "endpoint": contract["endpoint"], "requested": contract["arguments"], **facts}
            if not any(old["id"] == stage["id"] for old in project["stages"]):
                project["stages"].append(stage)
            project["job"] = None
            project.pop("error", None)
        except Exception as error:
            job["state"] = "save_failed"
            project["error"] = "Generation completed; local download needs retry. " + str(error)[:900]
        self.save(project)
        return project

    def retry_media_save(self, project):
        if not (project.get("job") or {}).get("asset_url"):
            raise ValueError("There is no completed media output to download again.")
        project["job"]["state"] = "saving"
        return self.save_media_result(project)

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
