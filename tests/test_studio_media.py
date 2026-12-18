"""Offline media tests. Provider submission and asset downloads are replaced with fixtures."""
import json
from pathlib import Path
import struct
import ssl
import sys

import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from studio_media import MEDIA_RECIPES, result_url, inspect, ProviderRedirects
import studio_media
from test_studio_recipes import project_at


def glb_bytes():
    scene = json.dumps({"asset": {"version": "2.0"}, "scenes": [{}], "scene": 0}).encode()
    scene += b" " * ((-len(scene)) % 4)
    return struct.pack("<4sII", b"glTF", 2, len(scene) + 20) + struct.pack("<II", len(scene), 0x4E4F534A) + scene


@pytest.mark.parametrize("operation", ["video", "mesh"])
def test_setup_check_follows_selected_image_and_never_submits_or_writes_job(tmp_path, operation):
    workspace, project = project_at(tmp_path)
    workspace.select(project, "b")
    contract = MEDIA_RECIPES[operation]
    calls = []

    def local_read(route, payload=None):
        calls.append((route, payload))
        assert route == "/object_info/" + contract["node"] and payload is None
        return {contract["node"]: {"input": {"required": {"endpoint": [[contract["endpoint"]]]}}}}

    workspace.api = local_read
    data = {"operation": operation, "endpoint": contract["endpoint"], "input_stage": "selected", "prompt": "Slow motion"}
    checked = workspace.prepare(project, data)
    assert checked["input_stage"] == "b"
    assert checked["input_file"] == "b.png"
    assert checked["submitted"] is False
    assert checked["planned_provider_jobs"] == 1
    assert project["job"] is None and len(calls) == 1
    assert not (workspace.path(project["id"]) / "setup-check.json").exists()
    nodes = checked["graph"]
    assert sum(node["class_type"].startswith("ScratchpadFal") for node in nodes.values()) == 1
    assert nodes["9"]["inputs"]["source"] == ["4", 1]
    assert "image_2" not in nodes["4"]["inputs"]
    if operation == "video":
        arguments = json.loads(nodes["4"]["inputs"]["extra_arguments"])
        assert arguments["duration"] == "4" and arguments["resolution"] == "480p" and arguments["generate_audio"] is False
        assert arguments["aspect_ratio"] == "auto" and arguments["output_format"] == "mp4"
        assert nodes["4"]["inputs"]["seed"] == -1
    else:
        assert nodes["4"]["inputs"]["prompt"] == ""


def test_mesh_preserves_cutout_alpha_by_compositing_before_rgb_upload(tmp_path):
    workspace, project = project_at(tmp_path)
    Image.new("RGBA", (64, 48), (120, 90, 80, 0)).save(workspace.path(project["id"]) / "a.png")
    context = workspace.run_context(project, {"operation": "mesh", "input_stage": "a"})
    graph = workspace.graph(context, {"operation": "mesh", "endpoint": MEDIA_RECIPES["mesh"]["endpoint"]}, "mesh")
    assert graph["4"]["inputs"]["image_1"] == ["7", 0]
    assert graph["5"]["inputs"]["mask"] == ["1", 1]
    assert graph["6"]["inputs"]["color"] == 16777215


def test_invalid_media_requests_stop_before_provider_submission(tmp_path):
    workspace, project = project_at(tmp_path)
    data = {"operation": "video", "endpoint": MEDIA_RECIPES["video"]["endpoint"], "prompt": ""}
    with pytest.raises(ValueError, match="Describe the motion"):
        workspace.graph(project, data, "invalid")
    with pytest.raises(ValueError, match="curated endpoint"):
        workspace.graph(project, {**data, "endpoint": "unknown"}, "invalid")
    project["stages"].append({"id": "movie", "file": "movie.mp4", "operation": "video", "media_type": "video"})
    with pytest.raises(ValueError, match="completed image"):
        workspace.run_context(project, {"operation": "mesh", "input_stage": "movie"})
    with pytest.raises(ValueError, match="completed render"):
        workspace.select(project, "movie")
    with pytest.raises(ValueError, match="no longer available"):
        workspace.graph(project, {"operation": "compare", "stages": ["source", "movie"]}, "invalid")


