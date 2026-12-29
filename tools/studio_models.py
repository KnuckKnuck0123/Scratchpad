"""Selectable endpoints with request contracts used by Scratchpad."""

SCHNELL = "fal-ai/flux/schnell"
FLUX_DEV = "fal-ai/flux/dev"
FLUX_KREA = "fal-ai/flux/krea"
Z_IMAGE = "fal-ai/z-image/turbo"
KREA_3 = "krea/v3/text-to-image"
NANO_BANANA_3 = "google/nano-banana-3"
SEEDANCE_FLASH = "bytedance/seedance-2.5/flash/image-to-video"
SEEDANCE_GLOBAL = "bytedance/seedance-2.5/image-to-video"
MUSE_VIDEO_2 = "meta/muse-video-2/image-to-video"
FLUX_3_FIRST_LAST = "blackforestlabs/flux-3/first-last-frame-to-video"
FLUX_3_MAX_KEYFRAMES = "blackforestlabs/flux-3-max/keyframes-to-video"
VEO_31_FIRST_LAST = "fal-ai/veo3.1/first-last-frame-to-video"
VEO_31_FAST_FIRST_LAST = "fal-ai/veo3.1/fast/first-last-frame-to-video"
MESHY = "meshy/v7.1/image-to-3d"
MESHY_75 = "meshy/v7.5/image-to-3d"
TOPAZ_CREATIVE = "topaz/upscale/image/creative"

FLUX_31_T2I = "blackforestlabs/flux-3.1/text-to-image"
FLUX_31_FAST_T2I = "blackforestlabs/flux-3.1/fast/text-to-image"
FLUX_3_T2I = "blackforestlabs/flux-3/text-to-image"
SEEDREAM_55_T2I = "bytedance/seedream/v5.5/text-to-image"
SEEDREAM_5_PRO_T2I = "bytedance/seedream/v5/pro/text-to-image"
QWEN_3_T2I = "alibaba/qwen-image-3/text-to-image"

FLUX_31_EDIT = "blackforestlabs/flux-3.1/edit-image"
FLUX_31_FAST_EDIT = "blackforestlabs/flux-3.1/fast/edit-image"
FLUX_3_EDIT = "blackforestlabs/flux-3/edit-image"
SEEDREAM_55_EDIT = "bytedance/seedream/v5.5/edit"
SEEDREAM_5_PRO_EDIT = "bytedance/seedream/v5/pro/edit"
QWEN_3_EDIT = "alibaba/qwen-image-3/edit"
BRIA_FIBO_2_EDIT = "bria/fibo-2/edit"
BRIA_SKETCH_EDIT = "bria/fibo-edit/sketch_to_colored_image"

