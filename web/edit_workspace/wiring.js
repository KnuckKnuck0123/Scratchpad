/* Freeform wiring, wire disconnect, canvas undo/redo, and topological auto-layout. */
const MAX_CANVAS_UNDO = 25;
let canvasUndoStack = [];
let canvasRedoStack = [];
let selectedWire = null;
let wireDrag = null;
let lastHoverWireKey = null;

window.syncWireHighlights = function syncWireHighlights(hoverNodeKey) {
  if (hoverNodeKey !== undefined) lastHoverWireKey = hoverNodeKey || null;
  const activeKey = lastHoverWireKey || (typeof selectedCardId !== "undefined" ? selectedCardId : null);
  const runningKeys = typeof window.activeRunningCardIds === "function" ? window.activeRunningCardIds() : new Set();
  const paths = document.querySelectorAll("#connections path");
  for (const path of paths) {
    const fromKey = path.dataset.fromNode || "";
    const toKey = path.dataset.toNode || "";
    const isConnected = !!activeKey && (fromKey === activeKey || toKey === activeKey);
    const isRunning = runningKeys.has(toKey);
    path.classList.toggle("wire-connected", isConnected);
    path.classList.toggle("wire-running", isRunning);
  }
};

window.closeQuickSpawnMenu = function closeQuickSpawnMenu() {
  const menu = $("quick-spawn-menu");
  if (menu) menu.hidden = true;
};

window.closeCardContextMenu = function closeCardContextMenu() {
  const menu = $("card-context-menu");
  if (menu) menu.hidden = true;
};

function buildStageObjForNode(nodeEl) {
  const key = nodeEl?.dataset?.node;
  if (!key || !project) return null;
  const fromRecipe = project.canvas?.recipes?.find((r) => r.id === key);
  const fromDef = fromRecipe && recipeDefinitions.find((d) => d.id === fromRecipe.type);
  const isTextSource = fromDef?.operation === "llm_partner" || fromDef?.operation === "prompt_node" || fromDef?.operation === "describe_image";
  const isVideoSource = fromDef?.media_type === "video";
  const resolved = resolveWireOutputRef({ fromKey: key, fromRecipe, isTextSource, isVideoSource });
  if (resolved.error) return { error: resolved.error };
  if (isTextSource) {
    return { stageObj: { id: "recipe:" + key, recipe_id: key, media_type: "text", width: project.width, height: project.height } };
  }
  if (resolved.ref === "source") {
    return { stageObj: { id: "source", width: project.width, height: project.height } };
  }
  if (resolved.ref === "selected") {
    return { stageObj: project.stages.find((s) => s.id === project.active_base) || { id: "source", width: project.width, height: project.height } };
  }
  if (resolved.stage) return { stageObj: resolved.stage };
  return { stageObj: { id: resolved.ref, recipe_id: key, width: project.width, height: project.height, ...(isVideoSource ? { media_type: "video" } : {}) } };
}