@pytest.mark.parametrize("url", ["file:///C:/secret", "https://example.com/asset.glb", "https://fal.media.evil.test/a", "https://user:password@fal.media/a"])
def test_media_result_url_and_redirects_reject_non_provider_locations(url):
    with pytest.raises(ValueError, match="expected Fal media"):
        result_url({"text": [url]})
    with pytest.raises(ValueError, match="expected Fal media"):
        ProviderRedirects().redirect_request(None, None, 302, "Found", {}, url)


def test_download_failure_retries_only_saving_completed_media_without_generation(tmp_path, monkeypatch):
    workspace, project = project_at(tmp_path)
    data = {"operation": "mesh", "endpoint": MEDIA_RECIPES["mesh"]["endpoint"], "input_stage": "b", "recipe_id": "mesh-card"}
    calls = []

    def local_api(route, payload=None):
        calls.append(route)
        if route == "/prompt":
            return {"prompt_id": "media-prompt"}
        assert route == "/history/media-prompt"
        return {"media-prompt": {"status": {"status_str": "success"}, "outputs": {"9": {"text": ["https://v3.fal.media/asset.glb"]}}}}

    workspace.api = local_api
    project = workspace.run(project, data)
    count = 0

    def local_download(url, target):
        nonlocal count
        count += 1
        if count == 1:
            raise TimeoutError("Temporary CDN timeout")
        target.write_bytes(glb_bytes())

    monkeypatch.setattr(studio_media, "download", local_download)
    project = workspace.poll(project)
    assert project["job"]["state"] == "save_failed"
    workspace.poll(project)
    assert count == 1  # Polling does not repeatedly download or resubmit.
    with pytest.raises(ValueError, match="active stage"):
        workspace.run(project, data)
    project = workspace.retry_media_save(project)
    assert calls == ["/prompt", "/history/media-prompt"]
    stage = project["stages"][-1]
    assert stage["media_type"] == "mesh" and stage["file"].endswith(".glb")
    assert stage["base_stage"] == "b" and stage["recipe_id"] == "mesh-card"
    assert stage["preview_file"] == "b.png"
    assert stage["observed"]["geometry_review"] == "unverified"
    assert project["job"] is None and len(stage["sha256"]) == 64
    assert workspace.read(project["id"])["stages"][-1] == stage


def test_video_result_is_saved_as_media_with_probe_facts_not_as_placeholder_image(tmp_path, monkeypatch):
    workspace, project = project_at(tmp_path)
    workspace.api = lambda route, payload=None: {"prompt_id": "video-prompt"}
    project = workspace.run(project, {"operation": "video", "endpoint": MEDIA_RECIPES["video"]["endpoint"],
                                      "input_stage": "a", "recipe_id": "video-card", "prompt": "Slow orbit"})
    workspace.api = lambda route: {"video-prompt": {"status": {"status_str": "success"}, "outputs": {"9": {"text": ["https://v3.fal.media/video.mp4"]}}}}
    monkeypatch.setattr(studio_media, "download", lambda url, path: path.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 20))
    monkeypatch.setattr(studio_media.shutil, "which", lambda name: None)
    monkeypatch.setattr(studio_media, "probe_av", lambda path: None)
    result = workspace.poll(project)
    stage = result["stages"][-1]
    assert stage["mime_type"] == "video/mp4" and stage["media_type"] == "video"
    assert stage["observed"]["probe"] == "unavailable"
    assert "duration_seconds" not in stage["observed"]
    assert stage["requested"]["duration"] == "4"
    assert "width" not in stage  # A provider request isn't an observed pixel size.