TEXT_BATCH = {
    SCHNELL: "FLUX.1 Schnell",
    FLUX_KREA: "FLUX.1 Krea",
    FLUX_DEV: "FLUX.1 Dev",
    Z_IMAGE: "Z-Image Turbo",
    FLUX_31_FAST_T2I: "FLUX 3.1 Fast",
    FLUX_31_T2I: "FLUX 3.1",
    SEEDREAM_55_T2I: "Seedream 5.5",
    QWEN_3_T2I: "Qwen Image 3",
}
TEXT_SINGLE = {
    FLUX_31_T2I: "FLUX 3.1",
    FLUX_31_FAST_T2I: "FLUX 3.1 Fast",
    FLUX_3_T2I: "FLUX 3",
    SEEDREAM_55_T2I: "Seedream 5.5",
    SEEDREAM_5_PRO_T2I: "Seedream 5.0 Pro",
    QWEN_3_T2I: "Qwen Image 3",
    NANO_BANANA_3: "Nano Banana 3",
    KREA_3: "Krea 3",
    SCHNELL: "FLUX.1 Schnell",
    FLUX_DEV: "FLUX.1 Dev",
    FLUX_KREA: "FLUX.1 Krea",
    Z_IMAGE: "Z-Image Turbo",
}
IMAGE_EDIT = {
    FLUX_31_EDIT: "FLUX 3.1 Edit",
    FLUX_31_FAST_EDIT: "FLUX 3.1 Fast Edit",
    FLUX_3_EDIT: "FLUX 3 Edit",
    "fal-ai/flux-2-pro/edit": "FLUX.2 Pro",
    SEEDREAM_55_EDIT: "Seedream 5.5 Edit",
    SEEDREAM_5_PRO_EDIT: "Seedream 5.0 Pro Edit",
    "google/nano-banana-3/edit": "Nano Banana 3",
    "fal-ai/nano-banana-2/edit": "Nano Banana 2",
    QWEN_3_EDIT: "Qwen Image 3 Edit",
    BRIA_FIBO_2_EDIT: "Bria Fibo 2 Edit",
    BRIA_SKETCH_EDIT: "Bria Sketch to Image",
}
GEMINI_IMAGE_MODELS = {
    "gemini-2.5-flash-image": "Gemini 2.5 Flash Image",
    "gemini-2.0-flash-exp-image-generation": "Gemini 2.0 Flash Image",
}
DEPTH_MODELS = {
    "fal-ai/image-preprocessors/depth-anything/v2": "Depth Anything V2",
    "fal-ai/marigold-v2": "Marigold V2 Depth",
    "speridlabs/iris-z": "Iris-Z Depth",
    "fal-ai/imageutils/depth": "MiDaS Depth",
}
MATERIAL_ID_MODELS = {
    "fal-ai/sam2/auto-segment": "SAM 2 Material ID",
    "fal-ai/image-preprocessors/sam": "SAM Auto-Segment",
}
DETECT_MODELS = {
    "fal-ai/florence-2-large/open-vocabulary-detection": "Florence-2 Open Detection",
    "fal-ai/florence-2-large/object-detection": "Florence-2 Object Detection",
}
PBR_TEXT_MODELS = {
    "fal-ai/patina/material": "PATINA PBR Material",
}
PBR_EXTRACT_MODELS = {
    "fal-ai/patina/material/extract": "PATINA PBR Extract",
    "fal-ai/image-apps-v2/texture-transform": "Texture Transform",
}
VIDEO_EDIT = {
    "blackforestlabs/flux-3/extend-video": "FLUX 3 Extend Video",
    "blackforestlabs/flux-3/edit-video": "FLUX 3 Fast Edit Video",
    "alibaba/happy-wan/extend-video": "HappyWan Extend Video",
    "alibaba/happy-wan/edit-video": "HappyWan Edit Video",
    "fal-ai/kling-video/o3/pro/video-to-video/edit": "Kling O3 Edit Video",
    "fal-ai/kling-video/o3/pro/video-to-video/reference": "Kling O3 Ref Video",
    "blackforestlabs/flux-video-upscale": "FLUX Video Upscale",
    "clarityai/crystal-video-upscaler": "Crystal Video Upscaler",
}
MULTI_REF_MODELS = {
    FLUX_31_EDIT: "FLUX 3.1 Multi-Ref",
    FLUX_31_FAST_EDIT: "FLUX 3.1 Fast Multi-Ref",
    FLUX_3_EDIT: "FLUX 3 Multi-Ref",
    "google/nano-banana-3/edit": "Nano Banana 3",
    "fal-ai/nano-banana-2/edit": "Nano Banana 2",
    SEEDREAM_55_EDIT: "Seedream 5.5 Multi-Ref",
    SEEDREAM_5_PRO_EDIT: "Seedream 5.0 Pro",
    "fal-ai/flux-2-pro/edit": "FLUX.2 Pro",
    QWEN_3_EDIT: "Qwen Image 3",
}
OUTPAINT_MODELS = {
    "fal-ai/flux-2-pro/outpaint": "FLUX 2 Pro Outpaint",
    "bria/fibo-edit-1.5/expand": "Bria Expand 1.5",
    "fal-ai/bria/expand": "Bria Expand",
    "fal-ai/image-apps-v2/outpaint": "Image Outpaint",
}
CAMERA_ANGLE_MODELS = {
    "fal-ai/qwen-image-edit-2511-multiple-angles": "Qwen Multi-Angle",
    "fal-ai/flux-2-lora-gallery/multiple-angles": "FLUX 2 Multi-Angle",
}
RELIGHT_MODELS = {
    "fal-ai/image-apps-v2/relighting": "Image Relighting",
    "bria/fibo-edit/relight": "Bria Fibo Relight",
}
TEXT_VIDEO_MODELS = {
    "blackforestlabs/flux-3.1/fast/text-to-video": "FLUX 3.1 Fast Video",
    "blackforestlabs/flux-3.1/text-to-video": "FLUX 3.1 Video",
    "blackforestlabs/flux-3-max/text-to-video": "FLUX 3 Max Video",
    "alibaba/wan-3.0-prime/text-to-video": "Wan 3.0 Prime",
    "alibaba/happy-wan/text-to-video": "HappyWan Video",
}
REF_VIDEO_MODELS = {
    "blackforestlabs/flux-3.1/reference-to-video": "FLUX 3.1 Ref Video",
    "blackforestlabs/flux-3.1/fast/reference-to-video": "FLUX 3.1 Fast Ref Video",
    "bytedance/seedance-2.5/reference-to-video": "Seedance 2.5 Ref Video",
    "bytedance/seedance-2.5/flash/reference-to-video": "Seedance 2.5 Flash Ref Video",
    "alibaba/happy-wan/reference-to-video": "HappyWan Ref Video",
}
VIDEO_AUDIO_MODELS = {
    "fal-ai/kling-video/video-to-audio": "Kling Video-to-Audio",
}
GSPLAT_MODELS = {
    "speridlabs/idol": "Sperid Labs Idol (3DGS)",
    "fal-ai/sam-3/3d-objects": "SAM 3D Objects (3DGS)",
    "speridlabs/idol/max": "Idol Max (3DGS)",
    "speridlabs/idol/max/turbo": "Idol Max Turbo (3DGS)",
}
DESCRIBE_MODELS = {
    "fal-ai/florence-2-large/more-detailed-caption": "Florence-2 Detailed Caption",
    "fal-ai/moondream3-preview/caption": "Moondream 3 Caption",
}
WORLD_MODELS = {
    "robbyant/lingbot-world-2": "Lingbot World 2 (Walkable)",
    "alibaba/abot-world-0": "Abot World 0 (Walkable)",
    "minimax/h3-max/director": "H3 Max Director (Prompt Live)",
    "minimax/h3-max/reference-director": "H3 Max Ref Director (Live)",
}

