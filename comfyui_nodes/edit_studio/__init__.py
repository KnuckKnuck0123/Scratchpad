"""Mount the local edit workspace inside ComfyUI Desktop."""

import asyncio
from ipaddress import ip_address
import json
from pathlib import Path
import re
import sys
import tempfile
import threading
from urllib.parse import urlsplit

from aiohttp import web
import folder_paths
from server import PromptServer

COMFY_ROOT = Path(folder_paths.base_path)
PACKAGE = Path(__file__).parent / "studio"
REPO = PACKAGE if PACKAGE.is_dir() else COMFY_ROOT.parents[1] / "comfyui-fal-workflows"
sys.path.insert(0, str(REPO / "tools"))
from edit_workspace import Workspace, LOCK, WEB
from studio_models import available_models
from studio_bundles import MAX_BUNDLE, export_bundle, import_bundle
from studio_credentials import FalCredentials, verify_key
from scratchpad_nodes import node_classes

WEB_DIRECTORY = str(REPO / "web/comfy_extension")
credentials = FalCredentials(legacy_config=COMFY_ROOT / "custom_nodes/fal-api/config.ini")
NODE_CLASS_MAPPINGS = node_classes(credentials)
NODE_DISPLAY_NAME_MAPPINGS = {}
workspace = Workspace(COMFY_ROOT, "http://127.0.0.1:8188",
                      input_dir=folder_paths.get_input_directory(),
                      output_dir=folder_paths.get_output_directory(), credentials=credentials)
routes = PromptServer.instance.routes


def dispatch(action, query, data=None):
    with LOCK:
        if data is None:
            if action in ("projects", "trash"):
                return workspace.list_projects(trashed=action == "trash")
            if action == "project":
                return workspace.poll(workspace.read(query["id"]))
            if action == "catalog":
                catalog = json.loads((REPO / "catalog/fal_endpoint_catalog.json").read_text())
                return {"generated": catalog["generated_at"], "count": len(catalog["models"]),
                        "categories": catalog["categories"], "roles": catalog["roles"],
                        "recipe_models": available_models(catalog),
                        "status": workspace.catalog_status}
            if action == "recipes":
                return json.loads((REPO / "catalog/studio_recipes.json").read_text(encoding="utf-8"))
            if action == "models":
                catalog = json.loads((REPO / "catalog/fal_endpoint_catalog.json").read_text(encoding="utf-8"))
                return [{"id": endpoint, "label": model["display_name"], "category": model["category"]}
                        for endpoint, model in catalog["models"].items()]
        else:
            if action == "create":
                return workspace.create(data)
            if action == "sample":
                return workspace.sample()
            if action == "refresh":
                threading.Thread(target=workspace.refresh, args=(True,), daemon=True).start()
                return {"started": True}
            if action in ("trash", "restore"):
                return workspace.set_trashed(data["id"], trashed=action == "trash")
            project = workspace.read(data["id"])
            if action == "mask":
                if project["job"]:
                    raise ValueError("Wait for the active stage before saving a mask.")
                return workspace.save_mask(project, data)
            if action == "run":
                return workspace.run_reviewed(project, data)
            if action == "quote":
                return workspace.quote(project, data)
            if action == "select":
                return workspace.select(project, data.get("stage"))
            if action == "canvas":
                return workspace.save_canvas(project, data)
            if action == "reference":
                return workspace.reference(project, data)
            if action == "prepare":
                return workspace.prepare(project, data)
            if action == "retry-save":
                return workspace.retry_media_save(project)
    raise ValueError("Unknown action.")


def require_local(request):
    host = urlsplit(f"http://{request.host}").hostname
    if host not in ("localhost", "127.0.0.1", "::1") or not request.remote or not ip_address(request.remote).is_loopback:
        raise ValueError("Open Scratchpad on the local ComfyUI Desktop to use this feature.")
    origin = request.headers.get("Origin")
    if origin and origin != f"{request.scheme}://{request.host}":
        raise ValueError("Open Scratchpad from the local ComfyUI Desktop.")


def update_credentials(key, disconnect=False):
    if not credentials.store.supported:
        raise ValueError("This beta saves API keys on Windows and macOS.")
    if not disconnect:
        verify_key(key)
    with LOCK:
        credentials.store.write("" if disconnect else key)
        getattr(workspace, "_quotes", {}).clear()
        return credentials.status()


@routes.get("/edit-workspace/settings/fal")
async def credential_status(request):
    try:
        require_local(request)
        status = await asyncio.to_thread(credentials.status)
        return web.json_response(status, headers={"Cache-Control": "no-store"})
    except ValueError as error:
        return web.json_response({"error": str(error)}, status=400, headers={"Cache-Control": "no-store"})