window.openCardContextMenu = function openCardContextMenu(nodeEl, clientX, clientY) {
  const menu = $("card-context-menu");
  if (!menu || !nodeEl || !project) return;
  window.closeQuickSpawnMenu();
  const key = nodeEl.dataset.node;
  const recipe = project.canvas?.recipes?.find((r) => r.id === key);
  const def = recipe && recipeDefinitions.find((d) => d.id === recipe.type);

  const items = [];
  if (recipe && def) {
    const stage = typeof window.selectedStageForRecipe === "function" ? window.selectedStageForRecipe(recipe.id) : null;
    items.push({ label: "Inspect parameters", icon: "sliders", run: () => openInspector(recipe.id) });
    if (!["sticky_note", "section_frame"].includes(def.operation)) {
      items.push({
        label: recipe.hero ? "Restore 1× size" : "Expand 2× Hero size",
        icon: recipe.hero ? "minimize2" : "maximize2",
        run: guarded(async () => {
          recipe.hero = !recipe.hero;
          render();
          await saveCanvas();
        }),
      });
    }
    items.push({
      label: "Branch from output…",
      icon: "plus",
      run: () => {
        const res = buildStageObjForNode(nodeEl);
        if (res?.error) { fail(new Error(res.error)); return; }
        window.openQuickSpawnMenu(res?.stageObj || null, { x: nodeEl.offsetLeft + nodeEl.offsetWidth + 72, y: nodeEl.offsetTop }, clientX, clientY);
      },
    });
    items.push({ label: "Duplicate card", icon: "copy", run: guarded(() => duplicateRecipe(recipe)) });
    if (!["image_node", "prompt_node", "sticky_note", "section_frame", "wipe_compare"].includes(def.operation)) {
      const hasUp = [recipe.input, ...(Array.isArray(recipe.inputs) ? recipe.inputs : []), recipe.reference_source, recipe.prompt_source]
        .some((v) => typeof v === "string" && v.startsWith("recipe:"));
      if (hasUp && typeof window.runChainToCard === "function") {
        items.push({ label: "Run Chain to Here", icon: "sparkles", run: guarded(() => window.runChainToCard(recipe.id)) });
      }
    }
    if (stage?.file && (stage.media_type || "image") === "image" && !def.text_only) {
      const descDef = recipeDefinitions.find((d) => d.id === "describe-image" || d.operation === "describe_image");
      if (descDef) {
        items.push({
          label: "Describe Image → Prompt",
          icon: "sparkles",
          run: guarded(async () => {
            const dropPos = { x: nodeEl.offsetLeft + nodeEl.offsetWidth + 72, y: nodeEl.offsetTop };
            const created = await addRecipe(descDef, stage, dropPos);
            if (created && typeof selectCard === "function") selectCard(created.id);
          }),
        });
      }
    }
    if (stage?.file && stage.media_type === "video") {
      const lastFrameDef = recipeDefinitions.find((d) => d.id === "last-frame" || d.operation === "local_last_frame");
      if (lastFrameDef) {
        items.push({
          label: "Extract Last Frame (Free)",
          icon: "crop",
          run: guarded(async () => {
            const dropPos = { x: nodeEl.offsetLeft + nodeEl.offsetWidth + 72, y: nodeEl.offsetTop };
            const created = await addRecipe(lastFrameDef, stage, dropPos);
            if (created) {
              created.frame_position = "last";
              render();
              await saveCanvas();
              await submitRun(buildRecipeRequest(created, lastFrameDef));
            }
          }),
        });
      }
    }
    if (stage?.file && (stage.media_type || "image") === "image" && !def.text_only && typeof window.copyImageToClipboard === "function") {
      items.push({ label: "Copy image to clipboard", icon: "clipboard", run: guarded(() => window.copyImageToClipboard(media(stage.file))) });
    }
    items.push({
      label: "Open in ComfyUI (Glass Box)",
      icon: "comfy",
      run: guarded(() => openInComfy({ ...buildRecipeRequest(recipe, def), ...(stage ? { stage_id: stage.id } : {}) })),
    });
    items.push({ label: "Delete card", icon: "trash", danger: true, sepBefore: true, run: guarded(() => removeRecipe(recipe.id)) });
  } else {
    items.push({
      label: "Branch from output…",
      icon: "plus",
      run: () => {
        const res = buildStageObjForNode(nodeEl);
        if (res?.error) { fail(new Error(res.error)); return; }
        window.openQuickSpawnMenu(res?.stageObj || null, { x: nodeEl.offsetLeft + nodeEl.offsetWidth + 72, y: nodeEl.offsetTop }, clientX, clientY);
      },
    });
    if (["a", "b", "edit", "export"].includes(key)) {
      const comfyBtn = nodeEl.querySelector(".open-comfy-btn");
      if (comfyBtn) items.push({ label: "Open in ComfyUI (Glass Box)", icon: "comfy", run: () => comfyBtn.click() });
    }
  }

  menu.replaceChildren();
  for (const spec of items) {
    if (spec.sepBefore) {
      const sep = document.createElement("div");
      sep.className = "ctx-sep";
      menu.append(sep);
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ctx-item" + (spec.danger ? " is-danger" : "");
    btn.setAttribute("role", "menuitem");
    if (typeof uiIcon === "function" && spec.icon) btn.append(uiIcon(spec.icon, 13));
    const span = document.createElement("span");
    span.textContent = spec.label;
    btn.append(span);
    btn.onclick = (event) => {
      event.stopPropagation();
      window.closeCardContextMenu();
      spec.run();
    };
    menu.append(btn);
  }

  menu.hidden = false;
  const vpRect = viewport.getBoundingClientRect();
  const mw = menu.offsetWidth || 232;
  const mh = menu.offsetHeight || 200;
  const x = Math.max(12, Math.min(vpRect.width - mw - 12, clientX - vpRect.left));
  const y = Math.max(12, Math.min(vpRect.height - mh - 76, clientY - vpRect.top));
  menu.style.left = x + "px";
  menu.style.top = y + "px";
};

window.openQuickSpawnMenu = function openQuickSpawnMenu(stageObj, dropBoardPos, clientX, clientY) {
  const menu = $("quick-spawn-menu");
  if (!menu || !project || !Array.isArray(recipeDefinitions) || !recipeDefinitions.length) {
    if (typeof openRecipeLibrary === "function") openRecipeLibrary(stageObj, dropBoardPos);
    return;
  }
  const isTextLink = stageObj?.media_type === "text";
  const isVideoLink = stageObj?.media_type === "video";
  const sourceLabel = isTextLink
    ? "Prompt"
    : isVideoLink
      ? "Video"
      : !stageObj
        ? ""
        : stageObj.id === "source"
          ? "Source"
          : (typeof stageLabel === "function" ? stageLabel(stageObj) : "Output");

  const specs = isTextLink
    ? [
        { label: "Generate Image", id: "text-image", op: "text_image", dot: "dot-visualize" },
        { label: "Image from Refs", id: "multi-ref", op: "multi_ref", dot: "dot-visualize" },
        { label: "Text to Video", id: "text-video", op: "text_video", dot: "dot-media" },
        { label: "Sketch to Render", id: "sketch-render", op: "sketch_render", dot: "dot-visualize" },
        { label: "Image Edit", id: "image-edit", op: "render", dot: "dot-edit" },
        { label: "Muse Video 2 (Audio)", op: "video", endpoint: "meta/muse-video-2/image-to-video", dot: "dot-media" },
      ]
    : isVideoLink
      ? [
          { label: "Add Sound / Foley", id: "video-audio", op: "video_audio", dot: "dot-media" },
          { label: "Extend / Edit Video", id: "video-edit", op: "video_edit", dot: "dot-media" },
          { label: "Extract Last Frame (Free)", id: "last-frame", op: "local_last_frame", dot: "dot-free" },
          { label: "Join Video Clips (Free)", id: "video-join", op: "local_video_join", dot: "dot-free" },
          { label: "FLUX Video Upscale", id: "video-edit", op: "video_edit", endpoint: "blackforestlabs/flux-video-upscale", dot: "dot-media" },
          { label: "Kling O3 Edit Video", id: "video-edit", op: "video_edit", endpoint: "fal-ai/kling-video/o3/pro/video-to-video/edit", dot: "dot-media" },
        ]
      : [
        { label: "Image from Refs", id: "multi-ref", op: "multi_ref", dot: "dot-visualize" },
        { label: "Image Edit", id: "image-edit", op: "render", dot: "dot-edit" },
        { label: "Change Angle", id: "camera-angle", op: "camera_angle", dot: "dot-visualize" },
        { label: "Expand / Outpaint", id: "outpaint", op: "outpaint", dot: "dot-edit" },
        { label: "Relight", id: "relight", op: "relight", dot: "dot-edit" },
        { label: "Collage / Moodboard", id: "collage-node", op: "local_collage", dot: "dot-free" },
        { label: "Describe Image", id: "describe-image", op: "describe_image", dot: "dot-think" },
        { label: "Sketch to Render", op: "sketch_render", dot: "dot-visualize" },
        { label: "Muse Video 2 (Audio)", op: "video", endpoint: "meta/muse-video-2/image-to-video", dot: "dot-media" },
        { label: "Ref to Video", id: "ref-video", op: "ref_video", dot: "dot-media" },
        { label: "Text to Video", id: "text-video", op: "text_video", dot: "dot-media" },
        { label: "Image to 3D", op: "mesh", dot: "dot-media" },
        { label: "Image to 3D Splat", id: "gsplat", op: "gsplat", dot: "dot-media" },
        { label: "Explore World (Live)", id: "fal-world", op: "fal_world", dot: "dot-media" },
        { label: "Crop / Detail", id: "crop-node", op: "local_crop", dot: "dot-free" },
        { label: "Wipe Compare", id: "wipe-compare", op: "wipe_compare", dot: "dot-free" },
      ];

  menu.replaceChildren();
  const header = document.createElement("div");
  header.className = "quick-spawn-header";
  header.textContent = sourceLabel ? "Branch from " + sourceLabel : "Spawn Node";
  menu.append(header);

  const grid = document.createElement("div");
  grid.className = "quick-spawn-grid";
  for (const spec of specs) {
    const def = spec.id
      ? recipeDefinitions.find(r => r.id === spec.id)
      : (recipeDefinitions.find(r => r.operation === spec.op && !r.advanced) ||
         recipeDefinitions.find(r => r.operation === spec.op));
    if (!def) continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "quick-spawn-item";
    btn.setAttribute("role", "menuitem");
    const dot = document.createElement("span");
    dot.className = "node-dot " + (spec.dot || "dot-visualize");
    dot.setAttribute("aria-hidden", "true");
    const txt = document.createElement("span");
    txt.textContent = spec.label;
    btn.append(dot, txt);
    btn.onclick = guarded(async (event) => {
      event.stopPropagation();
      window.closeQuickSpawnMenu();
      const created = await addRecipe(def, stageObj, dropBoardPos);
      if (created && spec.endpoint) {
        created.endpoint = spec.endpoint;
        renderRecipeCards();
        await saveCanvas();
      }
      if (created && typeof selectCard === "function") selectCard(created.id);
    });
    grid.append(btn);
  }
  menu.append(grid);

  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "quick-spawn-all";
  allBtn.textContent = "All nodes…";
  allBtn.onclick = (event) => {
    event.stopPropagation();
    window.closeQuickSpawnMenu();
    openRecipeLibrary(stageObj, dropBoardPos);
  };
  menu.append(allBtn);

  menu.hidden = false;
  const vpRect = viewport.getBoundingClientRect();
  const menuW = menu.offsetWidth || 304;
  const menuH = menu.offsetHeight || 228;
  const x = Math.max(12, Math.min(vpRect.width - menuW - 12, clientX - vpRect.left));
  const y = Math.max(12, Math.min(vpRect.height - menuH - 76, clientY - vpRect.top));
  menu.style.left = x + "px";
  menu.style.top = y + "px";
};

function clientToBoard(clientX, clientY) {
  const rect = viewport.getBoundingClientRect();
  return {
    x: (clientX - rect.left - view.x) / view.zoom,
    y: (clientY - rect.top - view.y) / view.zoom,
  };
}

function snapshotCanvas() {
  if (!project?.canvas) return null;
  return JSON.parse(JSON.stringify(project.canvas));
}

function updateHistoryButtons() {
  const busy = !project;
  if ($("canvas-undo")) $("canvas-undo").disabled = busy || canvasUndoStack.length === 0;
  if ($("canvas-redo")) $("canvas-redo").disabled = busy || canvasRedoStack.length === 0;
}

function resetCanvasHistory() {
  canvasUndoStack = [];
  canvasRedoStack = [];
  selectedWire = null;
  updateHistoryButtons();
}

function pushUndoSnapshot(snapshot) {
  if (!snapshot) return;
  canvasUndoStack.push(snapshot);
  if (canvasUndoStack.length > MAX_CANVAS_UNDO) canvasUndoStack.shift();
  canvasRedoStack = [];
  updateHistoryButtons();
}

function recordCanvasUndo() {
  pushUndoSnapshot(snapshotCanvas());
}

async function undoCanvas() {
  if (!project || !canvasUndoStack.length) return;
  canvasRedoStack.push(snapshotCanvas());
  project.canvas = canvasUndoStack.pop();
  selectedWire = null;
  if (typeof syncUiFromCanvas === "function") syncUiFromCanvas();
  render();
  if (typeof selectCard === "function" && typeof selectedCardId !== "undefined" && selectedCardId) {
    const exists = project.canvas.recipes?.some(r => r.id === selectedCardId) || !!nodeIds[selectedCardId];
    selectCard(exists ? selectedCardId : null);
  }
  await saveCanvas();
}

async function redoCanvas() {
  if (!project || !canvasRedoStack.length) return;
  canvasUndoStack.push(snapshotCanvas());
  project.canvas = canvasRedoStack.pop();
  selectedWire = null;
  if (typeof syncUiFromCanvas === "function") syncUiFromCanvas();
  render();
  if (typeof selectCard === "function" && typeof selectedCardId !== "undefined" && selectedCardId) {
    const exists = project.canvas.recipes?.some(r => r.id === selectedCardId) || !!nodeIds[selectedCardId];
    selectCard(exists ? selectedCardId : null);
  }
  await saveCanvas();
}

function clearSelectedWire() {
  if (!selectedWire) return;
  selectedWire = null;
  syncSelectedWireClass();
}

function syncSelectedWireClass() {
  const paths = document.querySelectorAll("#connections path.recipe-wire");
  for (const path of paths) {
    const match = selectedWire &&
      path.dataset.toRecipe === selectedWire.toRecipe &&
      path.dataset.linkKind === selectedWire.linkKind &&
      (path.dataset.inputIndex || "") === (selectedWire.inputIndex ?? "");
    path.classList.toggle("wire-selected", !!match);
  }
}

async function disconnectWire(meta) {
  if (!project || !meta) return;
  const item = project.canvas.recipes?.find(r => r.id === meta.toRecipe);
  if (!item) return;
  recordCanvasUndo();
  if (meta.linkKind === "prompt_source") {
    delete item.prompt_source;
  } else if (meta.linkKind === "reference_source") {
    delete item.reference_source;
  } else if (meta.linkKind === "inputs" && Array.isArray(item.inputs)) {
    const index = Number(meta.inputIndex);
    if (!Number.isNaN(index) && index >= 0 && index < item.inputs.length) {
      item.inputs[index] = "";
    }
  } else {
    item.input = "";
  }
  selectedWire = null;
  render();
  await saveCanvas();
}

function attachWireHandlers(path) {
  path.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
  });
  path.addEventListener("click", (event) => {
    event.stopPropagation();
    selectedWire = {
      toRecipe: path.dataset.toRecipe,
      linkKind: path.dataset.linkKind,
      inputIndex: path.dataset.inputIndex ?? "",
    };
    syncSelectedWireClass();
    if (typeof showStatus === "function") showStatus("Wire selected · press Delete/Backspace or double-click to disconnect.");
  });
  path.addEventListener("dblclick", guarded(async (event) => {
    event.stopPropagation();
    await disconnectWire({
      toRecipe: path.dataset.toRecipe,
      linkKind: path.dataset.linkKind,
      inputIndex: path.dataset.inputIndex ?? "",
    });
  }));
}

