"""Tests for multi-provider BYOK, LLM partner, Gemini direct render, and text stage bundles."""

import base64
import io
import json
from pathlib import Path
import sys
from types import SimpleNamespace
from urllib.error import HTTPError

from PIL import Image
import pytest
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from edit_workspace import Workspace
import scratchpad_nodes
from studio_bundles import export_bundle, import_bundle
import studio_cost
import studio_credentials
from studio_credentials import FalCredentials, ProviderRegistry, verify_gemini_key, verify_llm_endpoint
import studio_models


class MemoryKeyStore:
    supported = True

    def __init__(self, initial=None):
        self.value = initial

    def read(self):
        return self.value

    def write(self, key):
        self.value = key


def _png_b64(size=(16, 12), color=100):
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode()


def test_verify_gemini_key_and_llm_endpoint(monkeypatch):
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

    # Reject remote HTTP and remote HTTPS without key
    with pytest.raises(ValueError, match="https"):
        verify_llm_endpoint("http://api.example.com/v1", key="synthetic-llm-key-1234")
    with pytest.raises(ValueError, match="API key"):
        verify_llm_endpoint("https://api.example.com/v1", key=None)

    # Loopback Ollama allowed without key
    verify_llm_endpoint("http://127.0.0.1:11434/v1")
    assert seen[-1][0] == "http://127.0.0.1:11434/v1/models"
    assert "Authorization" not in seen[-1][1]

    # Remote HTTPS sends Bearer key
    verify_llm_endpoint("https://openrouter.ai/api/v1", key="synthetic-openrouter-key-1234")
    assert seen[-1][0] == "https://openrouter.ai/api/v1/models"
    assert seen[-1][1]["Authorization"] == "Bearer synthetic-openrouter-key-1234"

    # 401 surfaces clear error
    def reject_opener(*handlers):
        def open_req(request, timeout=10):
            raise HTTPError(request.full_url, 401, "Unauthorized", {}, None)
        return SimpleNamespace(open=open_req)

    monkeypatch.setattr(studio_credentials, "build_opener", reject_opener)
    with pytest.raises(ValueError, match="Gemini rejected"):
        verify_gemini_key("synthetic-gemini-key-123456")


def test_provider_registry_status_isolation_and_per_job_binding(tmp_path, monkeypatch):
    for var in ("FAL_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY"):
        monkeypatch.delenv(var, raising=False)

    fal_store = MemoryKeyStore()
    gem_store = MemoryKeyStore()
    llm_store = MemoryKeyStore()
    cfg_path = tmp_path / ".scratchpad_providers.json"
    registry = ProviderRegistry(
        fal_credentials=FalCredentials(store=fal_store),
        gemini_store=gem_store,
        llm_store=llm_store,
        config_path=cfg_path,
    )

    initial = registry.status()
    assert initial == {
        "supported": True,
        "fal": {"source": "none", "configured": False},
        "gemini": {"source": "none", "configured": False},
        "llm": {"source": "none", "configured": False, "base_url": "http://127.0.0.1:11434/v1", "model": ""},
    }

    # Configure Gemini & Ollama; ensure no secret hits disk config
    registry.configure_gemini(key="synthetic-gemini-key-123456", verify=False)
    registry.configure_llm(base_url="http://localhost:11434/v1", model="llama3.2", verify=False)
    status = registry.status()
    assert status["gemini"] == {"source": "scratchpad", "configured": True}
    assert status["llm"] == {
        "source": "ollama",
        "configured": True,
        "base_url": "http://localhost:11434/v1",
        "model": "llama3.2",
    }
    assert "synthetic-gemini-key" not in cfg_path.read_text(encoding="utf-8")

    # Per-job bindings
    assert registry.bind_gemini("job-1")
    assert registry.gemini_key("job-1") == "synthetic-gemini-key-123456"
    with pytest.raises(ValueError, match="cost review"):
        registry.gemini_key("other-job")
    registry.release_gemini("job-1")
    with pytest.raises(ValueError, match="cost review"):
        registry.gemini_key("job-1")

    assert registry.bind_llm("job-2")
    assert registry.llm_config("job-2")["source"] == "ollama"
    registry.release_llm("job-2")

    # Env fallback when store returns None
    gem_store.value = None
    monkeypatch.setenv("GEMINI_API_KEY", "synthetic-gemini-env-key-123456")
    assert registry.status()["gemini"] == {"source": "env", "configured": True}

    # Disconnect sets store to "" and clears ollama config
    registry.configure_gemini(disconnect=True)
    registry.configure_llm(disconnect=True)
    after = registry.status()
    assert after["gemini"]["configured"] is False
    assert after["llm"]["configured"] is False


def test_available_models_and_cost_estimates_for_gemini_and_llm():
    empty_catalog = {"models": {}}
    models = studio_models.available_models(empty_catalog)
    assert [m["id"] for m in models["gemini_render"]] == list(studio_models.GEMINI_IMAGE_MODELS)
    assert [m["id"] for m in models["llm_partner"]] == list(studio_models.LLM_MODELS)

    ollama_est = studio_cost.estimate(
        {"4": {"class_type": "ScratchpadLLMPartner", "inputs": {"provider": "llm", "model": "ollama-local"}}},
        Path("."),
    )
    assert ollama_est["usd"] == 0
    assert "Ollama" in ollama_est["basis"]

    gemini_llm_est = studio_cost.estimate(
        {"4": {"class_type": "ScratchpadLLMPartner", "inputs": {"provider": "gemini", "model": "gemini-2.5-flash"}}},
        Path("."),
    )
    assert gemini_llm_est["usd"] is None
    assert gemini_llm_est["provider_jobs"] == 1

    gemini_img_est = studio_cost.estimate(
        {"4": {"class_type": "ScratchpadGeminiGenerate", "inputs": {"model": "gemini-2.5-flash-image"}}},
        Path("."),
    )
    assert gemini_img_est["usd"] is None
    assert gemini_img_est["source"] == "https://ai.google.dev/pricing"


