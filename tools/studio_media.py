"""Curated media requests and local delivery. This module never submits Fal jobs."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import ssl
import struct
import subprocess
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, HTTPSHandler, build_opener

import certifi
from studio_models import MESHY, MESHY_75, MODELS, MUSE_VIDEO_2, SEEDANCE_FLASH, SEEDANCE_GLOBAL

MEDIA_RECIPES = {
    "video": {"endpoint": "bytedance/seedance-2.5/us/image-to-video", "node": "ScratchpadFalRender",
              "extension": ".mp4", "media_type": "video",
              "arguments": {"duration": "4", "resolution": "480p", "generate_audio": False,
                            "output_format": "mp4", "codec": "H264", "aspect_ratio": "auto"}},
    "mesh": {"endpoint": "fal-ai/trellis-2", "node": "ScratchpadFalRender", "extension": ".glb", "media_type": "mesh",
             "arguments": {"resolution": 512, "texture_size": 1024, "decimation_target": 50000}},
}


def media_contract(data, catalog=None):
    operation = data["operation"]
    contract = MEDIA_RECIPES[operation]
    endpoint = data.get("endpoint") or contract["endpoint"]
    if operation == "video" and endpoint in (contract["endpoint"], SEEDANCE_FLASH, SEEDANCE_GLOBAL):
        contract = {**contract, "endpoint": endpoint}
    elif operation == "video" and endpoint == MUSE_VIDEO_2:
        contract = {**contract, "endpoint": endpoint, "arguments": {"duration": 5, "aspect_ratio": "16:9"}}
    elif operation == "mesh" and endpoint == contract["endpoint"]:
        pass
    elif operation == "mesh" and endpoint in (MESHY, MESHY_75):
        arguments = {"target_polycount": 30000, "should_remesh": True, "should_texture": True}
        if endpoint == MESHY_75:
            arguments["target_formats"] = ["glb"]
        contract = {**contract, "endpoint": endpoint, "arguments": arguments}
    elif endpoint in MODELS.get(operation, {}):
        defaults = {"duration": "4"} if operation == "video" else {}
        contract = {**contract, "endpoint": endpoint, "arguments": defaults}
    elif catalog and endpoint in catalog.get("categories", {}).get("image-to-video" if operation == "video" else "image-to-3d", ()):
        contract = {**contract, "endpoint": endpoint, "arguments": {}}
    else:
        raise ValueError("Use this recipe's curated endpoint.")
    if operation == "video" and not data.get("prompt", "").strip():
        raise ValueError("Describe the motion before generating a video.")
    return contract


def result_url(output):
    text = output.get("text", [])
    value = text[0] if isinstance(text, list) and len(text) == 1 else None
    if not isinstance(value, str) or "FAL API Error:" in value:
        raise ValueError(str(value or "The provider returned no media URL.")[:1200])
    parsed = urlparse(value.strip())
    if parsed.scheme != "https" or parsed.username or parsed.password or not parsed.hostname or not (
            parsed.hostname == "fal.media" or parsed.hostname.endswith(".fal.media")):
        raise ValueError("The provider did not return an expected Fal media URL.")
    return value.strip()


class ProviderRedirects(HTTPRedirectHandler):
    def redirect_request(self, request, file, code, message, headers, newurl):
        result_url({"text": [newurl]})
        return super().redirect_request(request, file, code, message, headers, newurl)


def download_context():
    bundle = os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE") or certifi.where()
    return ssl.create_default_context(cafile=bundle)


def download(url, target):
    """Save the observed provider output, with bounded size and a temporary file."""
    result_url({"text": [url]})
    temporary = target.with_suffix(target.suffix + ".part")
    count = 0
    try:
        opener = build_opener(ProviderRedirects(), HTTPSHandler(context=download_context()))
        with opener.open(url, timeout=45) as response, temporary.open("wb") as saved:
            result_url({"text": [response.geturl()]})
            while chunk := response.read(1024 * 1024):
                count += len(chunk)
                if count > 512 * 1024 * 1024:
                    raise ValueError("The result exceeds the 512 MB local delivery limit.")
                saved.write(chunk)
        inspect(temporary, target.suffix)
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)


def inspect(path, extension):
    size = path.stat().st_size
    with path.open("rb") as file:
        header = file.read(32)
    if extension == ".glb":
        if len(header) < 20 or struct.unpack("<4sII", header[:12]) != (b"glTF", 2, size):
            raise ValueError("The returned asset is not a valid GLB 2 container.")
        length, kind = struct.unpack("<II", header[12:20])
        if kind != 0x4E4F534A or length > size - 20:
            raise ValueError("The GLB has no valid JSON scene chunk.")
        with path.open("rb") as file:
            file.seek(20)
            scene = json.loads(file.read(length))
        if scene.get("asset", {}).get("version") != "2.0":
            raise ValueError("The GLB scene has no glTF 2.0 asset declaration.")
        return {"container": "glb", "geometry_review": "unverified"}
    if len(header) < 12 or header[4:8] != b"ftyp":
        raise ValueError("The returned asset is not an MP4 container.")
    facts = {"container": "mp4", "playback_review": "unverified", "probe": "unavailable"}
    executable = shutil.which("ffprobe")
    if executable:
        result = subprocess.run([executable, "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)],
                                capture_output=True, text=True, timeout=30, check=True)
        metadata = json.loads(result.stdout)
        video = next((stream for stream in metadata["streams"] if stream["codec_type"] == "video"), None)
        if not video:
            raise ValueError("The MP4 contains no video stream.")
        facts.update(probe="ffprobe", width=video["width"], height=video["height"], codec=video["codec_name"],
                     duration_seconds=float(metadata["format"]["duration"]),
                     has_audio=any(stream["codec_type"] == "audio" for stream in metadata["streams"]))
    else:
        measured = probe_av(path)
        if measured:
            facts.update(measured)
    return facts


def probe_av(path):
    """Use ComfyUI's existing PyAV decoder when an ffprobe executable is absent."""
    try:
        import av
    except ImportError:
        return None
    with av.open(str(path)) as container:
        if not container.streams.video:
            raise ValueError("The MP4 contains no video stream.")
        stream = container.streams.video[0]
        duration = float(stream.duration * stream.time_base) if stream.duration is not None else float(container.duration / av.time_base)
        return {"probe": "pyav", "width": stream.width, "height": stream.height,
                "codec": stream.codec_context.name, "duration_seconds": duration,
                "fps": float(stream.average_rate) if stream.average_rate else None,
                "has_audio": bool(container.streams.audio)}


def delivered_asset(path, contract):
    with path.open("rb") as file:
        digest = hashlib.file_digest(file, "sha256").hexdigest()
    return {"media_type": contract["media_type"], "mime_type": "video/mp4" if path.suffix == ".mp4" else "model/gltf-binary",
            "bytes": path.stat().st_size, "sha256": digest, "observed": inspect(path, path.suffix)}