function startWireDrag(event, portOut) {
  if (!project || event.button !== 0) return;
  event.stopPropagation();
  const fromNode = portOut.closest(".node");
  if (!fromNode) return;
  const fromKey = fromNode.dataset.node;
  const fromRecipe = project.canvas.recipes?.find(r => r.id === fromKey);
  const fromDef = fromRecipe && recipeDefinitions.find(d => d.id === fromRecipe.type);
  const isTextSource = fromDef?.operation === "llm_partner" || fromDef?.operation === "prompt_node" || fromDef?.operation === "describe_image";
  const isVideoSource = fromDef?.media_type === "video";

  const x1 = fromNode.offsetLeft + fromNode.offsetWidth;
  const y1 = fromNode.offsetTop + 18;
  const preview = document.createElementNS("http://www.w3.org/2000/svg", "path");
  preview.classList.add("wire-preview");
  preview.setAttribute("d", `M ${x1} ${y1} L ${x1} ${y1}`);
  $("connections").append(preview);

  const validTargets = new Set();
  for (const node of document.querySelectorAll(".node")) {
    if (node.hidden || node === fromNode) continue;
    const portIn = node.querySelector(".port.in:not(.port-ref)");
    const portRef = node.querySelector(".port.in.port-ref");
    const key = node.dataset.node;
    const targetRecipe = project.canvas.recipes?.find(r => r.id === key);
    if (targetRecipe) {
      const def = recipeDefinitions.find(d => d.id === targetRecipe.type);
      if (!def) continue;
      if (isTextSource) {
        if (portIn && !["llm_partner", "prompt_node", "sticky_note", "section_frame"].includes(def.operation) && (def.prompt !== undefined || def.text_only)) {
          portIn.classList.add("wire-target");
          validTargets.add(node);
        }
      } else if (isVideoSource) {
        if (portIn && def.video_input) {
          portIn.classList.add("wire-target");
          validTargets.add(node);
        }
      } else {
        if (portIn && !def.text_only && !def.video_input && def.operation !== "image_node") {
          portIn.classList.add("wire-target");
          validTargets.add(node);
        }
        if (portRef && def.reference) {
          portRef.classList.add("wire-target");
          validTargets.add(node);
        }
      }
    } else if (isTextSource && portIn && ["a", "b", "edit"].includes(key)) {
      portIn.classList.add("wire-target");
      validTargets.add(node);
    }
  }

  wireDrag = {
    fromNode,
    fromKey,
    fromRecipe,
    isTextSource,
    isVideoSource,
    x1,
    y1,
    startClientX: event.clientX,
    startClientY: event.clientY,
    dragged: false,
    preview,
    validTargets,
  };
  viewport.setPointerCapture(event.pointerId);
}

