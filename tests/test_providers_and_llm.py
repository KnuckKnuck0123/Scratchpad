"""Tests for multi-provider BYOK (Fal + Google Gemini), LLM partner, Gemini direct render, and text stage bundles."""

import base64
import io
import json
from pathlib import Path
import sys
from types import SimpleNamespace
from urllib.error import HTTPError, URLError

from PIL import Image
import pytest
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from edit_workspace import Workspace
import scratchpad_nodes
from studio_bundles import export_bundle, import_bundle
import studio_cost
import studio_credentials
from studio_credentials import FalCredentials, ProviderRegistry, verify_gemini_key
import studio_models


class MemoryKeyStore:
    supported = True

    def __init__(self, initial=None):
        self.value = initial

    def read(self):
        return self.value

    def write(self, key):
        self.value = key


def test_verify_gemini_key(monkeypatch):
    with pytest.raises(ValueError, match="Gemini"):
        verify_gemini_key("bad")

    seen = []

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def fake_opener(*handlers):
        def open_req(request, timeout=10):
            seen.append((request.full_url, dict(request.header_items())))
            return FakeResponse()
        return SimpleNamespace(open=open_req)

    monkeypatch.setattr(studio_credentials, "build_opener", fake_opener)
    verify_gemini_key("synthetic-gemini-key-123456")
    assert seen[-1][0] == "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1"
    assert seen[-1][1]["X-goog-api-key"] == "synthetic-gemini-key-123456"

    def reject_opener(*handlers):
        def open_req(request, timeout=10):
            raise HTTPError(request.full_url, 401, "Unauthorized", {}, None)
        return SimpleNamespace(open=open_req)

    monkeypatch.setattr(studio_credentials, "build_opener", reject_opener)
    with pytest.raises(ValueError, match="Gemini rejected"):
        verify_gemini_key("synthetic-gemini-key-123456")


def test_provider_registry_status_isolation_and_per_job_binding(monkeypatch):
    for var in ("FAL_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"):
        monkeypatch.delenv(var, raising=False)

    fal_store = MemoryKeyStore()
    gem_store = MemoryKeyStore()
    registry = ProviderRegistry(
        fal_credentials=FalCredentials(store=fal_store),
        gemini_store=gem_store,
    )

    initial = registry.status()
    assert initial == {
        "supported": True,
        "fal": {"source": "none", "configured": False},
        "gemini": {"source": "none", "configured": False},
    }

    registry.configure_gemini(key="synthetic-gemini-key-123456", verify=False)
    status = registry.status()
    assert status["gemini"] == {"source": "scratchpad", "configured": True}

    assert registry.bind_gemini("job-1")
    assert registry.gemini_key("job-1") == "synthetic-gemini-key-123456"
    with pytest.raises(ValueError, match="cost review"):
        registry.gemini_key("other-job")
    registry.release_gemini("job-1")
    with pytest.raises(ValueError, match="cost review"):
        registry.gemini_key("job-1")

    # Env fallback when store returns None
    gem_store.value = None
    monkeypatch.setenv("GEMINI_API_KEY", "synthetic-gemini-env-key-123456")
    assert registry.status()["gemini"] == {"source": "env", "configured": True}

    # Disconnect sets store to ""
    registry.configure_gemini(disconnect=True)
    assert registry.status()["gemini"]["configured"] is False


def test_available_models_and_cost_estimates_for_gemini():
    empty_catalog = {"models": {}}
    models = studio_models.available_models(empty_catalog)
    assert [m["id"] for m in models["gemini_render"]] == list(studio_models.GEMINI_IMAGE_MODELS)
    assert [m["id"] for m in models["llm_partner"]] == ["gemini-2.5-flash", "gemini-2.5-pro"]

    gemini_llm_est = studio_cost.estimate(
        {"4": {"class_type": "ScratchpadLLMPartner", "inputs": {"provider": "gemini", "model": "gemini-2.5-flash"}}},
        Path("."),
    )
    assert gemini_llm_est["usd"] is None
    assert gemini_llm_est["provider_jobs"] == 1
    assert gemini_llm_est["source"] == "https://ai.google.dev/pricing"

    gemini_img_est = studio_cost.estimate(
        {"4": {"class_type": "ScratchpadGeminiGenerate", "inputs": {"model": "gemini-2.5-flash-image"}}},
        Path("."),
    )
    assert gemini_img_est["usd"] is None
    assert gemini_img_est["source"] == "https://ai.google.dev/pricing"


