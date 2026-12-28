"""Scratchpad-owned ComfyUI adapters for Fal, Google Gemini, and OpenAI-compatible LLM models."""

import base64
import io
import json
from pathlib import Path
import re
from urllib.error import HTTPError, URLError
from urllib.request import HTTPSHandler, Request, build_opener

import numpy as np
from PIL import Image, ImageDraw
import torch
import torch.nn.functional as F

from studio_credentials import NoRedirect
from studio_media import ProviderRedirects, download_context, result_url
from studio_models import GEMINI_IMAGE_MODELS, MODELS


IMAGE_OPERATIONS = (
    "render",
    "edit",
    "remove",
    "background",
    "upscale",
    "text_image",
    "text_image_four",
    "sketch_render",
    "depth",
    "material_id",
    "detect",
    "pbr_text",
    "pbr_extract",
    "multi_ref",
    "outpaint",
    "camera_angle",
    "relight",
)
INFERENCE_OPERATIONS = (*IMAGE_OPERATIONS, "describe_image", "video", "video_edit", "text_video", "ref_video", "video_audio", "mesh", "gsplat")
MULTI_IMAGE = {
    "fal-ai/flux-2-pro/edit",
    "google/nano-banana-3/edit",
    "fal-ai/nano-banana-2/edit",
    "blackforestlabs/flux-3.1/edit-image",
    "blackforestlabs/flux-3.1/fast/edit-image",
    "blackforestlabs/flux-3/edit-image",
    "bytedance/seedream/v5.5/edit",
    "bytedance/seedream/v5/pro/edit",
    "alibaba/qwen-image-3/edit",
    "fal-ai/qwen-image-edit-2511-multiple-angles",
    "fal-ai/flux-2-lora-gallery/multiple-angles",
}
CATALOG_PATH = Path(__file__).resolve().parents[1] / "catalog/fal_endpoint_catalog.json"
MAX_IMAGE_BYTES = 64 * 1024 * 1024


def map_uploaded_images(endpoint, uploaded_urls):
    if not uploaded_urls:
        return {}
    if endpoint in MULTI_IMAGE:
        return {"image_urls": uploaded_urls}
    if endpoint == "fal-ai/hyper3d/rodin/v2.5" or endpoint.endswith("/multi-image-to-3d"):
        return {"image_urls": uploaded_urls}
    if endpoint.endswith("/reference-to-video"):
        return {"image_urls": uploaded_urls}
    if "keyframes-to-video" in endpoint:
        n = len(uploaded_urls)
        if n == 1:
            return {"keyframes": [{"image_url": uploaded_urls[0], "frame_index": 0}]}
        return {
            "keyframes": [
                {"image_url": url, "frame_index": round(120 * i / (n - 1))}
                for i, url in enumerate(uploaded_urls)
            ]
        }
    if "first-last-frame-to-video" in endpoint:
        if "veo" in endpoint:
            mapped = {"first_frame_url": uploaded_urls[0]}
            if len(uploaded_urls) > 1:
                mapped["last_frame_url"] = uploaded_urls[1]
            return mapped
        mapped = {"start_image_url": uploaded_urls[0]}
        if len(uploaded_urls) > 1:
            mapped["end_image_url"] = uploaded_urls[1]
        return mapped
    if endpoint.startswith(("blackforestlabs/flux-3/first-last-frame-to-video", "fal-ai/kling-video/v3/")):
        mapped = {"start_image_url": uploaded_urls[0]}
        if len(uploaded_urls) > 1:
            mapped["end_image_url"] = uploaded_urls[1]
        return mapped
    if endpoint.startswith(("bytedance/seedance-2.0/", "bytedance/seedance-2.5/", "lightricks/ltx-2.5/", "minimax/h3/image-to-video")):
        mapped = {"image_url": uploaded_urls[0]}
        if len(uploaded_urls) > 1:
            mapped["end_image_url"] = uploaded_urls[1]
        return mapped
    if endpoint in {
        "fal-ai/trellis-2", "meshy/v7.1/image-to-3d", "meshy/v7.5/image-to-3d",
        "fal-ai/hyper3d/rodin/v2.5/fast", "topaz/upscale/image/precision",
        "topaz/upscale/image/creative", "bria/increase-resolution",
        "fal-ai/birefnet/v2", "fal-ai/birefnet", "bria/fibo-2/edit",
        "bria/fibo-edit/sketch_to_colored_image",
    } or endpoint.endswith("/image-to-3d") or endpoint.endswith("/image-to-video"):
        return {"image_url": uploaded_urls[0]}
    if len(uploaded_urls) > 1:
        return {"image_url": uploaded_urls[0], "image_urls": uploaded_urls}
    return {"image_url": uploaded_urls[0]}