function updateWireDrag(event) {
  if (!wireDrag) return false;
  if (!wireDrag.dragged && Math.hypot(event.clientX - wireDrag.startClientX, event.clientY - wireDrag.startClientY) > 6) {
    wireDrag.dragged = true;
  }
  const pt = clientToBoard(event.clientX, event.clientY);
  const mid = (wireDrag.x1 + pt.x) / 2;
  wireDrag.preview.setAttribute("d", `M ${wireDrag.x1} ${wireDrag.y1} C ${mid} ${wireDrag.y1}, ${mid} ${pt.y}, ${pt.x} ${pt.y}`);

  document.querySelectorAll(".node.wire-hover").forEach(n => n.classList.remove("wire-hover"));
  const hit = document.elementFromPoint(event.clientX, event.clientY);
  const hitNode = hit?.closest(".node");
  if (hitNode && wireDrag.validTargets.has(hitNode)) {
    hitNode.classList.add("wire-hover");
  }
  return true;
}

function resolveWireOutputRef(drag) {
  const { fromKey, fromRecipe, isTextSource, isVideoSource } = drag;
  if (fromKey === "source") return { ref: "source" };
  if (fromKey === "selected") return { ref: "selected" };
  if (fromKey === "a") {
    const st = latest("render_a");
    if (!st) return { error: "Run Render A first before wiring its output." };
    return { ref: st.id, stage: st };
  }
  if (fromKey === "b") {
    const st = latest("render_b");
    if (!st) return { error: "Run Render B first before wiring its output." };
    return { ref: st.id, stage: st };
  }
  if (fromKey === "edit") {
    const st = editsForBase().at(-1);
    if (!st) return { error: "Run Masked edit first before wiring its output." };
    return { ref: st.id, stage: st };
  }
  if (fromRecipe) {
    if (isTextSource) {
      const llmStage = project.stages.filter(s => s.recipe_id === fromRecipe.id && s.media_type === "text").at(-1);
      return { ref: "recipe:" + fromRecipe.id, stage: llmStage, isText: true };
    }
    if (isVideoSource) {
      const vidStage = project.stages.filter(s => s.recipe_id === fromRecipe.id && s.media_type === "video").at(-1);
      if (vidStage) return { ref: vidStage.id, stage: vidStage, isVideo: true };
      return { ref: "recipe:" + fromRecipe.id, isVideo: true };
    }
    const imgStage = project.stages
      .filter(s => s.recipe_id === fromRecipe.id && (s.media_type || "image") === "image" && s.operation !== "segment")
      .at(-1);
    if (imgStage) return { ref: imgStage.id, stage: imgStage };
    return { ref: "recipe:" + fromRecipe.id };
  }
  return { error: "Unsupported source node." };
}

