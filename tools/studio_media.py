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
    "video_edit": {"endpoint": "blackforestlabs/flux-3/extend-video", "node": "ScratchpadFalRender",
                   "extension": ".mp4", "media_type": "video", "arguments": {}},
    "text_video": {"endpoint": "blackforestlabs/flux-3.1/fast/text-to-video", "node": "ScratchpadFalRender",
                   "extension": ".mp4", "media_type": "video", "arguments": {}},
    "ref_video": {"endpoint": "blackforestlabs/flux-3.1/reference-to-video", "node": "ScratchpadFalRender",
                  "extension": ".mp4", "media_type": "video", "arguments": {}},
    "video_audio": {"endpoint": "fal-ai/kling-video/video-to-audio", "node": "ScratchpadFalRender",
                    "extension": ".mp4", "media_type": "video", "arguments": {}},
    "gsplat": {"endpoint": "speridlabs/idol", "node": "ScratchpadFalRender", "extension": ".ply", "media_type": "gsplat",
               "arguments": {}},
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
    elif operation == "video_edit":
        allowed_v2v = (catalog or {}).get("categories", {}).get("video-to-video", ())
        if endpoint not in MODELS.get("video_edit", {}) and endpoint not in allowed_v2v:
            raise ValueError("Use this recipe's curated endpoint.")
        contract = {**contract, "endpoint": endpoint, "arguments": {}}
    elif operation == "text_video":
        allowed_t2v = (catalog or {}).get("categories", {}).get("text-to-video", ())
        if endpoint not in MODELS.get("text_video", {}) and endpoint not in allowed_t2v:
            raise ValueError("Use this recipe's curated endpoint.")
        args = {}
        ratio = data.get("aspect_ratio")
        if ratio and ratio != "auto":
            args["aspect_ratio"] = ratio
        contract = {**contract, "endpoint": endpoint, "arguments": args}
    elif operation == "ref_video":
        allowed_i2v = (catalog or {}).get("categories", {}).get("image-to-video", ())
        if endpoint not in MODELS.get("ref_video", {}) and endpoint not in allowed_i2v:
            raise ValueError("Use this recipe's curated endpoint.")
        args = {}
        ratio = data.get("aspect_ratio")
        if ratio and ratio != "auto":
            args["aspect_ratio"] = ratio
        contract = {**contract, "endpoint": endpoint, "arguments": args}
    elif operation == "video_audio":
        allowed_v2a = (catalog or {}).get("categories", {}).get("video-to-audio", ())
        if endpoint not in MODELS.get("video_audio", {}) and endpoint not in allowed_v2a:
            raise ValueError("Use this recipe's curated endpoint.")
        contract = {**contract, "endpoint": endpoint, "arguments": {}}
    elif operation == "gsplat":
        allowed_3d = (catalog or {}).get("categories", {}).get("image-to-3d", ())
        if endpoint not in MODELS.get("gsplat", {}) and endpoint not in allowed_3d:
            raise ValueError("Use this recipe's curated endpoint.")
        contract = {**contract, "endpoint": endpoint, "arguments": {}}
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
    if operation in ("video", "text_video", "ref_video") and not data.get("prompt", "").strip():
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
    if extension == ".ply":
        with path.open("rb") as file:
            raw_head = file.read(4096)
        if not raw_head.startswith((b"ply\n", b"ply\r\n")) or b"end_header" not in raw_head:
            raise ValueError("The returned asset is not a valid PLY Gaussian splat container.")
        header_text = raw_head.split(b"end_header", 1)[0].decode("ascii", errors="replace")
        fmt = "unknown"
        splat_count = 0
        for line in header_text.splitlines():
            parts = line.strip().split()
            if len(parts) >= 2 and parts[0] == "format":
                fmt = parts[1]
            elif len(parts) >= 3 and parts[0] == "element" and parts[1] == "vertex":
                try:
                    splat_count = int(parts[2])
                except ValueError:
                    splat_count = 0
        return {"container": "ply", "format": fmt, "splat_count": splat_count, "geometry_review": "unverified"}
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
    mime = {".mp4": "video/mp4", ".glb": "model/gltf-binary", ".ply": "application/octet-stream"}.get(
        path.suffix, "application/octet-stream"
    )
    return {"media_type": contract["media_type"], "mime_type": mime,
            "bytes": path.stat().st_size, "sha256": digest, "observed": inspect(path, path.suffix)}


