"""Scratchpad-owned ComfyUI adapters for its curated Fal models."""

import io
import json
from urllib.request import HTTPSHandler, build_opener

import numpy as np
from PIL import Image
import torch

from studio_media import ProviderRedirects, download_context, result_url
from studio_models import MODELS


IMAGE_OPERATIONS = ("render", "edit", "remove", "background", "upscale", "text_image", "text_image_four", "sketch_render")
INFERENCE_OPERATIONS = (*IMAGE_OPERATIONS, "video", "mesh")
MULTI_IMAGE = MODELS["render"]
MAX_IMAGE_BYTES = 64 * 1024 * 1024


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


def provider_result(client, endpoint, arguments):
    try:
        return client.submit(endpoint, arguments=arguments).get()
    except Exception as error:
        status = getattr(error, "status_code", None)
        suffix = f" (HTTP {status})" if isinstance(status, int) else ""
        raise RuntimeError("Fal could not complete the Scratchpad request" + suffix + ".") from None


def node_classes(credentials):
    from comfy_execution.utils import get_executing_context

    def bound_client():
        context = get_executing_context()
        return credentials.client(context.prompt_id if context else None)

    class ScratchpadFalRender:
        CATEGORY = "Scratchpad"
        FUNCTION = "render"
        RETURN_TYPES = ("IMAGE", "STRING")

        @classmethod
        def INPUT_TYPES(cls):
            endpoints = sorted({model for operation in INFERENCE_OPERATIONS for model in MODELS[operation]})
            return {"required": {"endpoint": (endpoints,), "prompt": ("STRING", {"multiline": True}),
                                 "extra_arguments": ("STRING", {"default": "{}"})},
                    "optional": {"image_1": ("IMAGE",), "image_2": ("IMAGE",),
                                 "seed": ("INT", {"default": -1, "min": -1, "max": 2147483647}),
                                 "aspect_ratio": ("STRING", {"default": "auto"})}}

        @classmethod
        def IS_CHANGED(cls, **inputs):
            return float("nan")

        def render(self, endpoint, prompt, extra_arguments, image_1=None, image_2=None, seed=-1, aspect_ratio="auto"):
            client = bound_client()
            arguments = json.loads(extra_arguments)
            if prompt.strip():
                arguments["prompt"] = prompt
            if seed != -1:
                arguments["seed"] = seed
            if aspect_ratio and aspect_ratio != "auto":
                arguments.setdefault("aspect_ratio", aspect_ratio)
            if image_1 is not None:
                try:
                    first = upload(client, image_1)
                    if endpoint in MULTI_IMAGE:
                        arguments["image_urls"] = [first]
                        if image_2 is not None:
                            arguments["image_urls"].append(upload(client, image_2))
                    else:
                        arguments["image_url"] = first
                except Exception:
                    raise RuntimeError("Scratchpad could not upload an input image to Fal.") from None
            result = provider_result(client, endpoint, arguments)
            if endpoint in MODELS["video"] or endpoint in MODELS["mesh"]:
                asset = result.get("video") or result.get("model_glb") or (result.get("model_urls") or {}).get("glb")
                url = result_url({"text": [(asset or {}).get("url")]})
                return torch.zeros((1, 1, 1, 3)), url
            images = result.get("images") or [result.get("image")]
            tensors = [image_tensor((item or {}).get("url")) for item in images]
            return torch.stack(tensors), ""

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

    return {"ScratchpadFalRender": ScratchpadFalRender, "ScratchpadFalSegment": ScratchpadFalSegment}