function finishWireDrag(event) {
  if (!wireDrag) return false;
  const drag = wireDrag;
  wireDrag = null;
  drag.preview.remove();
  document.querySelectorAll(".port.wire-target").forEach(p => p.classList.remove("wire-target"));
  document.querySelectorAll(".node.wire-hover").forEach(n => n.classList.remove("wire-hover"));

  if (event.type === "pointercancel" || !project) return true;

  // Pure click on + output port opens Quick-Spawn right beside the card!
  if (!drag.dragged) {
    const resolved = resolveWireOutputRef(drag);
    if (resolved.error) { fail(new Error(resolved.error)); return true; }
    const spawnPos = { x: drag.fromNode.offsetLeft + drag.fromNode.offsetWidth + 72, y: drag.fromNode.offsetTop };
    const stageInfo = buildStageObjForNode(drag.fromNode);
    if (stageInfo?.stageObj && typeof window.openQuickSpawnMenu === "function") {
      window.openQuickSpawnMenu(stageInfo.stageObj, spawnPos, event.clientX, event.clientY);
    }
    return true;
  }

  const hit = document.elementFromPoint(event.clientX, event.clientY);
  const hitNode = hit?.closest(".node");

  if (hitNode && hitNode !== drag.fromNode && !hitNode.hidden) {
    if (!drag.validTargets.has(hitNode)) {
      fail(new Error(drag.isTextSource
        ? "Thinking Partner text can only wire into cards with a prompt."
        : drag.isVideoSource
          ? "Video outputs wire into Video Extend, Extract Last Frame, or Join Video Clips."
          : "Image outputs wire into recipe cards with an image input."));
      return true;
    }
    const resolved = resolveWireOutputRef(drag);
    if (resolved.error) { fail(new Error(resolved.error)); return true; }

    const toKey = hitNode.dataset.node;
    const targetRecipe = project.canvas.recipes?.find(r => r.id === toKey);
    if (targetRecipe) {
      const targetDef = recipeDefinitions.find(d => d.id === targetRecipe.type);
      recordCanvasUndo();
      if (drag.isTextSource) {
        targetRecipe.prompt_source = resolved.ref;
        if (drag.fromRecipe?.type === "prompt-node") {
          targetRecipe.prompt = drag.fromRecipe.prompt || "";
        } else if (resolved.stage) {
          const text = fetchStageText(resolved.stage, (loaded) => {
            targetRecipe.prompt = loaded;
            render();
            saveSoon();
          });
          if (typeof text === "string") targetRecipe.prompt = text;
        }
      } else if (drag.isVideoSource) {
        if (targetDef?.operation === "local_video_join") {
          const list = Array.isArray(targetRecipe.inputs) ? [...targetRecipe.inputs] : ["", ""];
          const emptyIdx = list.findIndex((v) => !v);
          if (emptyIdx >= 0) list[emptyIdx] = resolved.ref;
          else if (list.length < 6) list.push(resolved.ref);
          else list[list.length - 1] = resolved.ref;
          targetRecipe.inputs = list.slice(0, 6);
        } else {
          targetRecipe.input = resolved.ref;
        }
      } else {
        const refPort = hitNode.querySelector(".port.in.port-ref");
        const directRefHit = !!hit?.closest?.(".port.in.port-ref");
        let nearRefPort = false;
        if (!directRefHit && refPort) {
          const pr = refPort.getBoundingClientRect();
          nearRefPort = Math.hypot(event.clientX - (pr.left + pr.width / 2), event.clientY - (pr.top + pr.height / 2)) < 26;
        }
        if ((directRefHit || nearRefPort) && targetDef?.reference) {
          targetRecipe.reference_source = resolved.ref;
          if (typeof showStatus === "function") {
            showStatus(targetDef.reference_label === "END" ? "Wired as End Frame." : "Wired as Style Reference.");
          }
        } else if (targetDef?.multi_inputs) {
          const maxRefs = Number(targetDef.multi_inputs) || 4;
          const list = Array.isArray(targetRecipe.inputs) ? [...targetRecipe.inputs] : [];
          if (!list.includes(resolved.ref)) {
            const emptyIdx = list.findIndex((v) => !v);
            if (emptyIdx >= 0) list[emptyIdx] = resolved.ref;
            else if (list.length < maxRefs) list.push(resolved.ref);
            else list[list.length - 1] = resolved.ref;
          }
          targetRecipe.inputs = list.slice(0, maxRefs);
          const count = targetRecipe.inputs.filter(Boolean).length;
          if (typeof showStatus === "function") {
            showStatus(`Wired Reference ${count}/${maxRefs}.`);
          }
        } else if (targetDef?.operation === "compare") {
          const list = Array.isArray(targetRecipe.inputs) ? [...targetRecipe.inputs] : ["source", "source"];
          const emptyIdx = list.findIndex(v => !v);
          if (emptyIdx >= 0) list[emptyIdx] = resolved.ref;
          else if (list.length < 4 && !list.includes(resolved.ref)) list.push(resolved.ref);
          else list[1] = resolved.ref;
          targetRecipe.inputs = list;
        } else if (targetDef?.operation === "wipe_compare") {
          const list = Array.isArray(targetRecipe.inputs) ? [...targetRecipe.inputs] : ["", ""];
          if (!list[0]) list[0] = resolved.ref;
          else list[1] = resolved.ref;
          targetRecipe.inputs = list.slice(0, 2);
        } else {
          targetRecipe.input = resolved.ref;
        }
      }
      render();
      saveCanvas().catch(fail);
      return true;
    }
    if (drag.isTextSource && ["a", "b", "edit"].includes(toKey)) {
      const promptId = toKey === "edit" ? "prompt" : "prompt-" + toKey;
      const applyText = (text) => {
        if (!text) return;
        recordCanvasUndo();
        $(promptId).value = text;
        saveCanvas().catch(fail);
      };
      if (resolved.stage) {
        const text = fetchStageText(resolved.stage, applyText);
        if (typeof text === "string") applyText(text);
      }
      return true;
    }
    return true;
  }

  if (!hitNode) {
    const resolved = resolveWireOutputRef(drag);
    if (resolved.error) { fail(new Error(resolved.error)); return true; }
    const dropPos = clientToBoard(event.clientX, event.clientY);
    let stageObj;
    if (drag.isTextSource) {
      stageObj = {
        id: "recipe:" + drag.fromKey,
        recipe_id: drag.fromKey,
        media_type: "text",
        width: project.width,
        height: project.height,
      };
    } else if (resolved.ref === "source") {
      stageObj = { id: "source", width: project.width, height: project.height };
    } else if (resolved.ref === "selected") {
      stageObj = project.stages.find(s => s.id === project.active_base) || { id: "source", width: project.width, height: project.height };
    } else if (resolved.stage) {
      stageObj = resolved.stage;
    } else {
      stageObj = { id: resolved.ref, recipe_id: drag.fromKey, width: project.width, height: project.height, ...(drag.isVideoSource ? { media_type: "video" } : {}) };
    }
    if (typeof window.openQuickSpawnMenu === "function") {
      window.openQuickSpawnMenu(stageObj, dropPos, event.clientX, event.clientY);
    } else {
      openRecipeLibrary(stageObj, dropPos);
    }
  }
  return true;
}

