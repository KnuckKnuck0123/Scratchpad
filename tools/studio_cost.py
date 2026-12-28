"""Studio Canvas estimates based on Fal's published rates checked 2026-12-16."""

import json
import math

from PIL import Image
from studio_models import FLUX_DEV, FLUX_KREA, FLUX_3_FIRST_LAST, FLUX_3_MAX_KEYFRAMES, KREA_3, MUSE_VIDEO_2, NANO_BANANA_3, SCHNELL, SEEDANCE_FLASH, SEEDANCE_GLOBAL, TOPAZ_CREATIVE, VEO_31_FAST_FIRST_LAST, VEO_31_FIRST_LAST, Z_IMAGE


LOCAL_OPERATIONS = {"cutout", "export", "compare", "local_upscale", "local_canny", "local_crop", "local_collage", "local_last_frame", "local_video_join"}


def estimate(graph, input_dir):
    node4 = graph["4"]
    class_type = node4.get("class_type", "")
    inputs = node4["inputs"]

    if class_type == "ScratchpadLLMPartner":
        provider = inputs.get("provider", "gemini")
        model = inputs.get("model", "")
        if provider == "llm" and (model == "ollama-local" or "ollama" in model.lower() or model == "local"):
            return {
                "usd": 0,
                "endpoint": model or "ollama-local",
                "basis": "Free local Ollama",
                "checked": "2026-12-16",
                "source": "https://ollama.com",
                "provider_jobs": 0,
            }
        return {
            "usd": None,
            "endpoint": model or provider,
            "basis": "Billed to your Gemini / LLM API key (token-based)",
            "checked": "2026-12-16",
            "source": "https://ai.google.dev/pricing" if provider == "gemini" else "",
            "provider_jobs": 1,
        }

    if class_type == "ScratchpadGeminiGenerate":
        model = inputs.get("model", "gemini-2.5-flash-image")
        return {
            "usd": None,
            "endpoint": model,
            "basis": "Billed to your Google Gemini API key",
            "checked": "2026-12-16",
            "source": "https://ai.google.dev/pricing",
            "provider_jobs": 1,
        }

    endpoint = inputs["endpoint"]
    settings = json.loads(inputs.get("extra_arguments", "{}"))
    amount, basis = None, "The total depends on provider metering."

    def pixels(node_id):
        with Image.open(input_dir / graph[node_id]["inputs"]["image"]) as image:
            return image.width * image.height

    video_rates = {"bytedance/seedance-2.5/us/image-to-video": 0.2205,
                   SEEDANCE_GLOBAL: 0.2205, SEEDANCE_FLASH: 0.1345}
    image_rates = {SCHNELL: 0.003, Z_IMAGE: 0.005, FLUX_DEV: 0.025, FLUX_KREA: 0.025, KREA_3: 0.025}
    if endpoint in video_rates and settings.get("resolution") == "480p":
        seconds = int(settings["duration"])
        rate = video_rates[endpoint]
        amount = seconds * rate
        basis = f"{seconds}s at Fal's approximate 480p list rate (${rate}/s). Aspect ratio can change the total."
    elif endpoint == MUSE_VIDEO_2:
        seconds = int(settings.get("duration", 5))
        amount = seconds * 0.08
        basis = f"{seconds}s at Fal's Muse Video 2 list rate ($0.08/s, 720p with native audio)."
    elif endpoint in (FLUX_3_MAX_KEYFRAMES, FLUX_3_FIRST_LAST, VEO_31_FIRST_LAST, VEO_31_FAST_FIRST_LAST):
        basis = "Keyframe / First→Last Frame video generation metered per duration & resolution on Fal."
    elif "text-to-video" in endpoint or "reference-to-video" in endpoint:
        basis = "Video generation metered per duration & resolution on Fal."
    elif endpoint == "fal-ai/kling-video/video-to-audio" or "video-to-audio" in endpoint:
        basis = "Synchronized foley and audio generation metered per clip on Fal."
    elif "outpaint" in endpoint or "expand" in endpoint:
        basis = "Canvas expansion / outpaint metered per request or output megapixels on Fal."
    elif "multiple-angles" in endpoint:
        basis = "Multi-angle camera synthesis metered per request on Fal."
    elif "relight" in endpoint:
        basis = "Relighting metered per request on Fal."
    elif endpoint.startswith("speridlabs/idol") or endpoint == "fal-ai/sam-3/3d-objects":
        basis = "3D Gaussian Splat (.ply) generation metered per request on Fal."
    elif "more-detailed-caption" in endpoint or "moondream3-preview/caption" in endpoint:
        basis = "Vision captioning / reverse-prompting metered per image on Fal."
    elif endpoint == "fal-ai/trellis-2":
        resolution = settings.get("resolution")
        amount = {512: 0.25, 1024: 0.30, 1536: 0.35}.get(resolution)
        basis = f"Published Trellis 2 price at {resolution} resolution."
    elif endpoint == "fal-ai/flux-2-pro/edit" and isinstance(settings.get("image_size"), dict):
        size = settings["image_size"]
        output_mp = math.ceil(size["width"] * size["height"] / 1_000_000)
        input_mp = sum(math.ceil(pixels(inputs[key][0]) / 1_000_000)
                       for key in ("image_1", "image_2", "image_3", "image_4") if key in inputs)
        amount = 0.03 + 0.015 * (input_mp + output_mp - 1)
        basis = "First output megapixel plus additional input and output megapixels, rounded up."
    elif endpoint in image_rates and isinstance(settings.get("image_size"), dict):
        size = settings["image_size"]
        count = settings.get("num_images", 1)
        rate = image_rates[endpoint]
        output_mp = size["width"] * size["height"] / 1_000_000
        if endpoint != KREA_3:
            output_mp = math.ceil(output_mp)
        amount = count * output_mp * rate
        unit = "megapixel" if endpoint == KREA_3 else "rounded-up megapixel"
        basis = f"{count} × {size['width']} × {size['height']} output(s) at ${rate} per {unit} per image."
    elif endpoint == "fal-ai/nano-banana-2/edit" and settings.get("resolution") == "1K":
        amount, basis = 0.08, "Published price for one 1K image using the default settings."
    elif endpoint in (NANO_BANANA_3, "google/nano-banana-3/edit"):
        basis = "Token-based pricing. Image and thinking token usage is determined during generation."
    elif endpoint in ("fal-ai/sam-3/image", "fal-ai/sam-3-1/image"):
        amount = 0.005 if endpoint == "fal-ai/sam-3/image" else 0.01
        basis = "Published price for one segmentation request."
    elif endpoint == "fal-ai/birefnet/v2":
        basis = "Compute-time billing. Fal’s model page displays a rounded rate, so a total is unavailable."
    elif endpoint in ("topaz/upscale/image/precision", TOPAZ_CREATIVE):
        output_mp = pixels("1") * settings["upscale_factor"] ** 2 / 1_000_000
        unit = 2 if endpoint == TOPAZ_CREATIVE else 24
        amount = 0.08 * math.ceil(output_mp / unit)
        basis = f"Published price of $0.08 per started {unit} megapixels of output."

    return {"usd": round(amount, 4) if amount is not None else None,
            "endpoint": endpoint, "basis": basis, "checked": "2026-12-16",
            "source": f"https://fal.ai/models/{endpoint}", "provider_jobs": 1}