LLM_MODELS = {
    "gemini-2.5-flash": "Gemini 2.5 Flash (Fast)",
    "gemini-2.5-pro": "Gemini 2.5 Pro",
    "ollama-local": "Local Ollama (Free)",
    "openai-compatible": "OpenAI / OpenRouter",
}
DIRECT_OPERATIONS = {"gemini_render", "llm_partner"}

# Maps each Fal-backed operation to the Fal catalog category whose endpoints can be auto-mapped.
# text_image_four stays strictly on verified multi-image batch models.
OPERATION_CATEGORY = {
    "text_image": "text-to-image",
    "render_a": "image-to-image",
    "render_b": "image-to-image",
    "render": "image-to-image",
    "sketch_render": "image-to-image",
    "edit": "image-to-image",
    "remove": "image-to-image",
    "background": "image-to-image",
    "upscale": "image-to-image",
    "depth": "image-to-image",
    "material_id": "image-to-image",
    "detect": "image-to-image",
    "describe_image": "vision",
    "pbr_text": "text-to-image",
    "pbr_extract": "image-to-image",
    "multi_ref": "image-to-image",
    "outpaint": "image-to-image",
    "camera_angle": "image-to-image",
    "relight": "image-to-image",
    "text_video": "text-to-video",
    "ref_video": "image-to-video",
    "video_audio": "video-to-audio",
    "video": "image-to-video",
    "video_edit": "video-to-video",
    "mesh": "image-to-3d",
    "gsplat": "image-to-3d",
    "fal_world": "worlds",
}