def test_llm_partner_and_gemini_generate_nodes_with_mock_http(monkeypatch):
    gem_store = MemoryKeyStore("synthetic-gemini-node-key-1234")
    llm_store = MemoryKeyStore("synthetic-llm-key-1234")
    registry = ProviderRegistry(
        fal_credentials=FalCredentials(store=MemoryKeyStore()),
        gemini_store=gem_store,
        llm_store=llm_store,
    )
    registry.configure_llm(base_url="https://api.example.com/v1", model="gpt-4o-mini", key="synthetic-llm-key-1234", verify=False)
    registry.bind_gemini("p1")
    registry.bind_llm("p1")
    monkeypatch.setitem(sys.modules, "comfy_execution.utils", SimpleNamespace(
        get_executing_context=lambda: SimpleNamespace(prompt_id="p1")
    ))

    png_buf = io.BytesIO()
    Image.new("RGB", (8, 6), (40, 120, 200)).save(png_buf, format="PNG")
    png_b64 = base64.b64encode(png_buf.getvalue()).decode("ascii")

    calls = []

    def fake_post(url, payload, headers, timeout=90):
        calls.append((url, payload, headers))
        if "generativelanguage.googleapis.com" in url:
            if "IMAGE" in (payload.get("generationConfig", {}).get("responseModalities") or []):
                return {"candidates": [{"content": {"parts": [
                    {"text": "Generated note"},
                    {"inlineData": {"mimeType": "image/png", "data": png_b64}},
                ]}}]}
            return {"candidates": [{"content": {"parts": [{"text": "Use warm limestone and cedar louvers."}]}}]}
        return {"choices": [{"message": {"content": "Local/remote LLM critique response"}}]}

    monkeypatch.setattr(scratchpad_nodes, "_post_json", fake_post)
    classes = scratchpad_nodes.node_classes(registry.fal, providers=registry)
    img_tensor = torch.zeros((1, 8, 6, 3))

    # 1. Gemini LLM partner with image
    partner = classes["ScratchpadLLMPartner"]()
    (text_out,) = partner.think("gemini", "gemini-2.5-flash", "Material Palette", "Suggest facade materials", image=img_tensor)
    assert "limestone" in text_out
    assert calls[-1][2]["x-goog-api-key"] == "synthetic-gemini-node-key-1234"

    # 2. OpenAI-compatible LLM partner without image
    (llm_out,) = partner.think("llm", "openai-compatible", "Architectural Critique", "Critique massing")
    assert llm_out == "Local/remote LLM critique response"
    assert calls[-1][0] == "https://api.example.com/v1/chat/completions"
    assert calls[-1][2]["Authorization"] == "Bearer synthetic-llm-key-1234"

    # 3. Gemini direct image generation
    gen = classes["ScratchpadGeminiGenerate"]()
    out_tensor, note = gen.generate("gemini-2.5-flash-image", "Timber pavilion", aspect_ratio="16:9", image_1=img_tensor)
    assert out_tensor.shape == (1, 6, 8, 3)
    assert note == "Generated note"


def test_workspace_llm_partner_ollama_and_text_bundle_roundtrip(tmp_path):
    registry = ProviderRegistry(
        fal_credentials=FalCredentials(store=MemoryKeyStore()),
        gemini_store=MemoryKeyStore("synthetic-gemini-key-123456"),
        llm_store=MemoryKeyStore(),
        config_path=tmp_path / ".scratchpad_providers.json",
    )
    registry.configure_llm(base_url="http://127.0.0.1:11434/v1", model="llama3.2", verify=False)
    workspace = Workspace(tmp_path / "src", "http://127.0.0.1:8188", providers=registry)
    workspace.scoped_prompts_ready = True
    project = workspace.create({"name": "LLM Studio", "start": "text"})

    # input_stage="none" skips LoadImage cleanly
    graph = workspace.graph(project, {
        "operation": "llm_partner",
        "endpoint": "ollama-local",
        "prompt": "Write a daylight prompt",
        "input_stage": "none",
    }, "g1")
    assert "1" not in graph
    assert graph["4"]["class_type"] == "ScratchpadLLMPartner"
    assert graph["9"]["class_type"] == "PreviewAny"

    # Free Ollama runs via run_reviewed without requiring quote_token
    workspace.api = lambda route, payload=None: {"prompt_id": "pid-ollama"}
    project = workspace.run_reviewed(project, {
        "operation": "llm_partner",
        "endpoint": "ollama-local",
        "provider": "llm",
        "prompt": "Draft a prompt",
        "input_stage": "none",
        "recipe_id": "recipe-11111111-1111-1111-1111-111111111111",
    })
    workspace.api = lambda route: {
        "pid-ollama": {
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
