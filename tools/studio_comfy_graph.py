"""Convert ComfyUI API prompt graphs into LiteGraph GUI workflows for Glass Box inspection."""

from __future__ import annotations

from collections import deque


# Exact widget ordering, input slot definitions, and output slot definitions per node class.
NODE_SPECS = {
    "LoadImage": {
        "inputs": [],
        "outputs": [("IMAGE", "IMAGE"), ("MASK", "MASK")],
        "widgets": ["image", "upload"],
        "defaults": {"image": "", "upload": "image"},
        "size": [315, 314],
    },
    "ImageToMask": {
        "inputs": [("image", "IMAGE")],
        "outputs": [("MASK", "MASK")],
        "widgets": ["channel"],
        "defaults": {"channel": "red"},
        "size": [210, 58],
    },
    "MaskToImage": {
        "inputs": [("mask", "MASK")],
        "outputs": [("IMAGE", "IMAGE")],
        "widgets": [],
        "defaults": {},
        "size": [210, 26],
    },
    "InvertMask": {
        "inputs": [("mask", "MASK")],
        "outputs": [("MASK", "MASK")],
        "widgets": [],
        "defaults": {},
        "size": [210, 26],
    },
    "EmptyImage": {
        "inputs": [],
        "outputs": [("IMAGE", "IMAGE")],
        "widgets": ["width", "height", "batch_size", "color"],
        "defaults": {"width": 512, "height": 512, "batch_size": 1, "color": 0},
        "size": [240, 130],
    },
    "ImageScale": {
        "inputs": [("image", "IMAGE")],
        "outputs": [("IMAGE", "IMAGE")],
        "widgets": ["upscale_method", "width", "height", "crop"],
        "defaults": {"upscale_method": "lanczos", "width": 512, "height": 512, "crop": "disabled"},
        "size": [260, 130],
    },
    "ImageCompositeMasked": {
        "inputs": [("destination", "IMAGE"), ("source", "IMAGE"), ("mask", "MASK")],
        "outputs": [("IMAGE", "IMAGE")],
        "widgets": ["x", "y", "resize_source"],
        "defaults": {"x": 0, "y": 0, "resize_source": False},
        "size": [280, 146],
    },
    "JoinImageWithAlpha": {
        "inputs": [("image", "IMAGE"), ("alpha", "MASK")],
        "outputs": [("IMAGE", "IMAGE")],
        "widgets": [],
        "defaults": {},
        "size": [220, 46],
    },
    "Canny": {
        "inputs": [("image", "IMAGE")],
        "outputs": [("IMAGE", "IMAGE")],
        "widgets": ["low_threshold", "high_threshold"],
        "defaults": {"low_threshold": 0.4, "high_threshold": 0.8},
        "size": [240, 82],
    },
    "UpscaleModelLoader": {
        "inputs": [],
        "outputs": [("UPSCALE_MODEL", "UPSCALE_MODEL")],
        "widgets": ["model_name"],
        "defaults": {"model_name": ""},
        "size": [280, 58],
    },
    "ImageUpscaleWithModel": {
        "inputs": [("upscale_model", "UPSCALE_MODEL"), ("image", "IMAGE")],
        "outputs": [("IMAGE", "IMAGE")],
        "widgets": [],
        "defaults": {},
        "size": [240, 46],
    },
    "SaveImage": {
        "inputs": [("images", "IMAGE")],
        "outputs": [],
        "widgets": ["filename_prefix"],
        "defaults": {"filename_prefix": "ComfyUI"},
        "size": [315, 270],
    },
    "PreviewAny": {
        "inputs": [("source", "*")],
        "outputs": [],
        "widgets": [],
        "defaults": {},
        "size": [260, 100],
    },
    "ImageCrop": {
        "inputs": [("image", "IMAGE")],
        "outputs": [("IMAGE", "IMAGE")],
        "widgets": ["width", "height", "x", "y"],
        "defaults": {"width": 512, "height": 512, "x": 0, "y": 0},
        "size": [240, 126],
    },
    "ScratchpadFalRender": {
        "inputs": [("image_1", "IMAGE"), ("image_2", "IMAGE")],
        "outputs": [("IMAGE", "IMAGE"), ("STRING", "STRING")],
        "widgets": ["endpoint", "prompt", "extra_arguments", "seed", "aspect_ratio"],
        "defaults": {"endpoint": "", "prompt": "", "extra_arguments": "{}", "seed": -1, "aspect_ratio": "auto"},
        "size": [340, 220],
    },
    "ScratchpadFalSegment": {
        "inputs": [("image", "IMAGE")],
        "outputs": [("IMAGE", "IMAGE"), ("MASK", "MASK"), ("STRING", "STRING")],
        "widgets": ["endpoint", "prompt", "max_masks", "extra_arguments"],
        "defaults": {"endpoint": "", "prompt": "", "max_masks": 1, "extra_arguments": "{}"},
        "size": [340, 190],
    },
    "ScratchpadLLMPartner": {
        "inputs": [("image", "IMAGE")],
        "outputs": [("STRING", "STRING")],
        "widgets": ["provider", "model", "system_role", "prompt"],
        "defaults": {"provider": "gemini", "model": "gemini-2.5-flash", "system_role": "Prompt Director", "prompt": ""},
        "size": [340, 200],
    },
    "ScratchpadGeminiGenerate": {
        "inputs": [("image_1", "IMAGE")],
        "outputs": [("IMAGE", "IMAGE"), ("STRING", "STRING")],
        "widgets": ["model", "prompt", "aspect_ratio"],
        "defaults": {"model": "gemini-2.5-flash-image", "prompt": "", "aspect_ratio": "auto"},
        "size": [340, 190],
    },
}