def test_llm_partner_and_gemini_generate_nodes_with_mock_http(monkeypatch):
    gem_store = MemoryKeyStore("synthetic-gemini-node-key-1234")
    registry = ProviderRegistry(
        fal_credentials=FalCredentials(store=MemoryKeyStore()),
        gemini_store=gem_store,
    )
    registry.bind_gemini("p1")
    monkeypatch.setitem(sys.modules, "comfy_execution.utils", SimpleNamespace(
        get_executing_context=lambda: SimpleNamespace(prompt_id="p1")
    ))

    png_buf = io.BytesIO()
    Image.new("RGB", (8, 6), (40, 120, 200)).save(png_buf, format="PNG")
    png_b64 = base64.b64encode(png_buf.getvalue()).decode("ascii")

    calls = []

    def fake_post(url, payload, headers, timeout=90):
        calls.append((url, payload, headers))
        if "IMAGE" in (payload.get("generationConfig", {}).get("responseModalities") or []):
            return {"candidates": [{"content": {"parts": [
                {"text": "Generated note"},
                {"inlineData": {"mimeType": "image/png", "data": png_b64}},
            ]}}]}
        return {"candidates": [{"content": {"parts": [{"text": "Use warm limestone and cedar louvers."}]}}]}

    monkeypatch.setattr(scratchpad_nodes, "_post_json", fake_post)
    classes = scratchpad_nodes.node_classes(registry.fal, providers=registry)
    img_tensor = torch.zeros((1, 8, 6, 3))

    partner = classes["ScratchpadLLMPartner"]()
    (text_out,) = partner.think("gemini", "gemini-2.5-flash", "Material Palette", "Suggest facade materials", image=img_tensor)
    assert "limestone" in text_out
    assert calls[-1][2]["x-goog-api-key"] == "synthetic-gemini-node-key-1234"

    with pytest.raises(ValueError, match="Unsupported LLM provider"):
        partner.think("llm", "ollama-local", "Architectural Critique", "Critique massing")

    gen = classes["ScratchpadGeminiGenerate"]()
    out_tensor, note = gen.generate("gemini-2.5-flash-image", "Timber pavilion", aspect_ratio="16:9", image_1=img_tensor)
    assert out_tensor.shape == (1, 6, 8, 3)
    assert note == "Generated note"