@routes.post("/edit-workspace/settings/fal")
async def credential_update(request):
    try:
        require_local(request)
        if request.content_type != "application/json" or request.content_length is None or request.content_length > 4096:
            raise ValueError("Invalid Scratchpad key request.")
        try:
            data = json.loads(await request.read())
        except (ValueError, UnicodeError):
            return web.json_response({"error": "Invalid Scratchpad key request."}, status=400)
        if not isinstance(data, dict) or set(data) not in ({"key"}, {"disconnect"}):
            raise ValueError("Invalid Scratchpad key request.")
        status = await asyncio.to_thread(update_credentials, data.get("key"), data.get("disconnect") is True)
        return web.json_response(status, headers={"Cache-Control": "no-store"})
    except ValueError as error:
        return web.json_response({"error": str(error)}, status=400, headers={"Cache-Control": "no-store"})
    except Exception:
        return web.json_response({"error": "Could not update the Scratchpad key."}, status=400,
                                 headers={"Cache-Control": "no-store"})


def write_project_bundle(project_id, target):
    with LOCK:
        project = workspace.read(project_id)
        export_bundle(workspace.path(project_id), project, target)
        return re.sub(r"[^A-Za-z0-9_-]+", "-", project["name"]).strip("-")[:80] or "Scratchpad-project"


@routes.get("/edit-workspace/bundle/export")
async def bundle_export(request):
    with tempfile.TemporaryDirectory(prefix="scratchpad-export-") as temporary:
        target = Path(temporary) / "bundle.zip"
        try:
            require_local(request)
            name = await asyncio.to_thread(write_project_bundle, request.query["id"], target)
        except Exception as error:
            return web.json_response({"error": str(error)}, status=400)
        response = web.StreamResponse(headers={
            "Content-Type": "application/zip", "Content-Disposition": f'attachment; filename="{name}.scratchpad.zip"',
            "Content-Length": str(target.stat().st_size), "Cache-Control": "no-store",
        })
        await response.prepare(request)
        with target.open("rb") as body:
            while chunk := await asyncio.to_thread(body.read, 1024 * 1024):
                await response.write(chunk)
        await response.write_eof()
        return response


def read_project_bundle(archive):
    with LOCK:
        project = import_bundle(workspace.projects, archive)
        used = {entry["name"] for entry in workspace.list_projects() if entry["id"] != project["id"]}
        if project["name"] in used:
            base = project["name"][:80] + " (imported)"
            name = base
            index = 2
            while name in used:
                name = f"{base} {index}"
                index += 1
            project["name"] = name
            workspace.save(project)
        return project


@routes.post("/edit-workspace/bundle/import")
async def bundle_import(request):
    try:
        require_local(request)
        if request.content_type != "application/zip":
            raise ValueError("Choose a Scratchpad ZIP project bundle.")
        if request.content_length and request.content_length > MAX_BUNDLE:
            raise ValueError("The project is larger than the 1 GB bundle limit.")
        with tempfile.TemporaryDirectory(prefix="scratchpad-upload-") as temporary:
            archive = Path(temporary) / "bundle.zip"
            size = 0
            with archive.open("wb") as body:
                async for chunk in request.content.iter_chunked(1024 * 1024):
                    size += len(chunk)
                    if size > MAX_BUNDLE:
                        raise ValueError("The project is larger than the 1 GB bundle limit.")
                    await asyncio.to_thread(body.write, chunk)
            project = await asyncio.to_thread(read_project_bundle, archive)
            return web.json_response(project)
    except Exception as error:
        return web.json_response({"error": str(error)}, status=400)


@routes.get("/edit-workspace/api/{action}")
async def get_api(request):
    try:
        workspace.url = f"http://127.0.0.1:{request.url.port}"
        return web.json_response(await asyncio.to_thread(dispatch, request.match_info["action"], request.query))
    except Exception as error:
        return web.json_response({"error": str(error)}, status=400)


@routes.post("/edit-workspace/api/{action}")
async def post_api(request):
    try:
        workspace.url = f"http://127.0.0.1:{request.url.port}"
        origin = request.headers.get("Origin")
        if origin and origin != f"{request.scheme}://{request.host}":
            raise ValueError("Use the workspace inside this ComfyUI instance.")
        return web.json_response(await asyncio.to_thread(dispatch, request.match_info["action"],
                                                         request.query, await request.json()))
    except Exception as error:
        return web.json_response({"error": str(error)}, status=400)


@routes.get("/edit-workspace/media")
async def media(request):
    try:
        name = request.query["file"]
        if Path(name).name != name or Path(name).suffix not in (".png", ".mp4", ".glb"):
            raise ValueError("Invalid asset.")
        response = web.FileResponse(workspace.path(request.query["id"]) / name, headers={"X-Content-Type-Options": "nosniff"})
        response.content_type = {".png": "image/png", ".mp4": "video/mp4", ".glb": "model/gltf-binary"}[Path(name).suffix]
        if name.endswith(".glb"):
            response.headers["Content-Disposition"] = f'attachment; filename="{name}"'
        return response
    except Exception as error:
        return web.json_response({"error": str(error)}, status=400)


@routes.get("/edit-workspace/{asset:.*}")
async def asset(request):
    name = request.match_info["asset"] or "index.html"
    if name not in ("index.html", "app.js", "recipes.js", "style.css", "review.js",
                    "scratchpad.js", "sharing.js", "mesh-viewer.bundle.js"):
        raise web.HTTPNotFound()
    return web.FileResponse(WEB / name, headers={"Cache-Control": "no-store"})


threading.Thread(target=workspace.refresh_loop, daemon=True).start()