function nodeKeyForStageRef(ref) {
  if (!ref || ref === "none") return null;
  if (ref === "source") return "source";
  if (ref === "selected") {
    if (isFreeform()) {
      const st = project.active_base && project.stages.find(s => s.id === project.active_base);
      return st?.recipe_id || "source";
    }
    return "selected";
  }
  if (ref.startsWith("recipe:")) return ref.slice(7);
  const st = project.stages.find(s => s.id === ref);
  if (!st) return null;
  if (st.recipe_id) return st.recipe_id;
  if (st.operation === "render_a") return "a";
  if (st.operation === "render_b") return "b";
  return "edit";
}

async function tidyCanvas() {
  if (!project) return;
  recordCanvasUndo();
  const freeform = isFreeform();
  const srcHidden = $("source-card")?.hidden;
  const visibleSpine = freeform ? (srcHidden ? [] : ["source"]) : ["source", "a", "b", "selected", "edit", "export"];
  const recipes = (project.canvas.recipes || []).filter((r) => !["sticky-note", "section-frame"].includes(r.type));
  const allKeys = [...visibleSpine, ...recipes.map(r => r.id)];
  const visibleSet = new Set(allKeys);
  const edges = new Map(allKeys.map(k => [k, new Set()]));

  if (!freeform) {
    for (const [u, v] of [["source", "a"], ["source", "b"], ["a", "selected"], ["b", "selected"], ["selected", "edit"], ["edit", "export"]]) {
      edges.get(u)?.add(v);
    }
  }
  for (const item of recipes) {
    const def = recipeDefinitions.find(d => d.id === item.type);
    const refs = [
      ...(!def?.text_only ? recipeInputs(item, def) : []),
      ...(item.prompt_source ? [item.prompt_source] : []),
      ...(item.reference_source ? [item.reference_source] : []),
    ];
    for (const ref of refs) {
      const fromKey = nodeKeyForStageRef(ref);
      if (fromKey && fromKey !== item.id && visibleSet.has(fromKey)) {
        edges.get(fromKey).add(item.id);
      }
    }
  }

  const tier = new Map(allKeys.map(k => [k, 0]));
  const maxTier = Math.max(1, allKeys.length);
  for (let pass = 0; pass < maxTier; pass++) {
    let changed = false;
    for (const u of allKeys) {
      for (const v of edges.get(u)) {
        const next = Math.min(maxTier, tier.get(u) + 1);
        if (next > tier.get(v)) {
          tier.set(v, next);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  const columns = new Map();
  for (const k of allKeys) {
    const col = tier.get(k);
    if (!columns.has(col)) columns.set(col, []);
    columns.get(col).push(k);
  }

  project.canvas.positions ||= {};
  const colEntries = [...columns.entries()].sort((a, b) => a[0] - b[0]);
  for (const [colIdx, keys] of colEntries) {
    keys.sort((k1, k2) => {
      const s1 = visibleSpine.indexOf(k1), s2 = visibleSpine.indexOf(k2);
      if (s1 !== -1 || s2 !== -1) {
        if (s1 !== -1 && s2 !== -1) return s1 - s2;
        return s1 !== -1 ? -1 : 1;
      }
      const el1 = document.getElementById(k1);
      const el2 = document.getElementById(k2);
      return (el1?.offsetTop || 0) - (el2?.offsetTop || 0);
    });

    let y = 48;
    const x = 48 + colIdx * 336;
    for (const k of keys) {
      const el = visibleSpine.includes(k) ? $(nodeIds[k]) : document.getElementById(k);
      const height = el?.offsetHeight || 260;
      const recipe = recipes.find(r => r.id === k);
      if (recipe) recipe.position = { x, y };
      else project.canvas.positions[k] = { x, y };
      y += height + 28;
    }
  }

  render();
  if (typeof fitCanvas === "function") fitCanvas({ readableClamp: (recipes.length + 1) > 6 });
  await saveCanvas();
}

if ($("canvas-undo")) $("canvas-undo").onclick = guarded(undoCanvas);
if ($("canvas-redo")) $("canvas-redo").onclick = guarded(redoCanvas);
if ($("tidy-canvas")) $("tidy-canvas").onclick = guarded(tidyCanvas);

const boardElForWireHover = $("board");
if (boardElForWireHover) {
  boardElForWireHover.addEventListener("pointerover", (event) => {
    if (wireDrag) return;
    const node = event.target.closest(".node");
    window.syncWireHighlights(node?.dataset?.node || null);
  });
  boardElForWireHover.addEventListener("pointerout", (event) => {
    if (wireDrag) return;
    const related = event.relatedTarget?.closest?.(".node");
    window.syncWireHighlights(related?.dataset?.node || null);
  });
}

const isMacPlatform = /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || "");
const cmdShortcutText = isMacPlatform ? "⌘K" : "Ctrl K";
if ($("cmd-k-kbd")) $("cmd-k-kbd").textContent = cmdShortcutText;
if ($("hint-k-kbd")) $("hint-k-kbd").textContent = cmdShortcutText;
if ($("hint-paste-kbd")) $("hint-paste-kbd").textContent = isMacPlatform ? "⌘V" : "Ctrl+V";

let cmdMatches = [];
let cmdActiveIdx = 0;

function collectCommandItems(query) {
  const q = (query || "").trim().toLowerCase();
  const list = [];

  // Templates
  const tpls = Array.isArray(workshopTemplates) ? workshopTemplates : [];
  for (const tpl of tpls) {
    if (tpl.advanced && !q) continue;
    list.push({
      group: "Templates",
      label: tpl.title || tpl.id,
      meta: tpl.start_mode === "text" ? "Prompt start" : "Sketch start",
      dot: tpl.id === "blank-prompt" ? "dot-free" : "dot-visualize",
      run: guarded(() => launchTemplate(tpl, { asNewProject: true })),
    });
  }

  // Add Node (when project open)
  if (project && Array.isArray(recipeDefinitions)) {
    for (const def of recipeDefinitions) {
      if (def.advanced && !q) continue;
      list.push({
        group: "Add Node",
        label: def.title || def.id,
        meta: def.group || "",
        dot: typeof recipeDotClass === "function" ? recipeDotClass(def) : "dot-visualize",
        run: guarded(() => addRecipe(def)),
      });
    }
    const videoDef = recipeDefinitions.find((d) => d.operation === "video");
    if (videoDef) {
      list.push({
        group: "Add Node",
        label: "Muse Video 2 (Audio)",
        meta: "Motion / 3D",
        dot: "dot-media",
        run: guarded(async () => {
          const created = await addRecipe(videoDef);
          if (created) {
            created.endpoint = "meta/muse-video-2/image-to-video";
            renderRecipeCards();
            await saveCanvas();
          }
        }),
      });
      list.push({
        group: "Add Node",
        label: "First→Last Frame Morph (FLUX 3)",
        meta: "Motion / 3D",
        dot: "dot-media",
        run: guarded(async () => {
          const created = await addRecipe(videoDef);
          if (created) {
            created.endpoint = "blackforestlabs/flux-3/first-last-frame-to-video";
            renderRecipeCards();
            await saveCanvas();
          }
        }),
      });
      list.push({
        group: "Add Node",
        label: "FLUX 3 Max Keyframes Morph",
        meta: "Motion / 3D",
        dot: "dot-media",
        run: guarded(async () => {
          const created = await addRecipe(videoDef);
          if (created) {
            created.endpoint = "blackforestlabs/flux-3-max/keyframes-to-video";
            renderRecipeCards();
            await saveCanvas();
          }
        }),
      });
    }
  }

  // Workspace Actions
  const isLight = document.documentElement.dataset.theme === "light";
  list.push(
    {
      group: "Actions",
      label: isLight ? "Switch to Dark Mode" : "Switch to Light Mode",
      meta: "Theme",
      dot: "dot-source",
      run: () => $("theme-toggle")?.click(),
    },
    {
      group: "Actions",
      label: "Toggle Studio / Full Mode",
      meta: "Canvas",
      dot: "dot-media",
      run: () => $("toggle-studio-mode")?.click(),
    },
    {
      group: "Actions",
      label: "Open Saved Boards",
      meta: "Library",
      dot: "dot-source",
      run: () => $("projects-open")?.click(),
    },
    {
      group: "Actions",
      label: "Save Board Snapshot",
      meta: "Boards",
      dot: "dot-free",
      run: () => $("header-save-project")?.click(),
    },
    {
      group: "Actions",
      label: "Clear Live Board",
      meta: "Boards",
      dot: "dot-edit",
      run: () => $("clear-board-btn")?.click(),
    },
    {
      group: "Actions",
      label: "Open Sketch Pad",
      meta: "Draw",
      dot: "dot-source",
      run: () => $("sketch-open")?.click(),
    },
    {
      group: "Actions",
      label: "Open Settings & API Keys",
      meta: "Keys",
      dot: "dot-free",
      run: () => $("settings-open")?.click(),
    }
  );
  if (project) {
    list.push(
      { group: "Actions", label: "Fit Canvas", meta: "View", dot: "dot-source", run: () => $("fit")?.click() },
      { group: "Actions", label: "Tidy Layout", meta: "View", dot: "dot-source", run: () => $("tidy-canvas")?.click() },
      { group: "Actions", label: "Compare Models (Fan Out)", meta: "Batch", dot: "dot-visualize", run: () => $("toolbar-fanout")?.click() },
      { group: "Actions", label: "Run Pipeline (All Chains)", meta: "Batch", dot: "dot-visualize", run: guarded(() => window.runPipelineWaves?.(window.buildPipelineWaves?.(null))) },
      { group: "Actions", label: "Export Pin-Up Sheet (PNG)", meta: "Export", dot: "dot-free", run: () => window.exportPinupSheet?.() },
    );
  }

  // Saved Projects
  if (Array.isArray(allProjectsCache)) {
    for (const p of allProjectsCache.filter((item) => !item.draft).slice(0, 12)) {
      list.push({
        group: "Projects",
        label: p.name || p.id,
        meta: (p.stages || 0) + " renders",
        dot: "dot-source",
        run: guarded(async () => {
          const full = await api("project?id=" + encodeURIComponent(p.id));
          await openProject(full);
        }),
      });
    }
  }

  if (!q) return list.slice(0, 18);
  return list.filter((it) => (it.label + " " + it.group + " " + it.meta).toLowerCase().includes(q)).slice(0, 20);
}

function renderCommandResults() {
  const host = $("cmd-results");
  const input = $("cmd-search");
  if (!host || !input) return;
  cmdMatches = collectCommandItems(input.value);
  if (cmdActiveIdx >= cmdMatches.length) cmdActiveIdx = 0;
  host.replaceChildren();
  if (!cmdMatches.length) {
    const empty = document.createElement("div");
    empty.className = "cmd-empty";
    empty.textContent = "No matching commands or nodes.";
    host.append(empty);
    return;
  }
  let lastGroup = "";
  cmdMatches.forEach((item, idx) => {
    if (item.group !== lastGroup) {
      lastGroup = item.group;
      const g = document.createElement("div");
      g.className = "cmd-group-label";
      g.textContent = item.group;
      host.append(g);
    }
    const row = document.createElement("button");
    row.type = "button";
    row.className = "cmd-item" + (idx === cmdActiveIdx ? " is-active" : "");
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(idx === cmdActiveIdx));
    const dot = document.createElement("span");
    dot.className = "node-dot " + (item.dot || "dot-source");
    const label = document.createElement("span");
    label.className = "cmd-item-label";
    label.textContent = item.label;
    const meta = document.createElement("span");
    meta.className = "cmd-item-meta";
    meta.textContent = item.meta || "";
    row.append(dot, label, meta);
    row.onmouseenter = () => {
      cmdActiveIdx = idx;
      host.querySelectorAll(".cmd-item").forEach((el, i) => {
        el.classList.toggle("is-active", i === idx);
        el.setAttribute("aria-selected", String(i === idx));
      });
    };
    row.onclick = () => {
      closeCommandPalette();
      item.run();
    };
    host.append(row);
  });
  host.querySelector(".cmd-item.is-active")?.scrollIntoView({ block: "nearest" });
}

function openCommandPalette() {
  const dlg = $("command-palette");
  const input = $("cmd-search");
  if (!dlg || !input) return;
  window.closeQuickSpawnMenu();
  window.closeCardContextMenu();
  input.value = "";
  cmdActiveIdx = 0;
  renderCommandResults();
  if (!dlg.open) dlg.showModal();
  requestAnimationFrame(() => input.focus());
}

function closeCommandPalette() {
  const dlg = $("command-palette");
  if (dlg?.open) dlg.close();
}

if ($("cmd-palette-open")) $("cmd-palette-open").onclick = () => openCommandPalette();
if ($("cmd-search")) {
  $("cmd-search").oninput = () => { cmdActiveIdx = 0; renderCommandResults(); };
  $("cmd-search").addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (cmdMatches.length) { cmdActiveIdx = (cmdActiveIdx + 1) % cmdMatches.length; renderCommandResults(); }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (cmdMatches.length) { cmdActiveIdx = (cmdActiveIdx - 1 + cmdMatches.length) % cmdMatches.length; renderCommandResults(); }
    } else if (event.key === "Enter") {
      event.preventDefault();
      const chosen = cmdMatches[cmdActiveIdx];
      if (chosen) { closeCommandPalette(); chosen.run(); }
    }
  });
}
if ($("command-palette")) {
  $("command-palette").addEventListener("click", (event) => {
    if (event.target === $("command-palette")) closeCommandPalette();
  });
}

