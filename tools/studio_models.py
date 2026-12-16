"""Selectable endpoints with request contracts used by Scratchpad."""

SCHNELL = "fal-ai/flux/schnell"
FLUX_DEV = "fal-ai/flux/dev"
FLUX_KREA = "fal-ai/flux/krea"
Z_IMAGE = "fal-ai/z-image/turbo"
KREA_3 = "krea/v3/text-to-image"
NANO_BANANA_3 = "google/nano-banana-3"
SEEDANCE_FLASH = "bytedance/seedance-2.5/flash/image-to-video"
SEEDANCE_GLOBAL = "bytedance/seedance-2.5/image-to-video"
MESHY = "meshy/v7.1/image-to-3d"
MESHY_75 = "meshy/v7.5/image-to-3d"
TOPAZ_CREATIVE = "topaz/upscale/image/creative"

TEXT_BATCH = {SCHNELL: "FLUX.1 Schnell", FLUX_KREA: "FLUX.1 Krea", FLUX_DEV: "FLUX.1 Dev",
              Z_IMAGE: "Z-Image Turbo"}
TEXT_SINGLE = {**TEXT_BATCH, KREA_3: "Krea 3", NANO_BANANA_3: "Nano Banana 3"}
IMAGE_EDIT = {"fal-ai/flux-2-pro/edit": "FLUX.2 Pro", "google/nano-banana-3/edit": "Nano Banana 3",
              "fal-ai/nano-banana-2/edit": "Nano Banana 2"}

MODELS = {
    "text_image": TEXT_SINGLE,
    "text_image_four": TEXT_BATCH,
    **dict.fromkeys(("render_a", "render_b", "render", "sketch_render", "edit", "remove"), IMAGE_EDIT),
    "segment": {"fal-ai/sam-3/image": "SAM 3", "fal-ai/sam-3-1/image": "SAM 3.1"},
    "background": {"fal-ai/birefnet/v2": "BiRefNet V2", "fal-ai/birefnet": "BiRefNet"},
    "video": {"bytedance/seedance-2.5/us/image-to-video": "Seedance 2.5 US",
              SEEDANCE_FLASH: "Seedance 2.5 Flash", SEEDANCE_GLOBAL: "Seedance 2.5 Global"},
    "mesh": {"fal-ai/trellis-2": "Trellis 2", MESHY: "Meshy 7.1", MESHY_75: "Meshy 7.5"},
    "upscale": {"topaz/upscale/image/precision": "Topaz Precision", TOPAZ_CREATIVE: "Topaz Creative"},
}


def available_models(catalog):
    return {
        operation: [{"id": endpoint, "label": label} for endpoint, label in models.items()
                    if endpoint in catalog["models"]]
        for operation, models in MODELS.items()
    }


def validate_model(operation, endpoint):
    if operation in MODELS and endpoint not in MODELS[operation]:
        raise ValueError("Choose a compatible model for this recipe.")


def text_arguments(endpoint, size, count):
    width, height = size
    arguments = {"image_size": {"width": width, "height": height}, "output_format": "png"}
    if endpoint != KREA_3:
        arguments["num_images"] = count
    if endpoint == Z_IMAGE:
        arguments["enable_prompt_expansion"] = False
    if endpoint == NANO_BANANA_3:
        arguments.pop("image_size")
        arguments.update(aspect_ratio="4:3", resolution="1K", thinking_level="minimal")
    return arguments