def test_workspace_llm_partner_gemini_and_text_bundle_roundtrip(tmp_path):
    registry = ProviderRegistry(
        fal_credentials=FalCredentials(store=MemoryKeyStore()),
        gemini_store=MemoryKeyStore("synthetic-gemini-key-123456"),
    )
    workspace = Workspace(tmp_path / "src", "http://127.0.0.1:8188", providers=registry)
    workspace.scoped_prompts_ready = True
    project = workspace.create({"name": "Gemini Studio", "start": "text"})

    # Reject removed Ollama / OpenAI-compatible endpoints & providers
    with pytest.raises(ValueError, match="compatible model"):
        workspace.quote(project, {
            "operation": "llm_partner",
            "endpoint": "ollama-local",
            "prompt": "Write a daylight prompt",
            "input_stage": "none",
        })
    with pytest.raises(ValueError, match="Unsupported LLM provider"):
        workspace.quote(project, {
            "operation": "llm_partner",
            "provider": "llm",
            "endpoint": "gemini-2.5-flash",
            "prompt": "Write a daylight prompt",
            "input_stage": "none",
        })
    with pytest.raises(ValueError, match="Unsupported LLM provider"):
        studio_cost.estimate(
            {"4": {"class_type": "ScratchpadLLMPartner", "inputs": {"provider": "llm", "model": "ollama-local"}}},
            Path("."),
        )
    # Reject exporting legacy saved snapshots that used removed provider
    legacy_stage = "legacy-llm-stage"
    (workspace.path(project["id"]) / f"{legacy_stage}.json").write_text(
        json.dumps({
            "id": legacy_stage,
            "operation": "llm_partner",
            "graph": {
                "4": {"class_type": "ScratchpadLLMPartner", "inputs": {"provider": "llm", "model": "ollama-local"}},
                "9": {"class_type": "PreviewAny", "inputs": {"source": ["4", 0]}},
            },
        }),
        encoding="utf-8",
    )
    project["stages"].append({"id": legacy_stage, "operation": "llm_partner", "media_type": "text", "file": f"{legacy_stage}.txt"})
    with pytest.raises(ValueError, match="removed LLM provider"):
        workspace.export_comfy_graph(project, {"stage_id": legacy_stage})
    project["stages"].pop()

    # input_stage="none" skips LoadImage cleanly
    graph = workspace.graph(project, {
        "operation": "llm_partner",
        "endpoint": "gemini-2.5-flash",
        "prompt": "Write a daylight prompt",
        "input_stage": "none",
    }, "g1")
    assert "1" not in graph
    assert graph["4"]["class_type"] == "ScratchpadLLMPartner"
    assert graph["4"]["inputs"]["provider"] == "gemini"
    assert graph["9"]["class_type"] == "PreviewAny"

    quote = workspace.quote(project, {
        "operation": "llm_partner",
        "endpoint": "gemini-2.5-flash",
        "provider": "gemini",
        "prompt": "Draft a prompt",
        "input_stage": "none",
        "recipe_id": "recipe-11111111-1111-1111-1111-111111111111",
    })
    assert quote["credential_source"] == "scratchpad"

    workspace.api = lambda route, payload=None: {"prompt_id": "pid-gemini"}
    project = workspace.run_reviewed(project, {
        "operation": "llm_partner",
        "endpoint": "gemini-2.5-flash",
        "provider": "gemini",
        "prompt": "Draft a prompt",
        "input_stage": "none",
        "recipe_id": "recipe-11111111-1111-1111-1111-111111111111",
        "quote_token": quote["token"],
    })
    workspace.api = lambda route: {
        "pid-gemini": {
            "status": {"status_str": "success"},
            "outputs": {"9": {"text": ["Board-formed concrete pavilion in morning mist."]}},
        }
    }
    project = workspace.poll(project)
    assert project["job"] is None
    stage = project["stages"][-1]
    assert stage["media_type"] == "text"
    assert stage["file"].endswith(".txt")
    assert "Board-formed concrete" in stage["text"]
    assert (workspace.path(project["id"]) / stage["file"]).read_text(encoding="utf-8") == stage["text"]

    # Round-trip through .scratchpad.zip bundle
    archive = io.BytesIO()
    export_bundle(workspace.path(project["id"]), project, archive)
    dest = Workspace(tmp_path / "dst", "http://127.0.0.1:8188")
    imported = import_bundle(dest.projects, archive)
    assert imported["stages"][0]["media_type"] == "text"
    assert imported["stages"][0]["text"] == stage["text"]
    assert (dest.path(imported["id"]) / stage["file"]).read_text(encoding="utf-8") == stage["text"]


def test_workspace_pre_submit_urlerror_and_unknown_poll_release_bound_key(tmp_path):
    registry = ProviderRegistry(
        fal_credentials=FalCredentials(store=MemoryKeyStore()),
        gemini_store=MemoryKeyStore("synthetic-gemini-key-123456"),
    )
    ws = Workspace(tmp_path / "src", "http://127.0.0.1:8188", providers=registry)
    proj = ws.create({"name": "UrlErr", "start": "text"})
    q = ws.quote(proj, {
        "operation": "llm_partner",
        "endpoint": "gemini-2.5-flash",
        "prompt": "hi",
        "input_stage": "none",
    })
    ws.api = lambda route, payload=None: (_ for _ in ()).throw(URLError("Connection refused"))
    with pytest.raises(URLError):
        ws.run_reviewed(proj, {
            "operation": "llm_partner",
            "endpoint": "gemini-2.5-flash",
            "prompt": "hi",
            "input_stage": "none",
            "quote_token": q["token"],
        })
    assert proj["job"] is None
    assert not registry._gemini_jobs

    # Also verify /prompt URLError -> submission_unknown -> poll with empty queue/history releases key & finishes job
    ws.scoped_prompts_ready = True
    q2 = ws.quote(proj, {
        "operation": "llm_partner",
        "endpoint": "gemini-2.5-flash",
        "prompt": "hi",
        "input_stage": "none",
    })
    with pytest.raises(URLError):
        ws.run_reviewed(proj, {
            "operation": "llm_partner",
            "endpoint": "gemini-2.5-flash",
            "prompt": "hi",
            "input_stage": "none",
            "quote_token": q2["token"],
        })
    assert proj["job"]["state"] == "submission_unknown"
    assert registry._gemini_jobs
    ws.api = lambda route, payload=None: {"queue_running": [], "queue_pending": []} if route == "/queue" else {}
    polled = ws.poll(ws.read(proj["id"]))
    assert polled["job"] is None
    assert "unknown" in polled["error"].lower()
    assert not registry._gemini_jobs