viewport.addEventListener("contextmenu", (event) => {
  if (!project || $("viewport").hidden) return;
  if (event.target.closest(".inspector,.canvas-pill,.quick-spawn-menu,.card-context-menu,input,textarea,select")) return;
  event.preventDefault();
  const hitNode = event.target.closest(".node");
  if (hitNode) {
    if (typeof selectCard === "function") selectCard(hitNode.dataset.node);
    window.openCardContextMenu(hitNode, event.clientX, event.clientY);
  } else {
    window.closeCardContextMenu();
    const boardPos = clientToBoard(event.clientX, event.clientY);
    window.openQuickSpawnMenu(null, boardPos, event.clientX, event.clientY);
  }
});

window.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if ($("command-palette")?.open) closeCommandPalette();
    else openCommandPalette();
    return;
  }
  if (event.key === "Escape") {
    window.closeQuickSpawnMenu();
    window.closeCardContextMenu();
  }
  if (!$("scratchpad").hidden || document.querySelector("dialog[open]")) return;
  const active = document.activeElement;
  if (active && (["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName) || active.isContentEditable)) return;

  if ((event.key === "Delete" || event.key === "Backspace") && selectedWire) {
    event.preventDefault();
    guarded(() => disconnectWire(selectedWire))();
    return;
  }

  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    const key = event.key.toLowerCase();
    if (key === "z" && !event.shiftKey) {
      event.preventDefault();
      guarded(undoCanvas)();
    } else if (key === "y" || (key === "z" && event.shiftKey)) {
      event.preventDefault();
      guarded(redoCanvas)();
    }
  }
});