def _is_link(value) -> bool:
    return (
        isinstance(value, list)
        and len(value) == 2
        and isinstance(value[0], str)
        and isinstance(value[1], int)
        and not isinstance(value[1], bool)
    )


def _assign_node_ids(api_graph: dict) -> dict[str, int]:
    mapping: dict[str, int] = {}
    used: set[int] = set()
    for key in api_graph:
        if isinstance(key, str) and key.isdigit():
            value = int(key)
            if value > 0 and value not in used:
                mapping[key] = value
                used.add(value)
    next_id = max(used, default=0) + 1
    for key in api_graph:
        if key not in mapping:
            while next_id in used:
                next_id += 1
            mapping[key] = next_id
            used.add(next_id)
            next_id += 1
    return mapping


def _topological_columns(api_graph: dict) -> dict[str, int]:
    deps: dict[str, list[str]] = {key: [] for key in api_graph}
    dependents: dict[str, list[str]] = {key: [] for key in api_graph}
    in_degree: dict[str, int] = {key: 0 for key in api_graph}

    for key, node_data in api_graph.items():
        inputs = (node_data or {}).get("inputs", {})
        seen: set[str] = set()
        for val in inputs.values():
            if _is_link(val) and val[0] in api_graph and val[0] not in seen:
                seen.add(val[0])
                deps[key].append(val[0])
                dependents[val[0]].append(key)
                in_degree[key] += 1

    cols: dict[str, int] = {key: 0 for key in api_graph}
    queue = deque(key for key, deg in in_degree.items() if deg == 0)
    visited: set[str] = set()

    while queue:
        current = queue.popleft()
        visited.add(current)
        for nxt in dependents[current]:
            cols[nxt] = max(cols[nxt], cols[current] + 1)
            in_degree[nxt] -= 1
            if in_degree[nxt] == 0:
                queue.append(nxt)

    # Defensive fallback if a cyclic graph is ever passed.
    for key in api_graph:
        if key not in visited:
            cols[key] = max((cols[d] + 1 for d in deps[key] if d != key), default=0)
    return cols


def _infer_unknown_outputs(api_graph: dict, key: str) -> list[tuple[str, str]]:
    max_slot = -1
    for other_data in api_graph.values():
        for val in (other_data or {}).get("inputs", {}).values():
            if _is_link(val) and val[0] == key:
                max_slot = max(max_slot, val[1])
    if max_slot < 0:
        return []
    return [(f"OUTPUT_{idx}", "*") for idx in range(max_slot + 1)]