def extract_video_frame(video_path, target_png, position="last", time_seconds=None):
    """Extract the first, final, or timestamped frame from a local MP4 using PyAV cleanly."""
    import av

    pos = "first" if position == "first" else "last"
    chosen = None
    with av.open(str(video_path)) as container:
        if not container.streams.video:
            raise ValueError("The MP4 contains no video stream.")
        stream = container.streams.video[0]
        if time_seconds is not None:
            target_sec = max(0.0, float(time_seconds))
            if stream.time_base:
                try:
                    seek_pts = max(0, int(target_sec / float(stream.time_base)))
                    container.seek(seek_pts, stream=stream, backward=True, any_frame=False)
                except Exception:
                    pass
            for frame in container.decode(video=0):
                chosen = frame
                if frame.time is not None and float(frame.time) >= target_sec:
                    break
            if chosen is None:
                try:
                    container.seek(0, stream=stream, backward=True, any_frame=True)
                except Exception:
                    pass
                for frame in container.decode(video=0):
                    chosen = frame
                    break
        else:
            if pos == "last" and stream.duration and stream.time_base:
                try:
                    seek_target = max(0, int(stream.duration * 0.9))
                    container.seek(seek_target, stream=stream, backward=True, any_frame=False)
                except Exception:
                    pass
            for frame in container.decode(video=0):
                chosen = frame
                if pos == "first":
                    break
            if chosen is None and pos == "last":
                container.seek(0, stream=stream, backward=True, any_frame=True)
                for frame in container.decode(video=0):
                    chosen = frame
    if chosen is None:
        raise ValueError("The MP4 contains no decodable video frames.")
    img = chosen.to_image().convert("RGB")
    img.save(target_png, format="PNG")
    return img.size


def join_videos(video_paths, target_mp4, poster_png=None):
    """Concatenate 2..6 local MP4 clips sequentially using PyAV with uniform resolution and optional audio."""
    from fractions import Fraction
    import av
    import numpy as np
    from PIL import Image

    if not 2 <= len(video_paths) <= 6:
        raise ValueError("Choose between 2 and 6 video clips to join.")

    target_w = None
    target_h = None
    fps_val = 24
    any_audio = False
    for vp in video_paths:
        with av.open(str(vp)) as container:
            if not container.streams.video:
                raise ValueError("Every input clip must contain a video stream.")
            vs = container.streams.video[0]
            if target_w is None:
                raw_w = vs.codec_context.width or 1024
                raw_h = vs.codec_context.height or 576
                target_w = max(2, raw_w - (raw_w % 2))
                target_h = max(2, raw_h - (raw_h % 2))
                if vs.average_rate:
                    try:
                        fps_val = max(12, min(60, round(float(vs.average_rate))))
                    except (TypeError, ValueError, ZeroDivisionError):
                        fps_val = 24
            if container.streams.audio:
                any_audio = True

    target_mp4 = Path(target_mp4)
    temporary = target_mp4.with_suffix(".part.mp4")
    poster_saved = False
    sample_rate = 48000
    try:
        with av.open(str(temporary), mode="w", format="mp4") as out:
            v_stream = out.add_stream("libx264", rate=fps_val)
            v_stream.width = target_w
            v_stream.height = target_h
            v_stream.pix_fmt = "yuv420p"

            a_stream = None
            resampler = None
            if any_audio:
                a_stream = out.add_stream("aac", rate=sample_rate)
                a_stream.layout = "stereo"
                resampler = av.AudioResampler(format="fltp", layout="stereo", rate=sample_rate)

            v_pts = 0
            a_pts = 0
            samples_per_frame = max(1, round(sample_rate / fps_val))

            for vp in video_paths:
                clip_frames = 0
                clip_audio_samples = 0
                with av.open(str(vp)) as src:
                    for frame in src.decode(video=0):
                        img = frame.to_image().convert("RGB")
                        if img.size != (target_w, target_h):
                            img = img.resize((target_w, target_h), Image.Resampling.LANCZOS)
                        if poster_png and not poster_saved:
                            img.save(poster_png, format="PNG")
                            poster_saved = True
                        vf = av.VideoFrame.from_image(img)
                        vf.pts = v_pts
                        vf.time_base = Fraction(1, fps_val)
                        for pkt in v_stream.encode(vf):
                            out.mux(pkt)
                        v_pts += 1
                        clip_frames += 1

                    if a_stream is not None:
                        if src.streams.audio:
                            src.seek(0)
                            for aframe in src.decode(audio=0):
                                for rframe in resampler.resample(aframe):
                                    rframe.pts = a_pts
                                    rframe.time_base = Fraction(1, sample_rate)
                                    a_pts += rframe.samples
                                    clip_audio_samples += rframe.samples
                                    for pkt in a_stream.encode(rframe):
                                        out.mux(pkt)
                        expected_samples = clip_frames * samples_per_frame
                        if clip_audio_samples < expected_samples:
                            remaining = expected_samples - clip_audio_samples
                            while remaining > 0:
                                chunk = min(1024, remaining)
                                silence = av.AudioFrame.from_ndarray(
                                    np.zeros((2, chunk), dtype=np.float32),
                                    format="fltp",
                                    layout="stereo",
                                )
                                silence.sample_rate = sample_rate
                                silence.pts = a_pts
                                silence.time_base = Fraction(1, sample_rate)
                                a_pts += chunk
                                remaining -= chunk
                                for pkt in a_stream.encode(silence):
                                    out.mux(pkt)

            for pkt in v_stream.encode():
                out.mux(pkt)
            if a_stream is not None:
                for pkt in a_stream.encode():
                    out.mux(pkt)
        temporary.replace(target_mp4)
    finally:
        temporary.unlink(missing_ok=True)
    return delivered_asset(target_mp4, {"media_type": "video"})