MODELS = {
    "text_image": TEXT_SINGLE,
    "text_image_four": TEXT_BATCH,
    **dict.fromkeys(("render_a", "render_b", "render", "sketch_render", "edit", "remove"), IMAGE_EDIT),
    "segment": {
        "fal-ai/sam-3/image": "SAM 3",
        "fal-ai/sam-3-1/image": "SAM 3.1",
        "google/nano-banana-3/segment": "Nano Banana 3 Segment",
    },
    "background": {"fal-ai/birefnet/v2": "BiRefNet V2", "fal-ai/birefnet": "BiRefNet"},
    "depth": DEPTH_MODELS,
    "material_id": MATERIAL_ID_MODELS,
    "detect": DETECT_MODELS,
    "describe_image": DESCRIBE_MODELS,
    "pbr_text": PBR_TEXT_MODELS,
    "pbr_extract": PBR_EXTRACT_MODELS,
    "multi_ref": MULTI_REF_MODELS,
    "outpaint": OUTPAINT_MODELS,
    "camera_angle": CAMERA_ANGLE_MODELS,
    "relight": RELIGHT_MODELS,
    "text_video": TEXT_VIDEO_MODELS,
    "ref_video": REF_VIDEO_MODELS,
    "video_audio": VIDEO_AUDIO_MODELS,
    "video": {
        "bytedance/seedance-2.5/us/image-to-video": "Seedance 2.5 US",
        MUSE_VIDEO_2: "Muse Video 2 (Audio)",
        SEEDANCE_FLASH: "Seedance 2.5 Flash",
        SEEDANCE_GLOBAL: "Seedance 2.5 Global",
        "alibaba/wan-3.0/image-to-video": "Wan 3.0",
        "alibaba/wan-3.0-prime/image-to-video": "Wan 3.0 Prime",
        "blackforestlabs/flux-3-max/image-to-video": "FLUX 3 Max Video",
        FLUX_3_MAX_KEYFRAMES: "FLUX 3 Max Keyframes",
        "blackforestlabs/flux-3.1/fast/image-to-video": "FLUX 3.1 Fast Video",
        FLUX_3_FIRST_LAST: "FLUX 3 First→Last Frame",
        VEO_31_FIRST_LAST: "Veo 3.1 First→Last",
        VEO_31_FAST_FIRST_LAST: "Veo 3.1 Fast First→Last",
    },
    "video_edit": VIDEO_EDIT,
    "gsplat": GSPLAT_MODELS,
    "fal_world": WORLD_MODELS,
    "mesh": {
        "fal-ai/trellis-2": "Trellis 2",
        MESHY_75: "Meshy 7.5",
        MESHY: "Meshy 7.1",
        "fal-ai/hyper3d/rodin/v2.5": "Hyper3D Rodin 2.5",
        "fal-ai/hyper3d/rodin/v2.5/fast": "Hyper3D Rodin 2.5 Fast",
    },
    "upscale": {
        "topaz/upscale/image/precision": "Topaz Precision",
        TOPAZ_CREATIVE: "Topaz Creative",
        "bria/increase-resolution": "Bria 4× Upscale",
    },
    "gemini_render": GEMINI_IMAGE_MODELS,
    "llm_partner": LLM_MODELS,
}


def available_models(catalog):
    return {
        operation: [{"id": endpoint, "label": label} for endpoint, label in models.items()
                    if operation in DIRECT_OPERATIONS or endpoint in catalog["models"]]
        for operation, models in MODELS.items()
    }


def validate_model(operation, endpoint, catalog=None):
    if operation not in MODELS:
        return
    if endpoint in MODELS[operation]:
        return
    category = OPERATION_CATEGORY.get(operation)
    if catalog and category and endpoint in catalog.get("categories", {}).get(category, ()):
        return
    raise ValueError("Choose a compatible model for this recipe.")


def text_arguments(endpoint, size, count, aspect_ratio="4:3"):
    width, height = size
    if endpoint in (SCHNELL, FLUX_DEV, FLUX_KREA, Z_IMAGE):
        arguments = {"image_size": {"width": width, "height": height}, "output_format": "png", "num_images": count}
        if endpoint == Z_IMAGE:
            arguments["enable_prompt_expansion"] = False
        return arguments
    if endpoint == KREA_3:
        return {"image_size": {"width": width, "height": height}, "output_format": "png"}
    if endpoint == NANO_BANANA_3:
        ratio = aspect_ratio if aspect_ratio and aspect_ratio != "auto" else "4:3"
        return {"output_format": "png", "aspect_ratio": ratio, "resolution": "1K", "thinking_level": "minimal"}
    arguments = {"output_format": "png"}
    if endpoint.startswith(("blackforestlabs/flux-3", "bytedance/seedream", "alibaba/qwen-image-3")):
        arguments["image_size"] = {"width": width, "height": height}
    if count > 1:
        arguments["num_images"] = count
    return arguments