def api_graph_to_comfy_gui(api_graph: dict, title: str = "Scratchpad Graph", summary: str = "") -> dict:
    """Convert a ComfyUI API prompt dict into a LiteGraph GUI workflow dict (version 0.4)."""
    api_graph = api_graph or {}
    id_map = _assign_node_ids(api_graph)
    cols = _topological_columns(api_graph)

    # Group keys by column and assign rows deterministically.
    by_col: dict[int, list[str]] = {}
    for key in api_graph:
        by_col.setdefault(cols[key], []).append(key)
    positions: dict[str, tuple[int, int]] = {}
    for col, keys in sorted(by_col.items()):
        keys.sort(key=lambda k: id_map[k])
        for row, key in enumerate(keys):
            positions[key] = (80 + col * 380, 120 + row * 300)

    # Build output slots for every node first so we can look up slot types during link wiring.
    node_outputs: dict[str, list[dict]] = {}
    node_inputs: dict[str, list[dict]] = {}
    node_widgets: dict[str, list] = {}
    node_sizes: dict[str, list[int]] = {}

    for key, raw in api_graph.items():
        class_type = (raw or {}).get("class_type", "UnknownNode")
        api_inputs = (raw or {}).get("inputs", {})
        spec = NODE_SPECS.get(class_type)

        if spec is not None:
            outputs = [
                {"name": name, "type": slot_type, "links": [], "slot_index": idx}
                for idx, (name, slot_type) in enumerate(spec["outputs"])
            ]
            inputs = [
                {"name": name, "type": slot_type, "link": None}
                for name, slot_type in spec["inputs"]
            ]
            known_input_names = {name for name, _ in spec["inputs"]}
            for k, val in api_inputs.items():
                if _is_link(val) and k not in known_input_names:
                    inputs.append({"name": k, "type": "*", "link": None})
            defaults = spec["defaults"]
            widgets = [
                None if _is_link(api_inputs.get(w)) else api_inputs.get(w, defaults.get(w))
                for w in spec["widgets"]
            ]
            size = list(spec["size"])
        else:
            outputs = [
                {"name": name, "type": slot_type, "links": [], "slot_index": idx}
                for idx, (name, slot_type) in enumerate(_infer_unknown_outputs(api_graph, key))
            ]
            inputs = []
            widgets = []
            for k, val in api_inputs.items():
                if _is_link(val):
                    inputs.append({"name": k, "type": "*", "link": None})
                else:
                    widgets.append(val)
            size = [300, max(100, 60 + 28 * max(len(inputs), len(outputs), len(widgets)))]

        node_outputs[key] = outputs
        node_inputs[key] = inputs
        node_widgets[key] = widgets
        node_sizes[key] = size

    # Wire links cleanly.
    links: list[list] = []
    next_link_id = 1
    for to_key, raw in api_graph.items():
        api_inputs = (raw or {}).get("inputs", {})
        slot_by_name = {slot["name"]: idx for idx, slot in enumerate(node_inputs[to_key])}
        for input_name, val in api_inputs.items():
            if not _is_link(val):
                continue
            from_key, from_slot = val
            if from_key not in id_map or input_name not in slot_by_name:
                continue
            to_slot = slot_by_name[input_name]
            from_outputs = node_outputs[from_key]
            while from_slot >= len(from_outputs):
                idx = len(from_outputs)
                from_outputs.append({"name": f"OUTPUT_{idx}", "type": "*", "links": [], "slot_index": idx})
            slot_type = from_outputs[from_slot]["type"]
            if node_inputs[to_key][to_slot]["type"] == "*":
                node_inputs[to_key][to_slot]["type"] = slot_type
            link_id = next_link_id
            next_link_id += 1
            node_inputs[to_key][to_slot]["link"] = link_id
            from_outputs[from_slot]["links"].append(link_id)
            links.append([link_id, id_map[from_key], from_slot, id_map[to_key], to_slot, slot_type])

    nodes: list[dict] = []
    ordered_keys = sorted(api_graph.keys(), key=lambda k: (cols[k], positions[k][1], id_map[k]))
    for order_idx, key in enumerate(ordered_keys, start=1):
        class_type = (api_graph[key] or {}).get("class_type", "UnknownNode")
        x, y = positions[key]
        nodes.append({
            "id": id_map[key],
            "type": class_type,
            "pos": [x, y],
            "size": node_sizes[key],
            "flags": {},
            "order": order_idx,
            "mode": 0,
            "inputs": node_inputs[key],
            "outputs": node_outputs[key],
            "properties": {"Node name for S&R": class_type},
            "widgets_values": node_widgets[key],
        })

    note_id = max(id_map.values(), default=0) + 1
    note_lines = [f"Scratchpad Glass Box · {title}"]
    if summary:
        note_lines.append(summary)
    note_lines.append(
        f"Inputs sit on the left and outputs sit on the right ({len(nodes)} nodes, {len(links)} links). "
        "Edit widgets or swap models here, then Queue Prompt to run directly in ComfyUI."
    )
    note_node = {
        "id": note_id,
        "type": "Note",
        "pos": [80, -100],
        "size": [360, 160],
        "flags": {},
        "order": 0,
        "mode": 0,
        "inputs": [],
        "outputs": [],
        "properties": {"text": ""},
        "widgets_values": ["\n\n".join(note_lines)],
        "color": "#432",
        "bgcolor": "#653",
    }
    all_nodes = [note_node, *nodes]

    min_x = min(n["pos"][0] for n in all_nodes) - 40
    min_y = min(n["pos"][1] for n in all_nodes) - 60
    max_x = max(n["pos"][0] + n["size"][0] for n in all_nodes) + 40
    max_y = max(n["pos"][1] + n["size"][1] for n in all_nodes) + 40

    return {
        "last_node_id": max(n["id"] for n in all_nodes),
        "last_link_id": len(links),
        "nodes": all_nodes,
        "links": links,
        "groups": [
            {
                "id": 1,
                "title": f"Scratchpad Glass Box · {title}",
                "bounding": [min_x, min_y, max_x - min_x, max_y - min_y],
                "color": "#3f789e",
                "font_size": 24,
                "flags": {},
            }
        ],
        "config": {},
        "extra": {"ds": {"scale": 0.85, "offset": [40, 180]}},
        "version": 0.4,
    }