def _all_catalog_endpoints():
    endpoints = {model for operation in INFERENCE_OPERATIONS for model in MODELS[operation]}
    if CATALOG_PATH.is_file():
        try:
            catalog = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
            for cat in ("text-to-image", "image-to-image", "text-to-video", "image-to-video", "video-to-video", "video-to-audio", "vision", "image-to-3d"):
                endpoints.update(catalog.get("categories", {}).get(cat, ()))
        except (OSError, ValueError):
            pass
    return sorted(endpoints)

SYSTEM_ROLE_PROMPTS = {
    "Prompt Director": (
        "You are an architectural and visual design prompt director. Write concise, vivid, ready-to-render "
        "image generation prompts specifying materiality, lighting, camera framing, and atmosphere."
    ),
    "Architectural Critique": (
        "You are a senior architectural design critic. Give clear, constructive feedback on massing, "
        "proportions, daylighting, material hierarchy, and spatial legibility."
    ),
    "Material Palette": (
        "You are a material and finishes specialist. Propose cohesive palettes with concrete surface finishes, "
        "tones, textures, and detailing suitable for architectural visualization."
    ),
    "Motion Prompt Writer": (
        "You are a cinematography and motion director. Write short, restrained camera and ambient motion prompts "
        "for image-to-video generation without cuts or invented objects."
    ),
}


