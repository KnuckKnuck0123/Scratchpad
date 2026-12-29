#!/usr/bin/env python
"""Fetch and cache public Fal capability metadata for Scratchpad.

Official contract:
https://api.fal.ai/v1/openapi.json (GET /models, operationId=getModels)
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import ssl
import time
from typing import Callable
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT = ROOT / "catalog" / "fal_endpoint_catalog.json"
API_URL = "https://api.fal.ai/v1/models"
SUPPORTED_CATEGORIES = (
    "text-to-image",
    "image-to-image",
    "text-to-video",
    "image-to-video",
    "video-to-video",
    "video-to-audio",
    "audio-to-video",
    "vision",
    "worlds",
    "text-to-3d",
    "image-to-3d",
    "3d-to-3d",
)


class CatalogError(ValueError):
    """Raised when Fal returns data outside the documented models contract."""


def _validate_model(value: object) -> dict:
    if not isinstance(value, dict):
        raise CatalogError("Every model must be an object")
    endpoint_id = value.get("endpoint_id")
    metadata = value.get("metadata")
    if not isinstance(endpoint_id, str) or not endpoint_id.strip():
        raise CatalogError("Every model needs a non-empty endpoint_id")
    if not isinstance(metadata, dict):
        raise CatalogError(f"{endpoint_id}: metadata must be an object")
    for field in ("category", "display_name", "status"):
        if not isinstance(metadata.get(field), str):
            raise CatalogError(f"{endpoint_id}: metadata.{field} must be a string")
    tags = metadata.get("tags", [])
    if not isinstance(tags, list) or not all(isinstance(tag, str) for tag in tags):
        raise CatalogError(f"{endpoint_id}: metadata.tags must be a string list")
    return value


def collect_models(fetch_page: Callable[[str | None], object]) -> list[dict]:
    """Collect all pages through the documented cursor contract."""
    cursor = None
    seen_cursors: set[str] = set()
    by_id: dict[str, dict] = {}
    while True:
        page = fetch_page(cursor)
        if not isinstance(page, dict) or not isinstance(page.get("models"), list):
            raise CatalogError("Fal response models must be a list")
        for raw_model in page["models"]:
            item = _validate_model(raw_model)
            by_id[item["endpoint_id"]] = item
        has_more = page.get("has_more", False)
        if not isinstance(has_more, bool):
            raise CatalogError("Fal response has_more must be a boolean")
        if not has_more:
            break
        next_cursor = page.get("next_cursor")
        if not isinstance(next_cursor, str) or not next_cursor or next_cursor in seen_cursors:
            raise CatalogError("Fal pagination requires a new non-empty next_cursor")
        seen_cursors.add(next_cursor)
        cursor = next_cursor
    return [by_id[key] for key in sorted(by_id, key=str.casefold)]


def _ssl_context():
    bundle = os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE")
    if not bundle:
        try:
            import certifi
            bundle = certifi.where()
        except ImportError:
            bundle = None
    return ssl.create_default_context(cafile=bundle) if bundle else ssl.create_default_context()


def fetch_page(cursor: str | None) -> dict:
    params = {"limit": 100, "status": "active"}
    if cursor:
        params["cursor"] = cursor
    url = f"{API_URL}?{urlencode(params)}"
    for attempt in range(3):
        request = Request(url, headers={"Accept": "application/json"})
        try:
            with urlopen(request, timeout=45, context=_ssl_context()) as response:
                return json.load(response)
        except HTTPError as err:
            if err.code != 429 and not (500 <= err.code < 600):
                raise
            if attempt >= 2:
                raise
            retry_after = err.headers.get("Retry-After") if err.headers else None
            try:
                delay = max(0.5, float(retry_after)) if retry_after else 1.5 * (attempt + 1)
            except ValueError:
                delay = 1.5 * (attempt + 1)
            time.sleep(delay)
    raise CatalogError("Fal catalog request exhausted retries.")


def _is_upscaler(endpoint_id: str, metadata: dict) -> bool:
    haystack = " ".join(
        [endpoint_id, metadata.get("display_name", ""), metadata.get("description", ""), *metadata.get("tags", [])]
    ).casefold()
    return any(token in haystack for token in ("upscale", "upscaler", "super-resolution", "super resolution"))


def _is_depth_analyzer(endpoint_id: str, metadata: dict) -> bool:
    if metadata.get("category") != "image-to-image":
        return False
    return (
        endpoint_id.startswith("fal-ai/image-preprocessors/")
        or endpoint_id.startswith("fal-ai/imageutils/")
    ) and "depth" in endpoint_id.casefold()


def _is_promptable_segmenter(endpoint_id: str, metadata: dict) -> bool:
    if metadata.get("category") != "image-to-image":
        return False
    return endpoint_id in {
        "fal-ai/sam-3/image",
        "fal-ai/sam-3-1/image",
    }


def _is_recognition_analyzer(endpoint_id: str, metadata: dict) -> bool:
    if metadata.get("category") != "image-to-image":
        return False
    return endpoint_id in {
        "fal-ai/florence-2-large/object-detection",
        "fal-ai/florence-2-large/open-vocabulary-detection",
        "fal-ai/florence-2-large/dense-region-caption",
        "fal-ai/florence-2-large/caption-to-phrase-grounding",
        "fal-ai/florence-2-large/ocr-with-region",
        "fal-ai/moondream-next/detection",
    }


def build_catalog(models: list[dict], *, generated_at: str | None = None) -> dict:
    categories = {category: [] for category in SUPPORTED_CATEGORIES}
    records: dict[str, dict] = {}
    image_upscale: list[str] = []
    image_depth: list[str] = []
    image_segmentation: list[str] = []
    image_recognition: list[str] = []
    for raw_model in models:
        item = _validate_model(raw_model)
        endpoint_id = item["endpoint_id"]
        metadata = item["metadata"]
        if metadata["status"] != "active":
            continue
        categories.setdefault(metadata["category"], []).append(endpoint_id)
        if metadata["category"] == "image-to-image" and _is_upscaler(endpoint_id, metadata):
            image_upscale.append(endpoint_id)
        if _is_depth_analyzer(endpoint_id, metadata):
            image_depth.append(endpoint_id)
        if _is_promptable_segmenter(endpoint_id, metadata):
            image_segmentation.append(endpoint_id)
        if _is_recognition_analyzer(endpoint_id, metadata):
            image_recognition.append(endpoint_id)
        records[endpoint_id] = {
            "display_name": metadata["display_name"],
            "category": metadata["category"],
            "status": metadata["status"],
            "date": metadata.get("date"),
            "updated_at": metadata.get("updated_at"),
            "tags": metadata.get("tags", []),
        }
    for endpoints in categories.values():
        endpoints.sort(key=str.casefold)
    timestamp = generated_at or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    return {
        "schema_version": 1,
        "source": API_URL,
        "generated_at": timestamp,
        "categories": categories,
        "roles": {
            "image-upscale": sorted(image_upscale, key=str.casefold),
            "image-depth": sorted(image_depth, key=str.casefold),
            "image-segmentation": sorted(image_segmentation, key=str.casefold),
            "image-recognition": sorted(image_recognition, key=str.casefold),
        },
        "models": {key: records[key] for key in sorted(records, key=str.casefold)},
    }


def write_catalog(path: Path, catalog: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    rendered = json.dumps(catalog, indent=2, ensure_ascii=False) + "\n"
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(rendered, encoding="utf-8")
    temporary.replace(path)