def test_provider_error_is_not_accepted_as_completed_media(tmp_path):
    workspace, project = project_at(tmp_path)
    project["job"] = {"id": "failed", "operation": "mesh", "prompt_id": "bad"}
    workspace.api = lambda route: {"bad": {"status": {"status_str": "success"}, "outputs": {"9": {"text": ["FAL API Error: provider rejected image"]}}}}
    result = workspace.poll(project)
    assert result["job"] is None and len(result["stages"]) == 2
    assert "provider rejected image" in result["error"]


def test_glb_container_validation_rejects_corrupt_results(tmp_path):
    path = tmp_path / "model.glb"
    path.write_bytes(glb_bytes())
    assert inspect(path, ".glb")["container"] == "glb"
    path.write_bytes(b"<html>download error</html>")
    with pytest.raises(ValueError, match="GLB 2"):
        inspect(path, ".glb")


def test_pyav_fallback_measures_real_clip_without_assuming_requested_duration(tmp_path, monkeypatch):
    av = pytest.importorskip("av")
    path = tmp_path / "local-fixture.mp4"
    with av.open(str(path), "w") as container:
        stream = container.add_stream("mpeg4", rate=8)
        stream.width, stream.height, stream.pix_fmt = 64, 48, "yuv420p"
        for index in range(16):
            frame = av.VideoFrame.from_image(Image.new("RGB", (64, 48), (index * 8, 80, 40)))
            for packet in stream.encode(frame):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)
    monkeypatch.setattr(studio_media.shutil, "which", lambda name: None)
    facts = inspect(path, ".mp4")
    assert facts["probe"] == "pyav"
    assert facts["duration_seconds"] == pytest.approx(2.0)
    assert (facts["width"], facts["height"], facts["fps"]) == (64, 48, 8.0)
    assert facts["has_audio"] is False


def test_media_download_keeps_certificate_and_hostname_verification_enabled():
    context = studio_media.download_context()
    assert context.verify_mode == ssl.CERT_REQUIRED
    assert context.check_hostname is True


def test_cost_review_is_local_and_bound_to_the_selected_graph(tmp_path):
    workspace, project = project_at(tmp_path)
    workspace.select(project, "b")
    request = {"operation": "mesh", "endpoint": MEDIA_RECIPES["mesh"]["endpoint"],
               "input_stage": "selected"}
    calls = []

    def fake_comfy(route, payload=None):
        calls.append((route, payload))
        return {"prompt_id": "local-test"}

    workspace.api = fake_comfy
    quote = workspace.quote(project, request)
    assert quote["usd"] == 0.25
    assert project["job"] is None and calls == []
    with pytest.raises(ValueError, match="fresh cost"):
        workspace.run_reviewed(project, request)
    with pytest.raises(ValueError, match="inputs changed"):
        workspace.run_reviewed(project, {**request, "input_stage": "a", "quote_token": quote["token"]})
    assert calls == []
    quote = workspace.quote(project, request)
    workspace.run_reviewed(project, {**request, "quote_token": quote["token"]})
    assert len(calls) == 1 and calls[0][0] == "/prompt"
    assert calls[0][1]["extra_data"]["edit_workspace"]["usage"]["estimated_cost_usd"] == 0.25
    with pytest.raises(ValueError, match="fresh cost"):
        workspace.run_reviewed(project, {**request, "quote_token": quote["token"]})


def test_muse_video_2_contract_and_cost_estimate(tmp_path):
    from studio_models import MUSE_VIDEO_2
    import studio_cost

    contract = studio_media.media_contract({"operation": "video", "endpoint": MUSE_VIDEO_2, "prompt": "Gentle wave"})
    assert contract["endpoint"] == MUSE_VIDEO_2
    assert contract["arguments"] == {"duration": 5, "aspect_ratio": "16:9"}

    workspace, project = project_at(tmp_path)
    quote = workspace.quote(project, {"operation": "video", "endpoint": MUSE_VIDEO_2, "input_stage": "b", "prompt": "Gentle wave"})
    assert quote["usd"] == pytest.approx(0.40)
    assert "native audio" in quote["basis"]