def _draw_detection_overlay(image_tensor_batch, bboxes):
    pixels = image_tensor_batch[0].cpu().numpy()
    pil_img = Image.fromarray(np.clip(pixels * 255, 0, 255).astype(np.uint8)).convert("RGB")
    w, h = pil_img.size
    draw = ImageDraw.Draw(pil_img)
    palette = ("#ff4d4f", "#22c55e", "#38bdf8", "#f59e0b", "#a855f7", "#ec4899")
    line_width = max(2, min(w, h) // 250)
    for idx, entry in enumerate(bboxes or []):
        if not isinstance(entry, dict):
            continue
        box = entry.get("box")
        if not isinstance(box, (list, tuple)) or len(box) != 4:
            continue
        x1, y1, x2, y2 = (float(v) for v in box)
        if all(0.0 <= v <= 1.0 for v in (x1, y1, x2, y2)):
            x1, x2 = x1 * w, x2 * w
            y1, y2 = y1 * h, y2 * h
        x1, x2 = max(0.0, min(x1, x2)), min(float(w - 1), max(x1, x2))
        y1, y2 = max(0.0, min(y1, y2)), min(float(h - 1), max(y1, y2))
        color = palette[idx % len(palette)]
        draw.rectangle([x1, y1, x2, y2], outline=color, width=line_width)
        label = str(entry.get("label") or "").strip()
        if label:
            tb = draw.textbbox((0, 0), label)
            text_w = max(1, tb[2] - tb[0])
            text_h = max(1, tb[3] - tb[1])
            tag_top = max(0.0, y1 - text_h - 6)
            tag_right = min(float(w - 1), x1 + text_w + 8)
            tag_bottom = min(float(h - 1), tag_top + text_h + 6)
            draw.rectangle([x1, tag_top, tag_right, tag_bottom], fill=color)
            draw.text((x1 + 4, tag_top + 2), label, fill="#ffffff")
    return torch.from_numpy(np.asarray(pil_img, dtype=np.float32) / 255.0).unsqueeze(0)


def image_tensor(url, mode=None):
    url = result_url({"text": [url]})
    opener = build_opener(ProviderRedirects(), HTTPSHandler(context=download_context()))
    with opener.open(url, timeout=45) as response:
        content = response.read(MAX_IMAGE_BYTES + 1)
    if len(content) > MAX_IMAGE_BYTES:
        raise ValueError("Fal returned an image above Scratchpad’s size limit.")
    with Image.open(io.BytesIO(content)) as image:
        if image.width * image.height > 40_000_000:
            raise ValueError("Fal returned an image above Scratchpad’s pixel limit.")
        mode = mode or ("RGBA" if "A" in image.getbands() else "RGB")
        return torch.from_numpy(np.asarray(image.convert(mode), dtype=np.float32) / 255.0)


def upload(client, image):
    pixels = image[0].cpu().numpy()
    buffer = io.BytesIO()
    Image.fromarray(np.clip(pixels * 255, 0, 255).astype(np.uint8)).save(buffer, format="PNG")
    return client.upload(buffer.getvalue(), "image/png", file_name="scratchpad-input.png")


def _sanitize_provider_detail(text):
    cleaned = re.sub(r"https?://\S+", "[url]", str(text or ""))
    cleaned = re.sub(r"(?i)\b(?:key|token|authorization)\b\s*[:=]\s*\S+", "[redacted]", cleaned)
    cleaned = " ".join(cleaned.split())
    return cleaned[:220]


def provider_result(client, endpoint, arguments):
    try:
        return client.submit(endpoint, arguments=arguments).get()
    except Exception as error:
        status = getattr(error, "status_code", None)
        suffix = f" (HTTP {status})" if isinstance(status, int) else ""
        detail = ""
        if isinstance(status, int) and 400 <= status < 500:
            raw_detail = ""
            response = getattr(error, "response", None)
            if response is not None:
                raw_detail = getattr(response, "text", "") or ""
            if not raw_detail:
                raw_detail = str(error)
            detail = _sanitize_provider_detail(raw_detail)
        extra = f": {detail}" if detail else ""
        raise RuntimeError("Fal could not complete the Scratchpad request" + suffix + "." + extra) from None


def _tensor_to_png_b64(image):
    pixels = image[0].cpu().numpy()
    buffer = io.BytesIO()
    Image.fromarray(np.clip(pixels * 255, 0, 255).astype(np.uint8)).save(buffer, format="PNG")
    return base64.b64encode(buffer.getvalue()).decode("ascii")


def _bytes_to_image_tensor(raw):
    with Image.open(io.BytesIO(raw)) as image:
        if image.width * image.height > 40_000_000:
            raise ValueError("Gemini returned an image above Scratchpad's pixel limit.")
        return torch.from_numpy(np.asarray(image.convert("RGB"), dtype=np.float32) / 255.0).unsqueeze(0)


def _post_json(url, payload, headers, timeout=90):
    data = json.dumps(payload).encode("utf-8")
    request = Request(url, data=data, headers={"Content-Type": "application/json", **headers}, method="POST")
    opener = build_opener(NoRedirect(), HTTPSHandler(context=download_context()))
    try:
        with opener.open(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8"))
    except HTTPError as error:
        raise RuntimeError(f"Provider request failed (HTTP {error.code}).") from None
    except (OSError, URLError, ValueError):
        raise RuntimeError("Could not reach the provider endpoint.") from None


def node_classes(credentials, providers=None):
    from comfy_execution.utils import get_executing_context

    def executing_prompt_id():
        context = get_executing_context()
        return context.prompt_id if context else None

    def bound_client():
        return credentials.client(executing_prompt_id())

    class ScratchpadFalRender:
        CATEGORY = "Scratchpad"
        FUNCTION = "render"
        RETURN_TYPES = ("IMAGE", "STRING")

        @classmethod
        def INPUT_TYPES(cls):
            endpoints = _all_catalog_endpoints()
            return {"required": {"endpoint": (endpoints,), "prompt": ("STRING", {"multiline": True}),
                                 "extra_arguments": ("STRING", {"default": "{}"})},
                    "optional": {"image_1": ("IMAGE",), "image_2": ("IMAGE",),
                                 "image_3": ("IMAGE",), "image_4": ("IMAGE",),
                                 "seed": ("INT", {"default": -1, "min": -1, "max": 2147483647}),
                                 "aspect_ratio": ("STRING", {"default": "auto"}),
                                 "video_file": ("STRING", {"default": ""})}}

        @classmethod
        def IS_CHANGED(cls, **inputs):
            return float("nan")

        def render(self, endpoint, prompt, extra_arguments, image_1=None, image_2=None, image_3=None, image_4=None, seed=-1, aspect_ratio="auto", video_file=""):
            client = bound_client()
            arguments = json.loads(extra_arguments)
            if prompt.strip():
                arguments["prompt"] = prompt
            if seed != -1:
                arguments["seed"] = seed
            if aspect_ratio and aspect_ratio != "auto":
                arguments.setdefault("aspect_ratio", aspect_ratio)
            if video_file and str(video_file).strip():
                try:
                    import folder_paths
                    input_root = Path(folder_paths.get_input_directory()).resolve()
                    vpath = (input_root / video_file).resolve()
                    vpath.relative_to(input_root)
                except ImportError:
                    vpath = Path(video_file).resolve()
                if not vpath.is_file() or vpath.suffix.lower() != ".mp4":
                    raise ValueError("Input video clip could not be found.")
                if vpath.stat().st_size > 256 * 1024 * 1024:
                    raise ValueError("Input video exceeds the 256 MB upload limit.")
                try:
                    arguments["video_url"] = client.upload(vpath.read_bytes(), "video/mp4", file_name="scratchpad-input.mp4")
                except Exception:
                    raise RuntimeError("Scratchpad could not upload the input video to Fal.") from None
            imgs = [img for img in (image_1, image_2, image_3, image_4) if img is not None]
            if imgs:
                try:
                    uploaded_urls = [upload(client, img) for img in imgs]
                    arguments.update(map_uploaded_images(endpoint, uploaded_urls))
                except Exception:
                    raise RuntimeError("Scratchpad could not upload an input image to Fal.") from None
            if endpoint == "fal-ai/florence-2-large/open-vocabulary-detection":
                text_input = str(arguments.pop("prompt", "") or "").strip()
                if text_input:
                    arguments["text_input"] = text_input
            elif endpoint == "fal-ai/florence-2-large/object-detection":
                arguments.pop("prompt", None)
            elif endpoint == "fal-ai/kling-video/video-to-audio":
                sfx_prompt = str(arguments.pop("prompt", "") or "").strip()
                if sfx_prompt:
                    arguments["sound_effect_prompt"] = sfx_prompt[:200]
            elif endpoint == "bria/fibo-edit/relight":
                arguments.pop("prompt", None)
            elif endpoint == "fal-ai/image-apps-v2/relighting" and "lighting_style" in arguments:
                arguments.pop("prompt", None)
            elif endpoint.startswith("speridlabs/idol"):
                arguments.pop("prompt", None)
            elif endpoint in MODELS.get("describe_image", {}):
                arguments.pop("prompt", None)
            result = provider_result(client, endpoint, arguments)
            if endpoint in MODELS.get("describe_image", {}):
                caption = result.get("results") if isinstance(result.get("results"), str) else None
                if not caption and isinstance(result.get("output"), str):
                    caption = result.get("output")
                if not caption and isinstance(result.get("caption"), str):
                    caption = result.get("caption")
                caption = (caption or "").strip()
                if not caption:
                    raise ValueError("Fal did not return a text description.")
                return torch.zeros((1, 1, 1, 3)), caption
            if endpoint in MODELS.get("gsplat", {}):
                raw_splat = (
                    result.get("gaussian_splat")
                    or result.get("model_mesh")
                    or result.get("splat")
                    or result.get("ply")
                )
                if isinstance(raw_splat, list) and raw_splat:
                    raw_splat = raw_splat[0]
                asset = raw_splat or result.get("model_glb")
            else:
                asset = result.get("video") or result.get("model_glb") or (result.get("model_urls") or {}).get("glb")
            if asset or any(endpoint in MODELS.get(op, {}) for op in ("video", "video_edit", "text_video", "ref_video", "video_audio", "mesh", "gsplat")):
                url = result_url({"text": [(asset or {}).get("url")]})
                return torch.zeros((1, 1, 1, 3)), url
            results_obj = result.get("results")
            if isinstance(results_obj, dict) and isinstance(results_obj.get("bboxes"), list):
                bboxes = results_obj["bboxes"]
                if image_1 is not None:
                    annotated = _draw_detection_overlay(image_1, bboxes)
                    return annotated, json.dumps({"bboxes": bboxes})
                return torch.zeros((1, 1, 1, 3)), json.dumps({"bboxes": bboxes})
            images = result.get("images")
            if not images:
                images = [
                    item for item in (result.get("image"), result.get("combined_mask"), result.get("mask"))
                    if isinstance(item, dict) and item.get("url")
                ]
            if not images:
                raise ValueError("Fal did not return any output images.")
            tensors = [image_tensor((item or {}).get("url")) for item in images]
            if len(tensors) > 1:
                target_h, target_w, target_c = tensors[0].shape
                aligned = [tensors[0]]
                for tensor in tensors[1:]:
                    if tensor.shape[2] != target_c:
                        if target_c == 3 and tensor.shape[2] == 4:
                            tensor = tensor[..., :3]
                        elif target_c == 4 and tensor.shape[2] == 3:
                            alpha = torch.ones((*tensor.shape[:2], 1), dtype=tensor.dtype, device=tensor.device)
                            tensor = torch.cat([tensor, alpha], dim=2)
                    if tensor.shape[0] != target_h or tensor.shape[1] != target_w:
                        tensor = F.interpolate(
                            tensor.permute(2, 0, 1).unsqueeze(0),
                            size=(target_h, target_w),
                            mode="bilinear",
                            align_corners=False,
                        ).squeeze(0).permute(1, 2, 0)
                    aligned.append(tensor)
                tensors = aligned
            has_map_types = any(isinstance(item, dict) and item.get("map_type") for item in images)
            map_types = [
                (item.get("map_type") if isinstance(item, dict) else None)
                or ("basecolor" if idx == 0 else f"map_{idx + 1}")
                for idx, item in enumerate(images)
            ]
            return torch.stack(tensors), json.dumps({"map_types": map_types}) if has_map_types else ""

    class ScratchpadFalSegment:
        CATEGORY = "Scratchpad"
        FUNCTION = "segment"
        RETURN_TYPES = ("IMAGE", "MASK", "STRING")

        @classmethod
        def INPUT_TYPES(cls):
            return {"required": {"endpoint": (list(MODELS["segment"]),), "image": ("IMAGE",),
                                 "prompt": ("STRING", {"multiline": True}),
                                 "max_masks": ("INT", {"default": 1, "min": 1, "max": 10}),
                                 "extra_arguments": ("STRING", {"default": "{}"})}}

        @classmethod
        def IS_CHANGED(cls, **inputs):
            return float("nan")

        def segment(self, endpoint, image, prompt, max_masks, extra_arguments):
            client = bound_client()
            try:
                url = upload(client, image)
            except Exception:
                raise RuntimeError("Scratchpad could not upload the image for segmentation.") from None
            arguments = {**json.loads(extra_arguments), "image_url": url, "prompt": prompt, "apply_mask": False,
                         "output_format": "png", "return_multiple_masks": max_masks > 1, "max_masks": max_masks,
                         "include_scores": True, "include_boxes": True}
            result = provider_result(client, endpoint, arguments)
            masks = result.get("masks")
            if not masks:
                raise ValueError("Fal did not return a usable selection.")
            tensor = torch.stack([image_tensor(mask["url"], "L") for mask in masks])
            preview = tensor.unsqueeze(-1).expand(-1, -1, -1, 3)
            return preview, tensor, ""

    class ScratchpadLLMPartner:
        CATEGORY = "Scratchpad"
        FUNCTION = "think"
        RETURN_TYPES = ("STRING",)

        @classmethod
        def INPUT_TYPES(cls):
            return {
                "required": {
                    "provider": (["gemini", "llm"],),
                    "model": ("STRING", {"default": "gemini-2.5-flash"}),
                    "system_role": (list(SYSTEM_ROLE_PROMPTS),),
                    "prompt": ("STRING", {"multiline": True}),
                },
                "optional": {
                    "image": ("IMAGE",),
                },
            }

        @classmethod
        def IS_CHANGED(cls, **inputs):
            return float("nan")

        def think(self, provider, model, system_role, prompt, image=None):
            if providers is None:
                raise ValueError("Provider registry is unavailable for ScratchpadLLMPartner.")
            prompt_id = executing_prompt_id()
            system_text = SYSTEM_ROLE_PROMPTS.get(system_role, SYSTEM_ROLE_PROMPTS["Prompt Director"])
            if provider == "gemini":
                key = providers.gemini_key(prompt_id)
                model_id = (model or "gemini-2.5-flash").strip()
                parts = [{"text": prompt}]
                if image is not None:
                    parts.append({"inlineData": {"mimeType": "image/png", "data": _tensor_to_png_b64(image)}})
                body = {
                    "systemInstruction": {"parts": [{"text": system_text}]},
                    "contents": [{"role": "user", "parts": parts}],
                }
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_id}:generateContent"
                payload = _post_json(url, body, {"x-goog-api-key": key})
                candidates = payload.get("candidates") or []
                content_parts = (candidates[0].get("content") or {}).get("parts") or [] if candidates else []
                texts = [part["text"] for part in content_parts if isinstance(part, dict) and isinstance(part.get("text"), str)]
                result = "\n".join(texts).strip()
                if not result:
                    raise RuntimeError("Gemini returned an empty response.")
                return (result,)
            if provider == "llm":
                cfg = providers.llm_config(prompt_id)
                base_url = cfg["base_url"].rstrip("/")
                chosen_model = (
                    model.strip()
                    if model and model.strip() not in ("ollama-local", "openai-compatible")
                    else (cfg.get("model") or ("llama3.2" if cfg.get("source") == "ollama" else "gpt-4o-mini"))
                )
                if image is not None:
                    user_content = [
                        {"type": "text", "text": prompt},
                        {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{_tensor_to_png_b64(image)}"}},
                    ]
                else:
                    user_content = prompt
                body = {
                    "model": chosen_model,
                    "messages": [
                        {"role": "system", "content": system_text},
                        {"role": "user", "content": user_content},
                    ],
                }
                headers = {"Authorization": f"Bearer {cfg['key']}"} if cfg.get("key") else {}
                payload = _post_json(f"{base_url}/chat/completions", body, headers)
                choices = payload.get("choices") or []
                message = (choices[0].get("message") or {}) if choices else {}
                content = message.get("content", "")
                if isinstance(content, list):
                    content = "\n".join(
                        part.get("text", "") for part in content if isinstance(part, dict) and part.get("text")
                    )
                result = str(content).strip()
                if not result:
                    raise RuntimeError("The LLM endpoint returned an empty response.")
                return (result,)
            raise ValueError(f"Unsupported LLM provider: {provider}")

    class ScratchpadGeminiGenerate:
        CATEGORY = "Scratchpad"
        FUNCTION = "generate"
        RETURN_TYPES = ("IMAGE", "STRING")

        @classmethod
        def INPUT_TYPES(cls):
            return {
                "required": {
                    "model": (list(GEMINI_IMAGE_MODELS),),
                    "prompt": ("STRING", {"multiline": True}),
                    "aspect_ratio": ("STRING", {"default": "auto"}),
                },
                "optional": {
                    "image_1": ("IMAGE",),
                },
            }

        @classmethod
        def IS_CHANGED(cls, **inputs):
            return float("nan")

        def generate(self, model, prompt, aspect_ratio="auto", image_1=None):
            if providers is None:
                raise ValueError("Provider registry is unavailable for ScratchpadGeminiGenerate.")
            key = providers.gemini_key(executing_prompt_id())
            parts = [{"text": prompt}]
            if image_1 is not None:
                parts.append({"inlineData": {"mimeType": "image/png", "data": _tensor_to_png_b64(image_1)}})
            gen_config = {"responseModalities": ["TEXT", "IMAGE"]}
            if aspect_ratio and aspect_ratio != "auto":
                gen_config["imageConfig"] = {"aspectRatio": aspect_ratio}
            body = {
                "contents": [{"role": "user", "parts": parts}],
                "generationConfig": gen_config,
            }
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            payload = _post_json(url, body, {"x-goog-api-key": key})
            candidates = payload.get("candidates") or []
            content_parts = (candidates[0].get("content") or {}).get("parts") or [] if candidates else []
            texts = []
            image_tensor_out = None
            for part in content_parts:
                if not isinstance(part, dict):
                    continue
                if isinstance(part.get("text"), str):
                    texts.append(part["text"])
                inline = part.get("inlineData") or part.get("inline_data")
                if image_tensor_out is None and isinstance(inline, dict) and inline.get("data"):
                    raw = base64.b64decode(inline["data"])
                    image_tensor_out = _bytes_to_image_tensor(raw)
            if image_tensor_out is None:
                raise RuntimeError("Gemini did not return an image.")
            return image_tensor_out, "\n".join(texts).strip()

    return {
        "ScratchpadFalRender": ScratchpadFalRender,
        "ScratchpadFalSegment": ScratchpadFalSegment,
        "ScratchpadLLMPartner": ScratchpadLLMPartner,
        "ScratchpadGeminiGenerate": ScratchpadGeminiGenerate,
    }
