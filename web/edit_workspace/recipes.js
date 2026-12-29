/* Recipe definitions come from the installed package, independent of providers. */
let recipeDefinitions = [];
const recipeNodes = new Map();
const cardStageSelection = new Map();
const cardLastStageCount = new Map();
let versionTrackerProjectId = null;
let linkedStage = null;
let pendingDropPosition = null;
const textStageCache = new Map();
const textStageFetching = new Set();
const inlineMeshViewers = new Map();
const MAX_INLINE_3D = 3;
const activeWorldSessions = new Map();

function stopWorldSession(recipeId) {
  const ctrl = activeWorldSessions.get(recipeId);
  if (!ctrl) return Promise.resolve();
  activeWorldSessions.delete(recipeId);
  return Promise.resolve().then(() => ctrl.stop?.()).catch(() => {});
}

window.stopAllWorldSessions = () => {
  for (const [id, ctrl] of [...activeWorldSessions.entries()]) {
    activeWorldSessions.delete(id);
    try { ctrl?.stop?.(); } catch {}
  }
  if (typeof renderRecipeCards === "function") renderRecipeCards();
};

const INLINE_COST_HINTS = {
  "fal-ai/flux/schnell": "~$0.01",
  "fal-ai/z-image/turbo": "~$0.01",
  "fal-ai/flux/dev": "~$0.03",
  "fal-ai/flux/krea": "~$0.03",
  "krea/v3/text-to-image": "~$0.03",
  "fal-ai/flux-2-pro/edit": "~$0.05",
  "fal-ai/nano-banana-2/edit": "~$0.08",
  "fal-ai/sam-3/image": "~$0.01",
  "fal-ai/sam-3-1/image": "~$0.01",
  "fal-ai/trellis-2": "~$0.30",
  "meta/muse-video-2/image-to-video": "~$0.40",
  "bytedance/seedance-2.5/flash/image-to-video": "~$0.67",
  "bytedance/seedance-2.5/image-to-video": "~$1.10",
  "bytedance/seedance-2.5/us/image-to-video": "~$1.10",
};

function inlineCostHint(item, definition) {
  if (!definition) return "";
  const ep = item?.endpoint || definition.endpoint || "";
  return INLINE_COST_HINTS[ep] || "";
}

function drawMarkupStrokes(ctx, w, h, strokes) {
  if (!strokes || !strokes.length) return;
  const lineW = Math.max(3, Math.round(Math.min(w, h) * 0.009));
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = lineW;
  for (const s of strokes) {
    ctx.strokeStyle = s.color || "#ef4444";
    ctx.fillStyle = s.color || "#ef4444";
    if (s.tool === "pen" && s.points?.length) {
      ctx.beginPath();
      ctx.moveTo(s.points[0].x * w, s.points[0].y * h);
      if (s.points.length === 1) {
        ctx.arc(s.points[0].x * w, s.points[0].y * h, lineW * 0.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i].x * w, s.points[i].y * h);
        }
        ctx.stroke();
      }
    } else if (s.tool === "arrow") {
      const x1 = s.x1 * w, y1 = s.y1 * h, x2 = s.x2 * w, y2 = s.y2 * h;
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const headLen = Math.max(12, lineW * 3.4);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
      ctx.stroke();
    } else if (s.tool === "circle") {
      const cx = ((s.x1 + s.x2) * 0.5) * w;
      const cy = ((s.y1 + s.y2) * 0.5) * h;
      const rx = Math.max(4, Math.abs(s.x2 - s.x1) * w * 0.5);
      const ry = Math.max(4, Math.abs(s.y2 - s.y1) * h * 0.5);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function disposeInlineMesh(recipeId) {
  const entry = inlineMeshViewers.get(recipeId);
  if (!entry) return;
  try { entry.viewer?.dispose?.(); } catch {}
  if (entry.container) {
    entry.container.hidden = true;
    entry.container.replaceChildren();
  }
  inlineMeshViewers.delete(recipeId);
}

window.spawnSnapshotImageCard = async function spawnSnapshotImageCard(dataUrl, sourceStage, nearCardEl = null, options = {}) {
  if (!project || typeof dataUrl !== "string" || !dataUrl.includes(",")) return null;
  const imageDef = (typeof recipeDefinitions !== "undefined")
    ? recipeDefinitions.find((r) => r.id === "image-node" || r.operation === "image_node")
    : null;
  if (!imageDef) return null;
  const fileName = options.fileName || "splat-view.png";
  const cardTitle = options.title || "Splat View";
  const statusMsg = options.statusMsg || "Captured 3D Splat view as Image card.";
  const b64 = dataUrl.split(",", 2)[1];
  const saved = await api("add-image", { id: project.id, image: b64, name: fileName });
  project = saved.project;
  const addedStage = saved.stage;
  let customPos = null;
  if (nearCardEl) {
    customPos = { x: nearCardEl.offsetLeft + nearCardEl.offsetWidth + 72, y: nearCardEl.offsetTop };
  } else if (sourceStage?.recipe_id) {
    const srcEl = document.getElementById(sourceStage.recipe_id);
    if (srcEl) customPos = { x: srcEl.offsetLeft + srcEl.offsetWidth + 72, y: srcEl.offsetTop };
  }
  const created = await addRecipe(imageDef, addedStage, customPos);
  if (created) {
    created.title = cardTitle;
    render();
    await saveCanvas();
    if (typeof selectCard === "function") selectCard(created.id);
  }
  if (typeof showStatus === "function") showStatus(statusMsg);
  return created;
};

async function mountInlineMesh(recipeId, stage, container, onStatus) {
  if (!stage?.file || !container) return;
  const existing = inlineMeshViewers.get(recipeId);
  if (existing && existing.file === stage.file) {
    container.hidden = false;
    return;
  }
  disposeInlineMesh(recipeId);
  while (inlineMeshViewers.size >= MAX_INLINE_3D) {
    const oldestKey = inlineMeshViewers.keys().next().value;
    disposeInlineMesh(oldestKey);
  }
  container.hidden = false;
  container.replaceChildren();
  const isSplat = stage.media_type === "gsplat" || String(stage.file || "").toLowerCase().endsWith(".ply");
  const loading = element("span", isSplat ? "Loading 3DGS…" : "Loading 3D…", "inline-mesh-trigger");
  container.append(loading);
  try {
    const viewer = isSplat
      ? await (await import("./splat-viewer.js")).loadSplatViewer(container, media(stage.file))
      : await (await import("./mesh-viewer.bundle.js")).loadMeshViewer(container, media(stage.file));
    loading.remove();
    const ctrls = element("div", undefined, "inline-mesh-controls");
    const resetBtn = element("button", "Reset", "video-ctrl-btn");
    resetBtn.type = "button";
    resetBtn.onclick = (e) => { e.stopPropagation(); viewer?.reset?.(); };
    ctrls.append(resetBtn);
    if (isSplat && typeof viewer?.snapshot === "function") {
      const snapBtn = element("button", "Snap", "video-ctrl-btn");
      snapBtn.type = "button";
      snapBtn.title = "Snapshot this camera angle onto the board as an Image card";
      snapBtn.onclick = guarded(async (e) => {
        e.stopPropagation();
        const dataUrl = viewer.snapshot();
        const cardEl = document.getElementById(recipeId);
        await window.spawnSnapshotImageCard(dataUrl, stage, cardEl);
      });
      ctrls.append(snapBtn);
    }
    const fullBtn = element("button", "Full", "video-ctrl-btn");
    fullBtn.type = "button";
    fullBtn.onclick = guarded((e) => { e.stopPropagation(); return openMesh(stage); });
    ctrls.append(fullBtn);
    container.append(ctrls);
    inlineMeshViewers.set(recipeId, { viewer, file: stage.file, container });
    if (onStatus) onStatus(true);
  } catch (err) {
    loading.textContent = isSplat ? "3DGS preview unavailable" : "3D preview unavailable";
    if (onStatus) onStatus(false);
  }
}
const allowsLarge = (definition) => !["edit", "remove", "cutout"].includes(definition.operation);

window.selectedStageForRecipe = (recipeId) => {
  const cardStages = (project?.stages || []).filter((s) => s.recipe_id === recipeId);
  if (!cardStages.length) return null;
  const selectedId = cardStageSelection.get(recipeId);
  return (selectedId && cardStages.find((s) => s.id === selectedId)) || cardStages.at(-1);
};

window.PROMPT_PRESETS = [
  {
    id: "daylight-timber",
    label: "Daylight Timber",
    prompt: "Architectural daylight render with natural timber, board-formed concrete, soft overcast sky, and crisp glazing reflections. Preserve exact massing and proportions.",
  },
  {
    id: "golden-hour",
    label: "Golden Hour",
    prompt: "Warm golden hour architectural render, low raking sunlight, glowing interior warmth through floor-to-ceiling glass, subtle foliage shadows. Preserve composition and geometry.",
  },
  {
    id: "minimal-concrete",
    label: "Minimal Concrete",
    prompt: "Minimalist architectural photography, smooth board-formed concrete, blackened steel mullions, serene overcast Nordic light, clean reflecting water.",
  },
  {
    id: "studio-model",
    label: "Studio Scale Model",
    prompt: "Physical architectural basswood and museum-board scale model photographed on a neutral studio sweep with soft diffused key light and crisp shadows.",
  },
  {
    id: "watercolor-wash",
    label: "Watercolor Wash",
    prompt: "Hand-rendered architectural watercolor and fine ink elevation perspective, expressive warm washes, crisp linework, light sky gradient.",
  },
  {
    id: "product-studio",
    label: "Product Studio",
    prompt: "Clean industrial design studio photograph, matte anodized surfaces, softbox rim lighting, seamless dark charcoal backdrop, crisp material detail.",
  },
  {
    id: "pop-art",
    label: "Pop Art",
    prompt: "Bold pop art graphic illustration with vivid halftone colors, crisp black ink outlines, high-contrast flat shading, editorial poster aesthetic. Preserve subject geometry.",
  },
  {
    id: "blueprint",
    label: "Blueprint",
    prompt: "Architectural cyanotype blueprint drawing, crisp white technical linework on deep Prussian blue drafting paper, fine grid marks and subtle paper grain.",
  },
  {
    id: "clay-model",
    label: "Clay Model",
    prompt: "Minimal matte white architectural clay massing render, soft studio ambient occlusion, crisp form shadows, zero textures, clean light gray backdrop.",
  },
];

async function syncPromptToSiblings(sourceItem, definition) {
  if (!project || !sourceItem) return;
  const siblings = (project.canvas?.recipes || []).filter(r => r.id !== sourceItem.id && r.type === sourceItem.type);
  if (!siblings.length) return;
  if (typeof recordCanvasUndo === "function") recordCanvasUndo();
  const promptText = sourceItem.prompt || "";
  for (const sib of siblings) {
    sib.prompt = promptText;
  }
  renderRecipeCards();
  if (inspectedRecipeId) renderInspector();
  await saveCanvas();
  if (typeof showStatus === "function") {
    showStatus("Synced prompt to " + (siblings.length + 1) + " " + (definition?.title || "sibling") + " cards.");
  }
}

function element(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function isLocalLlmConfigured() {
  const url = typeof providerSettingsCache === "object" ? providerSettingsCache?.llm?.base_url : "";
  if (!url) return true;
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

function recipeCostBadge(item, definition) {
  if (definition.utility_node) return definition.operation === "prompt_node" ? "TEXT" : definition.operation === "image_node" ? "IMG" : "FREE";
  if (definition.operation === "llm_partner") {
    if ((item.provider || "gemini") === "llm") return isLocalLlmConfigured() ? "LOCAL" : "LLM";
    return "GEMINI";
  }
  const cost = String(definition.cost || "");
  if (/local/i.test(cost) && !/fal/i.test(cost)) return "FREE";
  if (/gemini/i.test(cost)) return "GEMINI";
  if (/fal/i.test(cost)) return "FAL";
  return (cost || "LOCAL").toUpperCase();
}

function recipeDotClass(definition) {
  if (definition.operation === "image_node") return "dot-media-node";
  if (definition.operation === "prompt_node") return "dot-think";
  if (["sticky_note", "section_frame"].includes(definition.operation)) return "dot-organize";
  if (definition.media_type === "video" || definition.media_type === "mesh" || definition.group === "Motion / 3D") {
    return "dot-media";
  }
  if (["cutout", "compare", "local_canny", "local_upscale", "llm_partner"].includes(definition.operation) ||
      (/local/i.test(String(definition.cost || "")) && !/fal/i.test(String(definition.cost || "")))) {
    return "dot-free";
  }
  if (definition.group === "Edit" || ["edit", "remove", "background", "segment"].includes(definition.operation)) {
    return "dot-edit";
  }
  return "dot-visualize";
}

function setButtonContent(button, iconName, text, size = 13) {
  button.replaceChildren();
  if (typeof uiIcon === "function" && iconName) button.append(uiIcon(iconName, size));
  if (text) button.append(document.createTextNode(text));
}

async function duplicateRecipe(item) {
  if (!project || !item) return null;
  const created = await duplicateRecipes([item]);
  return created[0] || null;
}

async function duplicateRecipes(items) {
  if (!project || !items?.length) return [];
  if (typeof recordCanvasUndo === "function") recordCanvasUndo();
  project.canvas.recipes ||= [];
  const idMap = new Map();
  const copies = [];
  for (const item of items) {
    const def = recipeDefinitions.find((r) => r.id === item.type);
    if (!def) continue;
    const copy = JSON.parse(JSON.stringify(item));
    copy.id = "recipe-" + crypto.randomUUID();
    copy.position = {
      x: Math.max(0, Math.round((item.position?.x || 0) + 36)),
      y: Math.max(0, Math.round((item.position?.y || 0) + 36)),
    };
    idMap.set(item.id, copy.id);
    copies.push(copy);
  }
  const remapRef = (ref) => {
    if (typeof ref !== "string" || !ref.startsWith("recipe:")) return ref;
    const oldId = ref.slice(7);
    return idMap.has(oldId) ? "recipe:" + idMap.get(oldId) : ref;
  };
  for (const copy of copies) {
    if (copy.input) copy.input = remapRef(copy.input);
    if (Array.isArray(copy.inputs)) copy.inputs = copy.inputs.map(remapRef);
    if (copy.prompt_source) copy.prompt_source = remapRef(copy.prompt_source);
    if (copy.reference_source) copy.reference_source = remapRef(copy.reference_source);
    project.canvas.recipes.push(copy);
  }
  render();
  if (typeof selectCards === "function") selectCards(copies.map((c) => c.id));
  await saveCanvas();
  return copies;
}

async function removeRecipe(recipeId) {
  return removeRecipes([recipeId]);
}

async function removeRecipes(recipeIds) {
  if (!project || !recipeIds?.length) return;
  const targets = recipeIds.filter((id) => project.canvas?.recipes?.some((r) => r.id === id));
  if (!targets.length) return;
  for (const id of targets) {
    if (typeof window.jobForRecipe === "function" && window.jobForRecipe(id)) {
      throw new Error("Wait for the active run on this card before removing it.");
    }
  }
  if (typeof recordCanvasUndo === "function") recordCanvasUndo();
  const targetSet = new Set(targets);
  project.canvas.recipes = project.canvas.recipes.filter((r) => !targetSet.has(r.id));
  if (inspectedRecipeId && targetSet.has(inspectedRecipeId)) {
    inspectedRecipeId = null;
    if ($("inspector")) $("inspector").hidden = true;
  }
  for (const id of targets) {
    disposeInlineMesh(id);
    if (typeof selectedCardIds !== "undefined") selectedCardIds.delete(id);
    if (typeof selectedCardId !== "undefined" && selectedCardId === id) selectedCardId = null;
    const parts = recipeNodes.get(id);
    if (parts) { parts.card.remove(); recipeNodes.delete(id); }
  }
  render();
  await saveCanvas();
}

function recipeTitleForId(recipeId) {
  const item = project?.canvas?.recipes?.find(r => r.id === recipeId);
  const def = item && recipeDefinitions.find(r => r.id === item.type);
  return def?.title || item?.type || "Card";
}

function resolveInputStageRef(ref, opts = {}) {
  const { allowVideo = false } = opts;
  if (!ref || ref === "none") return "";
  if (ref === "selected") return project?.active_base || "source";
  if (ref.startsWith("recipe:")) {
    const rid = ref.slice(7);
    const wantedMedia = allowVideo ? "video" : "image";
    const stage = project?.stages?.filter(s => s.recipe_id === rid && (s.media_type || "image") === wantedMedia && s.operation !== "segment").at(-1);
    return stage ? stage.id : ref;
  }
  return ref;
}

function fetchStageText(stage, onDone) {
  if (!stage) return "";
  if (typeof stage.text === "string") {
    textStageCache.set(stage.id, stage.text);
    return stage.text;
  }
  if (textStageCache.has(stage.id)) return textStageCache.get(stage.id);
  if (stage.file && !textStageFetching.has(stage.id)) {
    textStageFetching.add(stage.id);
    fetch(media(stage.file))
      .then(res => res.ok ? res.text() : "")
      .then(text => {
        textStageCache.set(stage.id, text);
        textStageFetching.delete(stage.id);
        if (onDone) onDone(text);
        else renderRecipeCards();
      })
      .catch(() => { textStageFetching.delete(stage.id); });
  }
  return null;
}

function imageChoices(select, value, optional = false, includeLarge = false, followSelected = false, emptyLabel = "None") {
  select.replaceChildren();
  const rawNormalized = value === "none" ? "" : value;
  const normalized = rawNormalized.startsWith("recipe:") ? resolveInputStageRef(rawNormalized) : rawNormalized;
  if (followSelected) select.add(new Option("Selected · " + ($("selected-label").textContent || "source"), "selected"));
  if (optional || normalized === "") select.add(new Option(emptyLabel, ""));
  select.add(new Option("Original source", "source"));
  for (const stage of project.stages) {
    if ((stage.media_type || "image") !== "image" || stage.operation === "segment" || (!includeLarge && (stage.width !== project.width || stage.height !== project.height))) continue;
    select.add(new Option(stageLabel(stage) + " · " + stage.id.slice(0, 6), stage.id));
  }
  if (normalized && normalized.startsWith("recipe:")) {
    select.add(new Option("Wired: " + recipeTitleForId(normalized.slice(7)), normalized));
  }
  select.value = [...select.options].some(o => o.value === normalized) ? normalized : (optional || normalized === "") ? "" : "source";
}

function videoChoices(select, value, optional = false, emptyLabel = "None") {
  select.replaceChildren();
  const rawNormalized = value === "none" ? "" : value;
  const normalized = rawNormalized.startsWith("recipe:")
    ? resolveInputStageRef(rawNormalized, { allowVideo: true })
    : rawNormalized;
  if (optional || normalized === "") select.add(new Option(emptyLabel, ""));
  for (const stage of project.stages || []) {
    if (stage.media_type !== "video") continue;
    select.add(new Option(stageLabel(stage) + " · " + stage.id.slice(0, 6), stage.id));
  }
  if (normalized && normalized.startsWith("recipe:")) {
    select.add(new Option("Wired: " + recipeTitleForId(normalized.slice(7)), normalized));
  }
  select.value = [...select.options].some(o => o.value === normalized) ? normalized : "";
}

function recipeInputs(item, definition) {
  if (Array.isArray(item.inputs)) return item.inputs;
  if (item.input !== undefined) return (item.input === "" || item.input === "none") ? [] : [item.input];
  const def = definition || recipeDefinitions.find(r => r.id === item.type);
  if (def?.optional_input || def?.image_optional || def?.text_only) return [];
  return [project?.active_base || "source"];
}

function defaultCollageLayout(count, preset = "grid") {
  const presets = {
    grid: [
      { x: 0.04, y: 0.06, w: 0.44, z: 0 },
      { x: 0.52, y: 0.06, w: 0.44, z: 1 },
      { x: 0.04, y: 0.52, w: 0.44, z: 2 },
      { x: 0.52, y: 0.52, w: 0.44, z: 3 },
    ],
    row: [
      { x: 0.03, y: 0.18, w: 0.29, z: 0 },
      { x: 0.35, y: 0.18, w: 0.29, z: 1 },
      { x: 0.67, y: 0.18, w: 0.29, z: 2 },
      { x: 0.35, y: 0.55, w: 0.29, z: 3 },
    ],
    hero: [
      { x: 0.04, y: 0.06, w: 0.62, z: 0 },
      { x: 0.7, y: 0.06, w: 0.26, z: 1 },
      { x: 0.7, y: 0.38, w: 0.26, z: 2 },
      { x: 0.7, y: 0.68, w: 0.26, z: 3 },
    ],
    stack: [
      { x: 0.06, y: 0.06, w: 0.5, z: 0 },
      { x: 0.28, y: 0.22, w: 0.48, z: 1 },
      { x: 0.46, y: 0.4, w: 0.48, z: 2 },
      { x: 0.12, y: 0.52, w: 0.42, z: 3 },
    ],
  };
  const chosen = presets[preset] || presets.grid;
  return chosen.slice(0, Math.max(1, count)).map((l) => ({ ...l }));
}

function buildRecipeRequest(item, definition) {
  const allowVideo = !!definition.video_input;
  const rawSelected = definition.text_only ? [] : recipeInputs(item, definition).filter(Boolean);
  const selected = rawSelected.map((ref) => resolveInputStageRef(ref, { allowVideo }));
  const req = {
    id: project.id,
    operation: definition.operation,
    recipe_id: item.id,
    endpoint: item.endpoint,
    prompt: item.prompt,
    seed: definition.text_only ? crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff : 421,
  };
  if (selected[0]) {
    req.input_stage = selected[0];
    req.stage = selected[0];
  }
  if (selected.length) req.stages = selected;
  if (item.reference_file) req.reference_file = item.reference_file;
  if (item.reference_source) {
    const resolvedRef = resolveInputStageRef(item.reference_source);
    if (resolvedRef && resolvedRef !== "none") req.reference_stage = resolvedRef;
  }
  if (definition.operation === "local_crop" && item.crop_rect) {
    req.crop_rect = item.crop_rect;
  }
  if (definition.operation === "local_collage" && item.collage_layout) {
    req.collage_layout = item.collage_layout;
  }
  if (definition.operation === "local_last_frame") {
    req.frame_position = item.frame_position || "last";
    if (item.frame_time !== undefined && item.frame_time !== null && Number.isFinite(Number(item.frame_time))) {
      req.frame_time = Number(item.frame_time);
    }
  }
  if (["text_image", "text_image_four", "sketch_render", "render", "edit", "remove", "multi_ref", "outpaint", "text_video", "ref_video"].includes(definition.operation)) {
    if (item.aspect_ratio && item.aspect_ratio !== "auto") {
      req.aspect_ratio = item.aspect_ratio;
    } else if (definition.operation === "outpaint") {
      req.aspect_ratio = "16:9";
    }
    if (item.seed !== undefined && item.seed !== "" && item.seed !== null && Number.isFinite(Number(item.seed))) {
      req.seed = Math.max(0, Math.floor(Number(item.seed)));
    }
  }
  if (definition.operation === "camera_angle") {
    req.horizontal_angle = Number.isFinite(Number(item.horizontal_angle)) ? Number(item.horizontal_angle) : 45;
    req.vertical_angle = Number.isFinite(Number(item.vertical_angle)) ? Number(item.vertical_angle) : 0;
    req.zoom = Number.isFinite(Number(item.zoom)) ? Number(item.zoom) : 5;
  }
  if (definition.operation === "relight") {
    req.lighting_style = item.lighting_style || "golden_hour";
    req.light_direction = item.light_direction || "side";
  }
  if (definition.operation === "llm_partner") {
    req.provider = item.provider || "gemini";
    req.system_role = item.system_role || "Prompt Director";
    req.endpoint = req.provider === "llm"
      ? (isLocalLlmConfigured() ? "ollama-local" : "openai-compatible")
      : (item.endpoint || definition.endpoint || "gemini-2.5-flash");
  }
  if (item.prompt_source) req.prompt_source = item.prompt_source;
  return req;
}

async function addRecipe(definition, inputStage = null, customPosition = null) {
  if (!project) throw new Error("Board is still loading. Try again in a moment.");
  if (typeof recordCanvasUndo === "function") recordCanvasUndo();
  project.canvas.recipes ||= [];
  const id = "recipe-" + crypto.randomUUID();
  const index = project.canvas.recipes.length;
  const pos = customPosition
    ? { x: Math.max(0, Math.round(customPosition.x)), y: Math.max(0, Math.round(customPosition.y)) }
    : { x: 400 + (index % 3) * 340, y: 48 + Math.floor(index / 3) * 380 };
  const isTextInput = inputStage?.media_type === "text";
  const hasVisibleSource = !$("source-card")?.hidden;
  const defaultInput = (definition.optional_input || definition.image_optional || definition.text_only || definition.utility_node || definition.video_input)
    ? ""
    : (definition.media_type ? "selected" : (hasVisibleSource ? (project.active_base || "source") : ""));
  const item = {
    id,
    type: definition.id,
    input: isTextInput ? "" : (inputStage?.id || defaultInput),
    prompt: definition.prompt || "",
    endpoint: definition.endpoint,
    position: pos,
  };
  if (definition.multi_inputs) {
    item.inputs = inputStage && !isTextInput ? [inputStage.id] : [];
  }
  if (definition.operation === "local_collage") {
    item.collage_layout = { bg: "dark", layers: defaultCollageLayout(2, "grid") };
  }
  if (definition.operation === "camera_angle") {
    item.horizontal_angle = 45;
    item.vertical_angle = 0;
    item.zoom = 5;
  }
  if (definition.operation === "outpaint") {
    item.aspect_ratio = "16:9";
  }
  if (definition.operation === "relight") {
    item.lighting_style = "golden_hour";
    item.light_direction = "side";
  }
  if (definition.operation === "local_crop") {
    item.crop_rect = { x: 0.15, y: 0.15, w: 0.7, h: 0.7 };
  }
  if (definition.operation === "local_last_frame") {
    item.frame_position = "last";
  }
  if (definition.operation === "local_video_join") {
    item.inputs = inputStage && !isTextInput ? [inputStage.id, ""] : ["", ""];
  }
  if (definition.operation === "wipe_compare") {
    item.inputs = inputStage && !isTextInput ? [inputStage.id, ""] : ["", ""];
    item.wipe_pos = 50;
  }
  if (definition.operation === "sticky_note") {
    item.note_color = "yellow";
    item.title = "Note";
  }
  if (definition.operation === "section_frame") {
    item.title = "Exploration";
    item.frame_color = "default";
    item.frame_size = { w: 540, h: 380 };
  }
  if (isTextInput) {
    item.prompt_source = inputStage.id;
    const rid = inputStage.id.startsWith("recipe:") ? inputStage.id.slice(7) : inputStage.recipe_id;
    const srcRecipe = rid ? project.canvas.recipes.find((r) => r.id === rid) : null;
    if (srcRecipe?.type === "prompt-node") {
      item.prompt = srcRecipe.prompt || "";
    } else {
      const llmStage = rid ? project.stages.filter(s => s.recipe_id === rid && s.media_type === "text").at(-1) : null;
      const cached = llmStage && fetchStageText(llmStage);
      if (cached) item.prompt = cached;
    }
  }
  if (definition.operation === "llm_partner") {
    item.provider = definition.provider || "gemini";
    item.system_role = (definition.system_roles || [])[0] || "Prompt Director";
    item.endpoint = item.provider === "llm" ? (isLocalLlmConfigured() ? "ollama-local" : "openai-compatible") : (definition.endpoint || "gemini-2.5-flash");
  }
  if (definition.operation === "compare") {
    const candidates = project.stages.filter(s => ["render_a", "render_b"].includes(s.operation));
    item.inputs = candidates.length >= 2 ? candidates.slice(-2).map(s => s.id) : ["source", project.active_base || "source"];
    if (inputStage && !isTextInput) item.inputs = [inputStage.id, "source"];
  }
  project.canvas.recipes.push(item);
  $("recipes-dialog").close();
  render();
  const spawnedCard = document.getElementById(item.id);
  if (spawnedCard) {
    spawnedCard.classList.add("just-spawned");
    const clearAnim = () => spawnedCard.classList.remove("just-spawned");
    spawnedCard.addEventListener("animationend", clearAnim, { once: true });
    setTimeout(clearAnim, 420);
  }
  if (!customPosition) focusRecipe(item.id);
  await saveCanvas();
  return item;
}

function openRecipeLibrary(stage = null, dropPos = null) {
  linkedStage = stage;
  pendingDropPosition = dropPos || null;
  if (stage?.media_type === "text") {
    $("recipe-link").textContent = "Connect text output as the prompt for the new node.";
  } else if (stage?.media_type === "video") {
    $("recipe-link").textContent = "Connect " + stageLabel(stage) + " as the input video.";
  } else {
    $("recipe-link").textContent = stage ? "Connect " + (stage.id === "source" ? "Original source" : stageLabel(stage)) + " as the input." : "";
  }
  $("recipe-link").hidden = !stage;
  $("recipe-search").value = "";
  $("recipe-group").value = "All";
  renderRecipeLibrary();
  $("recipes-dialog").showModal();
}

function latestBatch(item) {
  const saved = project.stages.filter(stage => stage.recipe_id === item.id);
  const selected = window.selectedStageForRecipe(item.id) || saved.at(-1);
  const batch = selected?.batch_id;
  return batch ? saved.filter(stage => stage.batch_id === batch) : [];
}

function renderVariations(container, variants) {
  const key = variants.map(stage => stage.id).join(" ");
  if (container.dataset.batch !== key) {
    container.dataset.batch = key;
    container.replaceChildren();
    for (const stage of variants) {
      const tile = element("div", undefined, "variation");
      if (stage.map_type) {
        tile.append(element("span", String(stage.map_type).toUpperCase(), "map-type-badge"));
      }
      const image = element("img");
      image.alt = stageLabel(stage); image.src = media(stage.file);
      image.style.cursor = "zoom-in";
      image.title = "Inspect full-resolution variation";
      image.onclick = () => { if (typeof openLightbox === "function") openLightbox(stage); };
      image.onload = arrange;
      const choose = element("button", stage.variation && variants.length > 1 ? "Pick " + stage.variation : "Pick");
      choose.dataset.pick = stage.id;
      choose.onclick = guarded(() => pick(stage.id));
      const send = element("button");
      setButtonContent(send, "send", "Send", 12);
      send.setAttribute("aria-label", "Send " + stageLabel(stage) + " to node");
      send.onclick = () => openRecipeLibrary(stage);
      tile.append(image, choose, send);
      container.append(tile);
    }
  }
  for (const button of container.querySelectorAll("[data-pick]")) {
    button.setAttribute("aria-pressed", String(button.dataset.pick === project.active_base));
  }
}

function focusRecipe(id) {
  const card = document.getElementById(id);
  if (!card) return;
  view.zoom = Math.max(0.55, Math.min(1, (viewport.clientHeight - 100) / Math.max(240, card.offsetHeight)));
  view.x = viewport.clientWidth / 2 - (card.offsetLeft + card.offsetWidth / 2) * view.zoom;
  view.y = Math.max(24, (viewport.clientHeight - 72 - card.offsetHeight * view.zoom) / 2) - card.offsetTop * view.zoom;
  arrange(); saveSoon();
}

function openInspector(recipeId) {
  inspectedRecipeId = recipeId;
  renderInspector();
  $("inspector").hidden = false;
  document.querySelectorAll(".node.inspected").forEach(n => n.classList.remove("inspected"));
  document.getElementById(recipeId)?.classList.add("inspected");
}

function renderInspector() {
  const host = $("inspector-body");
  if (!host || !project || !inspectedRecipeId) return;
  const item = project.canvas?.recipes?.find(r => r.id === inspectedRecipeId);
  const definition = item && recipeDefinitions.find(r => r.id === item.type);
  if (!item || !definition) {
    $("inspector").hidden = true;
    inspectedRecipeId = null;
    return;
  }

  $("inspector-title").textContent = definition.title;
  host.replaceChildren();
  host.append(element("p", definition.description));

  const stage = window.selectedStageForRecipe(item.id);
  const isTextMedia = definition.media_type === "text";
  const isOptional = !!(definition.optional_input || definition.image_optional);

  // Input link controls
  const inputSection = element("div", undefined, "inspector-section");
  const isVideoInput = !!definition.video_input;
  const isVideoJoin = definition.operation === "local_video_join";
  const isMultiRef = !!definition.multi_inputs;
  const selected = recipeInputs(item, definition);
  const joinSlotCount = isVideoJoin
    ? Math.max(2, Math.min(6, selected.every(Boolean) && selected.length < 6 ? selected.length + 1 : selected.length))
    : isMultiRef
      ? Math.max(2, Math.min(definition.multi_inputs, selected.filter(Boolean).length + 1))
      : 1;
  const count = definition.text_only ? 0 : definition.operation === "compare" ? 4 : (isVideoJoin || isMultiRef) ? joinSlotCount : 1;
  const emptyLabel = definition.operation === "llm_partner"
    ? "None (text only)"
    : isVideoInput
      ? "None (wire or pick video clip)"
      : isMultiRef
        ? "None (optional reference)"
        : isOptional ? "None (text to image)" : "None (disconnected)";
  if (count > 0) {
    const fields = [];
    for (let index = 0; index < count; index++) {
      const lblText = isVideoJoin
        ? "Video clip " + (index + 1) + (index < 2 ? "" : " (optional)")
        : isVideoInput
          ? "Input video"
          : isMultiRef
            ? "Reference " + (index + 1) + (index === 0 ? "" : " (optional)")
            : count > 1
              ? "Input image " + (index + 1)
              : (isOptional ? "Input image (optional)" : "Input image");
      const lbl = element("label", lblText);
      const sel = element("select");
      if (isVideoInput) {
        videoChoices(sel, selected[index] || "", index >= 2 || isOptional || isVideoJoin, emptyLabel);
      } else {
        imageChoices(sel, selected[index] || "", (isMultiRef && index > 0) || index >= 2 || isOptional, allowsLarge(definition), !!definition.media_type && !isTextMedia, emptyLabel);
      }
      sel.onchange = () => {
        if (count > 1) item.inputs = fields.map(f => f.value);
        else item.input = sel.value;
        renderRecipeCards();
        if (isVideoJoin || isMultiRef) renderInspector();
        saveSoon();
        arrange();
      };
      lbl.append(sel);
      inputSection.append(lbl);
      fields.push(sel);
    }
  }

  // Style reference or End Frame controls
  if (definition.reference) {
    const isEndFrame = definition.reference_label === "END";
    const refTitle = isEndFrame ? "End frame" : "Style reference";
    const refLabel = element("label", definition.reference === "optional" ? refTitle + " (optional)" : refTitle);
    const refSelect = element("select");
    refSelect.add(new Option(definition.reference === "optional" ? (isEndFrame ? "No end frame" : "No style reference") : "Choose a reference", ""));
    for (const ref of project.references || []) refSelect.add(new Option(ref.name, ref.file));
    refSelect.value = item.reference_file || "";
    const refPreview = element("img", undefined, "style-reference-preview");
    refPreview.hidden = !refSelect.value;
    if (refSelect.value) refPreview.src = media(refSelect.value);
    refSelect.onchange = () => {
      item.reference_file = refSelect.value;
      refPreview.hidden = !refSelect.value;
      if (refSelect.value) refPreview.src = media(refSelect.value);
      saveSoon();
    };
    const uploadLabel = element("label", "Upload " + refTitle.toLowerCase(), "button");
    const upload = element("input");
    upload.type = "file"; upload.accept = "image/*"; upload.hidden = true;
    upload.onchange = guarded(async () => {
      const file = upload.files[0]; if (!file) return;
      const pid = project.id;
      await saveCanvas();
      const saved = await api("reference", { id: pid, image: await fileData(file), name: file.name });
      if (project?.id !== pid) return;
      project = saved;
      const savedItem = project.canvas.recipes.find(r => r.id === item.id);
      if (savedItem) savedItem.reference_file = project.references.at(-1).file;
      render();
      renderInspector();
      await saveCanvas();
    });
    uploadLabel.append(upload);
    refLabel.append(refSelect);
    inputSection.append(refLabel, uploadLabel, refPreview);
  }

  if (inputSection.children.length) host.append(inputSection);

  // Style presets & sibling prompt sync
  if (definition.prompt !== undefined || definition.text_only) {
    const promptSection = element("div", undefined, "inspector-section");
    promptSection.append(element("p", "Style presets", "inspector-label-sm"));
    const chips = element("div", undefined, "preset-chips");
    for (const preset of window.PROMPT_PRESETS || []) {
      const chip = element("button", preset.label, "preset-chip");
      chip.type = "button";
      chip.classList.toggle("active", (item.prompt || "").trim() === preset.prompt.trim());
      chip.onclick = () => {
        item.prompt = preset.prompt;
        const parts = recipeNodes.get(item.id);
        if (parts?.prompt) parts.prompt.value = preset.prompt;
        renderInspector();
        saveSoon();
        if (typeof showStatus === "function") showStatus("Applied preset: " + preset.label);
      };
      chips.append(chip);
    }
    promptSection.append(chips);

    const siblings = (project.canvas?.recipes || []).filter(r => r.id !== item.id && r.type === item.type);
    if (siblings.length > 0) {
      const syncBtn = element("button");
      syncBtn.type = "button";
      setButtonContent(syncBtn, "layers", "Sync prompt to all " + (siblings.length + 1) + " " + definition.title + " cards", 13);
      syncBtn.onclick = guarded(() => syncPromptToSiblings(item, definition));
      promptSection.append(syncBtn);
    }
    host.append(promptSection);
  }

  // Camera Angle, Outpaint & Relight parameter controls in Inspector
  if (definition.operation === "camera_angle") {
    const camSection = element("div", undefined, "inspector-section");
    camSection.append(element("p", "Camera orbit", "inspector-label-sm"));
    const makeRange = (labelText, key, min, max, step, unit, defVal) => {
      const wrap = element("label");
      const head = element("span", `${labelText}: ${Number(item[key] ?? defVal)}${unit}`);
      const inp = element("input");
      inp.type = "range"; inp.min = String(min); inp.max = String(max); inp.step = String(step);
      inp.value = String(item[key] ?? defVal);
      inp.oninput = () => {
        item[key] = Number(inp.value);
        head.textContent = `${labelText}: ${item[key]}${unit}`;
        saveSoon();
      };
      wrap.append(head, inp);
      return wrap;
    };
    camSection.append(
      makeRange("Horizontal orbit", "horizontal_angle", 0, 360, 15, "°", 45),
      makeRange("Vertical tilt", "vertical_angle", -30, 90, 5, "°", 0),
      makeRange("Zoom", "zoom", 0, 10, 1, "", 5),
    );
    host.append(camSection);
  }
  if (definition.operation === "relight") {
    const relightSection = element("div", undefined, "inspector-section");
    const dirLabel = element("label", "Light direction");
    const dirSel = element("select");
    for (const [val, textLabel] of [["side", "Side"], ["front", "Front"], ["top-down", "Top-down"], ["bottom", "Bottom"]]) {
      dirSel.add(new Option(textLabel, val));
    }
    dirSel.value = item.light_direction || "side";
    dirSel.onchange = () => { item.light_direction = dirSel.value; saveSoon(); };
    dirLabel.append(dirSel);
    relightSection.append(dirLabel);
    host.append(relightSection);
  }

  // Aspect ratio & seed controls
  if (["text_image", "text_image_four", "sketch_render", "render", "edit", "remove", "multi_ref", "outpaint", "text_video", "ref_video"].includes(definition.operation)) {
    const genSection = element("div", undefined, "inspector-section");
    genSection.append(element("p", definition.operation === "outpaint" ? "Target aspect / framing" : "Aspect ratio", "inspector-label-sm"));
    const ratioChips = element("div", undefined, "preset-chips");
    const currentRatio = item.aspect_ratio || (definition.operation === "outpaint" ? "16:9" : "auto");
    const ratios = definition.operation === "outpaint"
      ? ["16:9", "9:16", "4:3", "3:4", "1:1", "21:9", "zoom-out"]
      : ["text_video", "ref_video"].includes(definition.operation)
        ? ["auto", "16:9", "9:16", "4:3", "1:1", "21:9"]
        : ["auto", "16:9", "4:3", "1:1", "3:4", "9:16"];
    for (const ratio of ratios) {
      const chip = element("button", ratio === "auto" ? "Auto" : ratio === "zoom-out" ? "Zoom Out" : ratio, "preset-chip");
      chip.type = "button";
      chip.classList.toggle("active", currentRatio === ratio);
      chip.onclick = () => {
        item.aspect_ratio = ratio;
        renderRecipeCards();
        renderInspector();
        saveSoon();
      };
      ratioChips.append(chip);
    }
    genSection.append(ratioChips);

    const seedLabel = element("label", "Seed");
    const seedRow = element("div", undefined, "seed-row");
    const seedInput = element("input");
    seedInput.type = "number";
    seedInput.min = "0";
    seedInput.max = "2147483647";
    seedInput.placeholder = "Default (421)";
    seedInput.value = (item.seed !== undefined && item.seed !== null && item.seed !== "") ? String(item.seed) : "";
    seedInput.oninput = () => {
      const raw = seedInput.value.trim();
      if (raw === "") {
        delete item.seed;
      } else {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) item.seed = Math.max(0, Math.floor(parsed));
      }
      saveSoon();
    };
    const randomBtn = element("button");
    randomBtn.type = "button";
    setButtonContent(randomBtn, "dice", "Randomize", 13);
    randomBtn.onclick = () => {
      const nextSeed = crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
      item.seed = nextSeed;
      seedInput.value = String(nextSeed);
      saveSoon();
    };
    seedRow.append(seedInput, randomBtn);
    seedLabel.append(seedRow);
    genSection.append(seedLabel);
    host.append(genSection);
  }

  // Actions section
  const actionSection = element("div", undefined, "inspector-section");
  const hasUpstream = [item.input, ...(Array.isArray(item.inputs) ? item.inputs : []), item.reference_source, item.prompt_source]
    .some((v) => typeof v === "string" && v.startsWith("recipe:"));
  if (hasUpstream && !["image_node", "prompt_node", "sticky_note", "section_frame", "wipe_compare"].includes(definition.operation) && typeof window.runChainToCard === "function") {
    const chainBtn = element("button", undefined, "primary-btn");
    setButtonContent(chainBtn, "sparkles", "Run Chain to Here", 13);
    chainBtn.onclick = guarded(() => window.runChainToCard(item.id));
    actionSection.append(chainBtn);
  }
  if (definition.mask || definition.operation === "segment" || definition.operation === "background") {
    const maskBtn = element("button", "Edit Selection Mask");
    maskBtn.onclick = guarded(async () => {
      const resolved = resolveInputStageRef(item.input);
      await pick(!resolved || resolved === "source" ? null : resolved);
      await openMask();
    });
    actionSection.append(maskBtn);
  }
  if (stage && !isTextMedia && !definition.text_only && (stage.media_type || "image") === "image" && stage.operation !== "segment") {
    if (stage.width === project.width && stage.height === project.height) {
      const useBtn = element("button", "Set as active selection");
      useBtn.onclick = guarded(async () => { await pick(stage.id); });
      actionSection.append(useBtn);
    }
    actionSection.append(element("p", "Next step", "inspector-label-sm"));
    const nextGrid = element("div", undefined, "next-step-grid");
    const nextSpecs = [
      { label: "Image Edit", id: "image-edit", op: "render", icon: "edit" },
      { label: "From Refs", id: "multi-ref", op: "multi_ref", icon: "layers" },
      { label: "Change Angle", id: "camera-angle", op: "camera_angle", icon: "box" },
      { label: "Expand", id: "outpaint", op: "outpaint", icon: "maximize2" },
      { label: "Relight", id: "relight", op: "relight", icon: "sparkles" },
      { label: "Describe Image", id: "describe-image", op: "describe_image", icon: "sparkles" },
      { label: "Masked Edit", op: "edit", icon: "mask" },
      { label: "Depth", op: "depth", icon: "layers" },
      { label: "Video", op: "video", icon: "video" },
      { label: "3D Mesh", op: "mesh", icon: "box" },
      { label: "Upscale 2×", op: "upscale", icon: "sparkles" },
    ];
    for (const spec of nextSpecs) {
      const targetDef = spec.id
        ? recipeDefinitions.find(r => r.id === spec.id)
        : (recipeDefinitions.find(r => r.operation === spec.op && !r.advanced) ||
           recipeDefinitions.find(r => r.operation === spec.op));
      if (!targetDef) continue;
      const btn = element("button");
      btn.type = "button";
      setButtonContent(btn, spec.icon, spec.label, 12);
      btn.onclick = guarded(async () => {
        const nextPos = {
          x: Math.max(0, Math.round((item.position?.x || 400) + 340)),
          y: Math.max(0, Math.round(item.position?.y || 48)),
        };
        const created = await addRecipe(targetDef, stage, nextPos);
        if (created) {
          focusRecipe(created.id);
          if (typeof selectCard === "function") selectCard(created.id);
        }
      });
      nextGrid.append(btn);
    }
    actionSection.append(nextGrid);

    const compareNextBtn = element("button");
    compareNextBtn.type = "button";
    setButtonContent(compareNextBtn, "columns", "Compare Models from output…", 13);
    compareNextBtn.onclick = () => {
      if (typeof openFanoutDialog === "function") {
        openFanoutDialog({
          operation: "sketch_render",
          prompt: item.prompt || "",
          inputStage: stage.id,
          sourceCardId: item.id,
          label: definition.title,
        });
      }
    };
    actionSection.append(compareNextBtn);

    const sendBtn = element("button", "Send output to other node…");
    sendBtn.onclick = () => openRecipeLibrary(stage);
    actionSection.append(sendBtn);
  }
  if (stage?.media_type === "mesh") {
    const meshBtn = element("button", "Inspect 3D Model");
    meshBtn.onclick = guarded(() => openMesh(stage));
    actionSection.append(meshBtn);
  }
  const isPbrOp = ["pbr_text", "pbr_extract"].includes(definition.operation);
  const pbrBatch = isPbrOp ? latestBatch(item) : [];
  if (isPbrOp && pbrBatch.length > 0) {
    const pbrZip = element("a", "Download PBR Material Pack (.zip)", "button primary-btn");
    pbrZip.href = "/edit-workspace/pbr-pack?id=" + encodeURIComponent(project.id) + "&recipe=" + encodeURIComponent(item.id) + (pbrBatch[0]?.batch_id ? "&batch=" + encodeURIComponent(pbrBatch[0].batch_id) : "");
    pbrZip.download = "";
    actionSection.append(pbrZip);
  }
  if (stage && !definition.text_only) {
    const dl = element("a", definition.media_type === "video" ? "Download MP4" : definition.media_type === "mesh" ? "Download GLB" : isTextMedia ? "Download TXT" : "Download PNG", "button");
    dl.href = media(stage.file);
    dl.download = "";
    actionSection.append(dl);
  }
  if ((definition.media_type && !isTextMedia && !["local_last_frame", "local_video_join"].includes(definition.operation)) || definition.setup_check) {
    const setupStatus = element("p");
    const checkBtn = element("button", "Check setup (local)");
    checkBtn.onclick = guarded(async () => {
      await saveCanvas();
      const checked = await api("prepare", buildRecipeRequest(item, definition));
      const count = checked.planned_image_uploads;
      setupStatus.textContent = "Ready · " + count + (count === 1 ? " upload" : " uploads") + " / 1 job (" + checked.input_file + ").";
    });
    actionSection.append(checkBtn, setupStatus);
  }
  const comfyBtn = element("button", "Open in ComfyUI (Glass Box)");
  comfyBtn.onclick = guarded(async () => {
    await openInComfy({ ...buildRecipeRequest(item, definition), ...(stage ? { stage_id: stage.id } : {}) });
  });
  actionSection.append(comfyBtn);
  host.append(actionSection);
}

function makeRecipeCard(item, definition) {
  const op = definition.operation;
  const isLlm = op === "llm_partner";
  const isTextMedia = definition.media_type === "text" && op !== "prompt_node";
  const isImageNode = op === "image_node";
  const isPromptNode = op === "prompt_node";
  const isCropNode = op === "local_crop";
  const isWipeNode = op === "wipe_compare";
  const isWorld = op === "fal_world";
  const isSticky = op === "sticky_note";
  const isFrame = op === "section_frame";
  const card = element("section", undefined, "node recipe-node");
  card.id = item.id; card.dataset.node = item.id;
  card.dataset.operation = op;
  if (isImageNode) card.classList.add("is-image-node");
  if (isPromptNode) card.classList.add("is-prompt-node");
  if (isSticky) {
    card.classList.add("is-sticky-note");
    card.dataset.noteColor = item.note_color || "yellow";
  }
  if (isFrame) {
    card.classList.add("is-section-frame");
    card.dataset.frameColor = item.frame_color || "default";
    const fsize = item.frame_size || { w: 540, h: 380 };
    card.style.width = fsize.w + "px";
    card.style.height = fsize.h + "px";
  }
  if (item.hero && !isSticky && !isFrame) card.classList.add("is-hero");
  card.addEventListener("pointerdown", (e) => {
    if (e.shiftKey) return;
    if (typeof selectedCardIds !== "undefined" && selectedCardIds.has(item.id)) return;
    if (typeof selectCard === "function") selectCard(item.id);
  });

  const quickbar = element("div", undefined, "card-quickbar");
  quickbar.onpointerdown = (event) => event.stopPropagation();
  const makeQuickBtn = (iconName, fallback, title, onClick) => {
    const btn = element("button", undefined, "quickbar-btn");
    btn.type = "button";
    btn.title = title;
    btn.setAttribute("aria-label", title + " " + definition.title);
    setButtonContent(btn, iconName, typeof uiIcon === "function" ? "" : fallback, 13);
    btn.onpointerdown = (event) => event.stopPropagation();
    btn.onclick = onClick;
    return btn;
  };
  const duplicateBtn = makeQuickBtn("copy", "Dup", "Duplicate card (Ctrl+D)", guarded(() => duplicateRecipe(item)));
  const quickHeroBtn = element("button", item.hero ? "1×" : "2×", "quickbar-btn hero-size-btn");
  quickHeroBtn.type = "button";
  quickHeroBtn.title = "Toggle 1× / 2× Hero size";
  quickHeroBtn.setAttribute("aria-label", "Toggle 1× / 2× Hero size for " + definition.title);
  quickHeroBtn.onpointerdown = (event) => event.stopPropagation();
  quickHeroBtn.onclick = guarded(async () => {
    item.hero = !item.hero;
    card.classList.toggle("is-hero", !!item.hero);
    quickHeroBtn.textContent = item.hero ? "1×" : "2×";
    arrange();
    await saveCanvas();
  });
  quickHeroBtn.hidden = isSticky || isFrame;
  const quickSyncBtn = makeQuickBtn("layers", "Sync", "Sync prompt to sibling cards", guarded(() => syncPromptToSiblings(item, definition)));
  quickSyncBtn.hidden = true;
  const quickInspectBtn = makeQuickBtn("sliders", "Cfg", "Inspect inputs & parameters", () => openInspector(item.id));
  quickInspectBtn.hidden = isSticky || isFrame;
  const quickComfyBtn = makeQuickBtn("comfy", "Comfy", "Open in ComfyUI", guarded(async () => {
    const stage = window.selectedStageForRecipe(item.id);
    await openInComfy({ ...buildRecipeRequest(item, definition), ...(stage ? { stage_id: stage.id } : {}) });
  }));
  quickComfyBtn.hidden = isSticky || isFrame || isImageNode || isPromptNode || isWipeNode || isWorld;
  const quickCopyBtn = makeQuickBtn("clipboard", "Copy", "Copy image to clipboard", guarded(async () => {
    const stage = window.selectedStageForRecipe(item.id);
    if (!stage?.file || typeof window.copyImageToClipboard !== "function") return;
    await window.copyImageToClipboard(media(stage.file));
  }));
  quickCopyBtn.hidden = true;
  const quickExpandBtn = makeQuickBtn("expand", "Full", "Inspect full-resolution image", () => {
    const parts = recipeNodes.get(item.id);
    if (parts?.activeStage && typeof openLightbox === "function") openLightbox(parts.activeStage, parts.beforeStage);
  });
  quickExpandBtn.hidden = true;
  let toggleMarkupMode = () => {};
  const quickMarkupBtn = makeQuickBtn("pen", "Draw", "Redline markup — draw directly on card", () => {
    toggleMarkupMode();
  });
  quickMarkupBtn.hidden = true;
  const quickDownloadBtn = element("a", undefined, "quickbar-btn quickbar-download");
  quickDownloadBtn.title = "Download result";
  quickDownloadBtn.setAttribute("aria-label", "Download " + definition.title + " result");
  quickDownloadBtn.download = "";
  quickDownloadBtn.hidden = true;
  setButtonContent(quickDownloadBtn, "download", typeof uiIcon === "function" ? "" : "DL", 13);
  quickDownloadBtn.onpointerdown = (event) => event.stopPropagation();
  const removeBtn = makeQuickBtn("trash", "×", "Remove card", guarded(() => removeRecipe(item.id)));
  if (isSticky) {
    const swatches = element("div", undefined, "note-swatch-row");
    for (const sw of ["yellow", "cyan", "coral", "neutral"]) {
      const sb = element("button", "", "note-swatch-btn");
      sb.type = "button";
      sb.dataset.swatch = sw;
      sb.title = "Note color: " + sw;
      sb.onclick = (e) => {
        e.stopPropagation();
        item.note_color = sw;
        card.dataset.noteColor = sw;
        saveSoon();
      };
      swatches.append(sb);
    }
    quickbar.append(swatches);
  }
  quickbar.append(duplicateBtn, quickHeroBtn, quickSyncBtn, quickExpandBtn, quickMarkupBtn, quickInspectBtn, quickComfyBtn, quickCopyBtn, quickDownloadBtn, removeBtn);
  card.append(quickbar);

  const heading = element("h2", undefined, "node-title");
  if (!isImageNode && !isPromptNode && !isSticky && !isFrame && (!definition.text_only || definition.prompt)) {
    heading.append(element("span", undefined, "port in"));
  }
  if (definition.reference) {
    const refPort = element("span", undefined, "port in port-ref");
    const refPortLabel = definition.reference_label || "REF";
    refPort.dataset.port = "ref";
    refPort.dataset.portLabel = refPortLabel;
    refPort.title = refPortLabel === "END"
      ? "End Frame input — wire an Image card here for First→Last Frame morph"
      : "Style Reference input — wire any Image card here";
    card.append(refPort);
  }
  const dot = element("span", undefined, "node-dot " + recipeDotClass(definition));
  dot.setAttribute("aria-hidden", "true");
  heading.append(dot);
  let titleSpan, frameTitleInput;
  if (isFrame) {
    frameTitleInput = element("input", undefined, "frame-title-input");
    frameTitleInput.type = "text";
    frameTitleInput.value = item.title || "Exploration";
    frameTitleInput.maxLength = 80;
    frameTitleInput.onpointerdown = (e) => e.stopPropagation();
    frameTitleInput.oninput = () => { item.title = frameTitleInput.value; saveSoon(); };
    heading.append(frameTitleInput);
  } else {
    titleSpan = element("span", item.title || definition.title);
    heading.append(titleSpan);
  }
  const costBadge = element("span", recipeCostBadge(item, definition), "cost-badge");
  if (isSticky || isFrame) {
    costBadge.hidden = true;
  }
  heading.append(costBadge);
  if (!isSticky && !isFrame && !isWipeNode) {
    heading.append(element("span", undefined, "port out"));
  }
  card.append(heading);

  if (isFrame) {
    const resizeGrip = element("div", undefined, "frame-resize-handle");
    resizeGrip.title = "Drag to resize frame";
    card.append(resizeGrip);
    $("board").append(card);
    recipeNodes.set(item.id, {
      item, definition, card, frameTitleInput, costBadge,
      duplicateBtn, quickHeroBtn, removeBtn, variants: element("div"),
      emptyBox: element("div"), image: element("img"), video: element("video"),
      updateRunButtonLabel: () => {},
    });
    return recipeNodes.get(item.id);
  }

  if (isSticky) {
    const noteBody = element("div", undefined, "node-body");
    const noteArea = element("textarea", undefined, "sticky-note-textarea");
    noteArea.placeholder = "Write a note or workshop callout…";
    noteArea.value = item.prompt || "";
    noteArea.onpointerdown = (e) => e.stopPropagation();
    noteArea.oninput = () => { item.prompt = noteArea.value; saveSoon(); };
    noteBody.append(noteArea);
    card.append(noteBody);
    $("board").append(card);
    recipeNodes.set(item.id, {
      item, definition, card, prompt: noteArea, costBadge,
      duplicateBtn, quickHeroBtn, removeBtn, variants: element("div"),
      emptyBox: element("div"), image: element("img"), video: element("video"),
      updateRunButtonLabel: () => {},
    });
    return recipeNodes.get(item.id);
  }

  if (isPromptNode) {
    const pBody = element("div", undefined, "node-body");
    const pArea = element("textarea", undefined, "prompt-node-input");
    pArea.placeholder = "Master prompt — wire the + port into multiple cards to drive them together…";
    pArea.value = item.prompt || "";
    pArea.onpointerdown = (e) => e.stopPropagation();
    const syncPill = element("span", "Not wired yet", "prompt-sync-pill");
    pArea.oninput = () => {
      item.prompt = pArea.value;
      const refKey = "recipe:" + item.id;
      for (const child of project?.canvas?.recipes || []) {
        if (child.prompt_source === refKey) {
          child.prompt = item.prompt;
          const cp = recipeNodes.get(child.id);
          if (cp?.prompt && document.activeElement !== cp.prompt) cp.prompt.value = item.prompt;
        }
      }
      saveSoon();
    };
    pBody.append(pArea, syncPill);
    card.append(pBody);
    $("board").append(card);
    recipeNodes.set(item.id, {
      item, definition, card, prompt: pArea, syncPill, costBadge,
      duplicateBtn, quickHeroBtn, quickInspectBtn, removeBtn, variants: element("div"),
      emptyBox: element("div"), image: element("img"), video: element("video"),
      updateRunButtonLabel: () => {},
    });
    return recipeNodes.get(item.id);
  }

  const image = element("img", undefined, "preview"); image.alt = definition.title + " result"; image.hidden = true; image.onload = arrange;
  image.onclick = (event) => {
    if (document.body.classList.contains("studio-mode") && card.classList.contains("has-media") && !card.classList.contains("selected")) {
      event.stopPropagation();
      if (typeof selectCard === "function") selectCard(item.id);
      return;
    }
    const parts = recipeNodes.get(item.id);
    if (parts?.activeStage && typeof openLightbox === "function") {
      openLightbox(parts.activeStage, parts.beforeStage);
    }
  };
  const emptyBox = element("div", definition.title, "placeholder");
  const sketchComparison = definition.operation === "sketch_render" ? element("div", undefined, "sketch-comparison") : null;
  let sketch, renderedSketch;
  if (sketchComparison) {
    const addImage = (label) => {
      const figure = element("figure");
      const img = element("img", undefined, "preview");
      img.alt = label; img.onload = arrange;
      figure.append(img, element("figcaption", label));
      sketchComparison.append(figure);
      return img;
    };
    sketch = addImage("Sketch");
    renderedSketch = addImage("Render");
    renderedSketch.onclick = (event) => {
      if (document.body.classList.contains("studio-mode") && card.classList.contains("has-media") && !card.classList.contains("selected")) {
        event.stopPropagation();
        if (typeof selectCard === "function") selectCard(item.id);
        return;
      }
      const parts = recipeNodes.get(item.id);
      if (parts?.activeStage && typeof openLightbox === "function") {
        openLightbox(parts.activeStage, parts.beforeStage);
      }
    };
    sketch.onclick = (event) => {
      if (document.body.classList.contains("studio-mode") && card.classList.contains("has-media") && !card.classList.contains("selected")) {
        event.stopPropagation();
        if (typeof selectCard === "function") selectCard(item.id);
        return;
      }
      const parts = recipeNodes.get(item.id);
      if (typeof openLightbox !== "function") return;
      if (parts?.activeStage) openLightbox(parts.activeStage, parts.beforeStage);
      else if (parts?.beforeStage) openLightbox(parts.beforeStage);
    };
  }
  const video = element("video", undefined, "preview");
  video.loop = true;
  video.muted = true;
  video.playsInline = true;
  video.controls = false;
  video.preload = "metadata";
  video.hidden = true;
  video.setAttribute("aria-label", definition.title + " video result");

  const videoOverlay = element("div", undefined, "video-overlay-controls");
  videoOverlay.hidden = true;
  videoOverlay.onpointerdown = (event) => event.stopPropagation();
  const videoPlayBtn = element("button", undefined, "video-ctrl-btn video-play-btn");
  videoPlayBtn.type = "button";
  videoPlayBtn.title = "Play / pause video";
  videoPlayBtn.setAttribute("aria-label", "Play or pause " + definition.title + " video");
  const syncVideoButtons = () => {
    const playing = !video.paused && !video.ended;
    videoPlayBtn.classList.toggle("is-playing", playing);
    setButtonContent(videoPlayBtn, playing ? "pause" : "play", playing ? "LIVE" : "PLAY", 11);
    videoAudioBtn.classList.toggle("is-unmuted", !video.muted);
    setButtonContent(videoAudioBtn, video.muted ? "mute" : "volume", "", 12);
  };
  const videoAudioBtn = element("button", undefined, "video-ctrl-btn video-audio-btn");
  videoAudioBtn.type = "button";
  videoAudioBtn.title = "Toggle video audio";
  videoAudioBtn.setAttribute("aria-label", "Toggle video audio");
  setButtonContent(videoPlayBtn, "play", "PLAY", 11);
  setButtonContent(videoAudioBtn, "mute", "", 12);
  videoPlayBtn.onclick = (event) => {
    event.stopPropagation();
    video.dataset.scrubbed = "";
    if (video.paused) {
      video.dataset.pinned = "1";
      video.play().catch(() => {});
    } else {
      video.dataset.pinned = "";
      video.pause();
    }
    syncVideoButtons();
  };
  videoAudioBtn.onclick = (event) => {
    event.stopPropagation();
    video.muted = !video.muted;
    if (!video.muted) {
      video.dataset.pinned = "1";
      if (video.paused) video.play().catch(() => {});
    }
    syncVideoButtons();
  };
  video.addEventListener("play", syncVideoButtons);
  video.addEventListener("pause", syncVideoButtons);
  video.addEventListener("volumechange", syncVideoButtons);
  videoOverlay.append(videoPlayBtn, videoAudioBtn);

  const videoScrubBar = element("div", undefined, "video-scrub-bar");
  videoScrubBar.hidden = true;
  videoScrubBar.onpointerdown = (event) => event.stopPropagation();
  const videoScrubRange = element("input", undefined, "video-scrub-range");
  videoScrubRange.type = "range";
  videoScrubRange.min = "0";
  videoScrubRange.max = "1000";
  videoScrubRange.value = "0";
  videoScrubRange.setAttribute("aria-label", "Scrub video frame");
  const videoTimeLabel = element("span", "0.0s", "video-time-label");
  const videoGrabBtn = element("button", undefined, "video-ctrl-btn video-grab-btn");
  videoGrabBtn.type = "button";
  videoGrabBtn.title = "Extract this exact frame as an Image card (Free)";
  setButtonContent(videoGrabBtn, "crop", "Grab", 11);
  let scrubbingVideo = false;
  const syncScrubReadout = () => {
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const cur = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    videoTimeLabel.textContent = cur.toFixed(1) + "s";
    if (!scrubbingVideo && dur > 0) {
      videoScrubRange.value = String(Math.round((cur / dur) * 1000));
    }
  };
  videoScrubRange.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    scrubbingVideo = true;
    video.dataset.scrubbed = "1";
    if (!video.paused) video.pause();
  });
  videoScrubRange.addEventListener("input", () => {
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (dur > 0) {
      video.currentTime = (Number(videoScrubRange.value) / 1000) * dur;
      videoTimeLabel.textContent = video.currentTime.toFixed(1) + "s";
    }
  });
  const endScrub = () => { scrubbingVideo = false; };
  videoScrubRange.addEventListener("pointerup", endScrub);
  videoScrubRange.addEventListener("pointercancel", endScrub);
  videoScrubRange.addEventListener("change", endScrub);
  video.addEventListener("timeupdate", syncScrubReadout);
  video.addEventListener("loadedmetadata", syncScrubReadout);
  videoGrabBtn.onclick = guarded(async (e) => {
    e.stopPropagation();
    const parts = recipeNodes.get(item.id);
    const st = parts && window.selectedStageForRecipe(item.id);
    if (!st || st.media_type !== "video") return;
    const lastFrameDef = recipeDefinitions.find((d) => d.id === "last-frame" || d.operation === "local_last_frame");
    if (!lastFrameDef) return;
    if (!video.paused) video.pause();
    const t = Number((video.currentTime || 0).toFixed(2));
    const dropPos = { x: card.offsetLeft + card.offsetWidth + 72, y: card.offsetTop };
    const created = await addRecipe(lastFrameDef, st, dropPos);
    if (created) {
      created.frame_time = t;
      render();
      await saveCanvas();
      await submitRun(buildRecipeRequest(created, lastFrameDef));
    }
  });
  videoScrubBar.append(videoScrubRange, videoTimeLabel, videoGrabBtn);

  card.addEventListener("pointerenter", () => {
    if (!video.hidden && video.paused && video.dataset.scrubbed !== "1") {
      video.play().catch(() => {});
    }
  });
  card.addEventListener("pointerleave", () => {
    if (!video.hidden && video.dataset.pinned !== "1" && video.dataset.scrubbed !== "1" && !video.paused) {
      video.pause();
    }
  });

  const mediaCaptionBar = element("div", undefined, "media-caption-bar");
  mediaCaptionBar.hidden = true;

  const body = element("div", undefined, "node-body");

  let providerSelect, roleSelect;
  if (isLlm) {
    const providerLabel = element("label", "Provider");
    providerSelect = element("select");
    providerSelect.add(new Option("Google Gemini", "gemini"));
    providerSelect.add(new Option("Local Ollama & OpenAI", "llm"));
    providerSelect.value = item.provider || "gemini";
    providerSelect.onchange = () => {
      item.provider = providerSelect.value;
      item.endpoint = item.provider === "llm"
        ? (isLocalLlmConfigured() ? "ollama-local" : "openai-compatible")
        : (definition.endpoint || "gemini-2.5-flash");
      costBadge.textContent = recipeCostBadge(item, definition);
      updateRunButtonLabel();
      recipeControls();
      saveSoon();
    };
    providerLabel.append(providerSelect);
    body.append(providerLabel);

    const roleLabel = element("label", "Role");
    roleSelect = element("select");
    const roles = definition.system_roles || ["Prompt Director", "Architectural Critique", "Material Palette", "Motion Prompt Writer"];
    for (const r of roles) roleSelect.add(new Option(r, r));
    roleSelect.value = roles.includes(item.system_role) ? item.system_role : roles[0];
    item.system_role = roleSelect.value;
    roleSelect.onchange = () => { item.system_role = roleSelect.value; saveSoon(); };
    roleLabel.append(roleSelect);
    body.append(roleLabel);
  }

  let prompt;
  if (definition.prompt !== undefined || definition.text_only || isLlm) {
    const label = element("label", isLlm ? "Brief" : definition.operation === "segment" ? "Find region" : "Prompt");
    prompt = element("textarea"); prompt.rows = 2; prompt.value = item.prompt || "";
    prompt.setAttribute("aria-label", definition.title + " prompt");
    prompt.oninput = () => { item.prompt = prompt.value; saveSoon(); };
    label.append(prompt); body.append(label);
  }

  let model, modelPill, modelPillLabel;
  if (definition.endpoint && !isLlm && !["local_canny", "local_upscale"].includes(definition.operation)) {
    const modelRow = element("div", undefined, "model-row");
    model = element("select");
    model.hidden = true;
    model.setAttribute("aria-label", definition.title + " model select");
    modelPill = element("button", undefined, "model-pill");
    modelPill.type = "button";
    modelPill.title = "Choose model";
    modelPill.setAttribute("aria-label", definition.title + " model");
    const initialEndpoint = item.endpoint || definition.endpoint;
    const initialName = typeof modelDisplayName === "function"
      ? modelDisplayName(definition.operation, initialEndpoint)
      : initialEndpoint;
    modelPillLabel = element("span", initialName, "model-pill-label");
    modelPill.append(modelPillLabel);
    if (typeof uiIcon === "function") modelPill.append(uiIcon("chevron", 13));
    modelPill.onclick = guarded(() => openModelCatalog(definition.operation, model));
    model.onchange = () => {
      item.endpoint = model.value;
      const activeName = typeof modelDisplayName === "function"
        ? modelDisplayName(definition.operation, model.value || definition.endpoint)
        : (model.value || definition.endpoint);
      modelPillLabel.textContent = activeName;
      updateRunButtonLabel();
      recipeControls();
      saveSoon();
    };
    modelRow.append(modelPill, model);
    body.append(modelRow);
  }

  const actions = element("div", undefined, "card-actions");
  let worldStage = null, worldVideo = null, worldTimerEl = null, worldDpadWrap = null, worldSteerRow = null, worldMuteBtn = null, worldRecBtn = null;
  const runButton = element("button", "", "primary-btn");
  function updateRunButtonLabel() {
    let text = "Generate";
    if (isLlm) {
      text = ((item.provider || "gemini") === "llm" && isLocalLlmConfigured()) ? "Run Local" : "Run";
    } else if (isWorld) {
      text = activeWorldSessions.has(item.id) ? "Stop World" : "Start World (Live)";
    } else if (definition.generate_label && op === "local_crop") {
      text = definition.generate_label;
    } else if (op === "local_last_frame") {
      text = "Extract Free";
    } else if (op === "local_video_join") {
      text = "Join Clips Free";
    } else if (op === "local_collage") {
      text = "Build Collage · Free";
    } else if (op === "describe_image") {
      text = "Describe";
    } else if (["cutout", "compare", "local_canny", "local_upscale"].includes(definition.operation)) {
      text = definition.operation === "compare" ? "Build Board" : "Run Free";
    } else {
      const hint = inlineCostHint(item, definition);
      if (hint) text = "Generate · " + hint;
      else if (op === "video_audio") text = "Add Sound";
      else if (op === "camera_angle") text = "Render Angle";
      else if (op === "outpaint") text = "Expand";
      else if (op === "relight") text = "Relight";
      else if (op === "gsplat") text = "Generate 3DGS";
    }
    setButtonContent(runButton, isCropNode ? "crop" : "sparkles", text, 13);
  }
  updateRunButtonLabel();
  runButton.hidden = isImageNode || isWipeNode;
  runButton.onclick = guarded(async () => {
    if (isWorld) {
      $("error").hidden = true;
      if (activeWorldSessions.has(item.id)) {
        await stopWorldSession(item.id);
        renderRecipeCards();
        return;
      }
      const endpoint = item.endpoint || definition.endpoint || "robbyant/lingbot-world-2";
      const modelLabel = typeof modelDisplayName === "function"
        ? modelDisplayName(op, endpoint)
        : endpoint;
      const conf = await window.confirmWorldSession?.(endpoint, modelLabel);
      if (!conf?.approved) return;
      const worldMod = await import("./fal-world-client.js");
      const profile = worldMod.worldProfileFor(endpoint);
      let imageUrl = "";
      if (profile.supportsImage) {
        const rawRef = resolveInputStageRef(recipeInputs(item, definition)[0]);
        if (rawRef && rawRef !== "none" && !rawRef.startsWith("recipe:")) {
          const up = await api("world-upload", { id: project.id, stage: rawRef });
          imageUrl = up.image_url || "";
        }
      }
      if (worldDpadWrap) worldDpadWrap.hidden = profile.mode !== "walkable";
      if (worldSteerRow) worldSteerRow.hidden = profile.mode !== "director";
      if (worldMuteBtn) {
        worldMuteBtn.hidden = !profile.receive.includes("audio");
        worldMuteBtn.textContent = "Unmute";
      }
      if (worldVideo) worldVideo.muted = true;
      if (worldRecBtn) {
        worldRecBtn.classList.remove("is-rec");
        worldRecBtn.textContent = "Rec";
      }
      if (worldTimerEl) worldTimerEl.textContent = "CONNECTING…";
      const fmtClock = (sec) => {
        const m = Math.floor(sec / 60);
        const s = String(sec % 60).padStart(2, "0");
        return m + ":" + s;
      };
      const maxSeconds = Number(conf.maxSeconds) || 120;
      const session = worldMod.openWorldSession({
        endpoint,
        videoEl: worldVideo,
        imageUrl,
        prompt: item.prompt || "",
        maxSeconds,
        onState: (state) => {
          if (!worldTimerEl) return;
          if (state === "live") {
            worldTimerEl.textContent = "LIVE · 0:00 / " + fmtClock(maxSeconds);
            worldVideo?.focus?.();
          } else if (state !== "closed" && state !== "failed") {
            worldTimerEl.textContent = String(state).toUpperCase();
          }
        },
        onTimer: (elapsed, cap) => {
          if (worldTimerEl) {
            worldTimerEl.textContent = "LIVE · " + fmtClock(elapsed) + " / " + fmtClock(cap);
          }
        },
        onError: (err) => {
          const msg = err?.message || "World connection failed.";
          if (typeof showError === "function") showError(msg);
        },
        onEnded: (reason) => {
          activeWorldSessions.delete(item.id);
          if (worldRecBtn) {
            worldRecBtn.classList.remove("is-rec");
            worldRecBtn.textContent = "Rec";
          }
          if (reason && typeof showStatus === "function") showStatus(reason);
          renderRecipeCards();
        },
      });
      activeWorldSessions.set(item.id, session);
      renderRecipeCards();
      return;
    }
    if (typeof window.jobForRecipe === "function" && window.jobForRecipe(item.id)) return;
    $("error").hidden = true;
    if (op === "local_collage") delete item._editCollageLayout;
    await saveMask(); await saveCanvas();
    if (definition.reference === true && !item.reference_file && !item.reference_source) {
      throw new Error("Wire an Image card to the amber REF port or add a style reference in the Inspector.");
    }
    await submitRun(buildRecipeRequest(item, definition));
  });
  actions.append(runButton);

  let maskButton;
  if (definition.mask || definition.operation === "segment" || definition.operation === "background") {
    maskButton = element("button");
    setButtonContent(maskButton, "mask", "Mask", 13);
    maskButton.title = "Paint or edit selection mask";
    maskButton.onclick = guarded(async () => {
      const resolved = resolveInputStageRef(item.input);
      await pick(!resolved || resolved === "source" ? null : resolved);
      await openMask();
    });
    actions.append(maskButton);
  }

  const inspectMesh = element("button");
  setButtonContent(inspectMesh, "box", op === "gsplat" ? "3DGS" : "3D", 13);
  inspectMesh.hidden = true;
  inspectMesh.title = op === "gsplat" ? "Open interactive 3D Gaussian Splat viewer" : "Open interactive 3D viewer";
  inspectMesh.onclick = guarded(async () => {
    const saved = window.selectedStageForRecipe(item.id);
    if (saved && ["mesh", "gsplat"].includes(saved.media_type)) await openMesh(saved);
  });
  actions.append(inspectMesh);

  const send = element("button");
  setButtonContent(send, "send", "Send", 13);
  send.title = "Send output to a new node";
  send.onclick = () => openRecipeLibrary(window.selectedStageForRecipe(item.id));
  actions.append(send);

  const downloadPbrBtn = element("a", undefined, "button pbr-zip-btn");
  downloadPbrBtn.download = "";
  downloadPbrBtn.hidden = true;
  downloadPbrBtn.title = "Download all PBR maps as a 3D-ready ZIP";
  setButtonContent(downloadPbrBtn, "download", "PBR ZIP", 13);
  downloadPbrBtn.onpointerdown = (event) => event.stopPropagation();
  actions.append(downloadPbrBtn);

  const inspectBtn = element("button");
  inspectBtn.type = "button";
  setButtonContent(inspectBtn, "sliders", typeof uiIcon === "function" ? "" : "⚙", 13);
  inspectBtn.title = "Inspect inputs, references, download & ComfyUI graph";
  inspectBtn.setAttribute("aria-label", "Inspect " + definition.title);
  inspectBtn.onclick = () => openInspector(item.id);
  actions.append(inspectBtn);

  body.append(actions);

  const isDescribe = op === "describe_image";
  let llmOutputBox, llmOutput, copyOutputBtn, fanoutBtn, toPromptBtn;
  if (isLlm || isDescribe) {
    llmOutputBox = element("div", undefined, "llm-output-box");
    llmOutputBox.hidden = true;
    const outLabel = element("label", isDescribe ? "Extracted Prompt" : "Output");
    llmOutput = element("textarea", undefined, "llm-output");
    llmOutput.rows = 4;
    llmOutput.readOnly = true;
    outLabel.append(llmOutput);
    const outActions = element("div", undefined, "row");
    copyOutputBtn = element("button");
    copyOutputBtn.type = "button";
    setButtonContent(copyOutputBtn, "copy", "Copy", 12);
    copyOutputBtn.onclick = async () => {
      if (!llmOutput.value) return;
      try {
        await navigator.clipboard.writeText(llmOutput.value);
        setButtonContent(copyOutputBtn, "check", "Copied", 12);
        setTimeout(() => setButtonContent(copyOutputBtn, "copy", "Copy", 12), 1200);
      } catch {
        llmOutput.select();
        document.execCommand("copy");
      }
    };
    toPromptBtn = element("button");
    toPromptBtn.type = "button";
    setButtonContent(toPromptBtn, "send", "→ Shared Prompt", 12);
    toPromptBtn.onclick = guarded(async () => {
      if (!llmOutput.value) return;
      const pDef = recipeDefinitions.find((r) => r.id === "prompt-node" || r.operation === "prompt_node");
      if (!pDef) return;
      const pos = { x: card.offsetLeft + card.offsetWidth + 72, y: card.offsetTop };
      const created = await addRecipe(pDef, null, pos);
      if (created) {
        created.prompt = llmOutput.value;
        render();
        await saveCanvas();
      }
    });
    if (isLlm) {
      fanoutBtn = element("button");
      fanoutBtn.type = "button";
      setButtonContent(fanoutBtn, "columns", "Fan Out…", 12);
      fanoutBtn.onclick = () => {
        if (typeof openFanoutDialog === "function") {
          openFanoutDialog({
            operation: item.input ? "sketch_render" : "text_image",
            prompt: llmOutput.value || item.prompt || "",
            promptSource: "recipe:" + item.id,
            inputStage: item.input || "source",
            sourceCardId: item.id,
            label: definition.title,
          });
        }
      };
      outActions.append(copyOutputBtn, toPromptBtn, fanoutBtn);
    } else {
      outActions.append(copyOutputBtn, toPromptBtn);
    }
    llmOutputBox.append(outLabel, outActions);
    body.append(llmOutputBox);
  }

  const variants = element("div", undefined, "variations");
  let framePosBtns = null;
  let frameTimeChip = null;
  if (op === "local_last_frame") {
    const framePosRow = element("div", undefined, "frame-pos-row");
    framePosBtns = {};
    for (const [posVal, posLabel] of [["last", "Last Frame"], ["first", "First Frame"]]) {
      const chip = element("button", posLabel, "preset-chip");
      chip.type = "button";
      chip.classList.toggle("active", !item.frame_time && (item.frame_position || "last") === posVal);
      chip.onclick = (e) => {
        e.stopPropagation();
        item.frame_time = null;
        item.frame_position = posVal;
        for (const [k, btn] of Object.entries(framePosBtns)) {
          btn.classList.toggle("active", k === posVal);
        }
        if (frameTimeChip) frameTimeChip.hidden = true;
        saveSoon();
      };
      framePosBtns[posVal] = chip;
      framePosRow.append(chip);
    }
    frameTimeChip = element("span", "", "preset-chip active");
    frameTimeChip.hidden = true;
    framePosRow.append(frameTimeChip);
    body.insertBefore(framePosRow, actions);
  }
  let videoJoinPill = null;
  if (op === "local_video_join") {
    videoJoinPill = element("div", "Wire 2–6 video clips · 0 connected", "video-join-pill");
    body.insertBefore(videoJoinPill, actions);
  }
  let multiRefPill = null;
  if (definition.multi_inputs) {
    multiRefPill = element("div", `Wire 1–${definition.multi_inputs} reference images · 0 connected`, "video-join-pill");
    body.insertBefore(multiRefPill, actions);
  }
  let collagePresetRow = null, collageBgBtns = null, collageEditBtn = null;
  if (op === "local_collage") {
    collagePresetRow = element("div", undefined, "card-preset-row");
    for (const [key, label] of [["grid", "Grid"], ["row", "Row"], ["hero", "Hero"], ["stack", "Stack"]]) {
      const btn = element("button", label, "preset-chip card-preset-btn");
      btn.type = "button";
      btn.onclick = (e) => {
        e.stopPropagation();
        const cnt = Math.max(2, recipeInputs(item, definition).filter(Boolean).length);
        item.collage_layout ||= { bg: "dark", layers: [] };
        item.collage_layout.layers = defaultCollageLayout(cnt, key);
        item._editCollageLayout = true;
        renderRecipeCards();
        saveSoon();
      };
      collagePresetRow.append(btn);
    }
    collageBgBtns = {};
    for (const [bgVal, bgLabel] of [["dark", "Dark"], ["light", "Light"], ["transparent", "Alpha"]]) {
      const btn = element("button", bgLabel, "preset-chip card-preset-btn");
      btn.type = "button";
      btn.onclick = (e) => {
        e.stopPropagation();
        item.collage_layout ||= { bg: "dark", layers: defaultCollageLayout(2, "grid") };
        item.collage_layout.bg = bgVal;
        item._editCollageLayout = true;
        renderRecipeCards();
        saveSoon();
      };
      collageBgBtns[bgVal] = btn;
      collagePresetRow.append(btn);
    }
    collageEditBtn = element("button", "Edit Layout", "preset-chip card-preset-btn");
    collageEditBtn.type = "button";
    collageEditBtn.hidden = true;
    collageEditBtn.onclick = (e) => {
      e.stopPropagation();
      item._editCollageLayout = !item._editCollageLayout;
      renderRecipeCards();
    };
    collagePresetRow.append(collageEditBtn);
    body.insertBefore(collagePresetRow, actions);
  }
  let anglePresetBtns = null;
  if (op === "camera_angle") {
    const row = element("div", undefined, "card-preset-row");
    anglePresetBtns = {};
    const specs = [
      ["3/4 R", 45, 0],
      ["Side", 90, 0],
      ["Back", 180, 0],
      ["3/4 L", 315, 0],
      ["High", 45, 30],
      ["Low", 0, -20],
      ["Top", 0, 75],
    ];
    for (const [label, h, v] of specs) {
      const btn = element("button", label, "preset-chip card-preset-btn");
      btn.type = "button";
      btn.onclick = (e) => {
        e.stopPropagation();
        item.horizontal_angle = h;
        item.vertical_angle = v;
        renderRecipeCards();
        if (inspectedRecipeId === item.id) renderInspector();
        saveSoon();
      };
      anglePresetBtns[label] = { btn, h, v };
      row.append(btn);
    }
    body.insertBefore(row, actions);
  }
  let outpaintPresetBtns = null;
  if (op === "outpaint") {
    const row = element("div", undefined, "card-preset-row");
    outpaintPresetBtns = {};
    for (const [val, label] of [["16:9", "16:9"], ["9:16", "9:16"], ["4:3", "4:3"], ["3:4", "3:4"], ["1:1", "1:1"], ["21:9", "21:9"], ["zoom-out", "Zoom Out"]]) {
      const btn = element("button", label, "preset-chip card-preset-btn");
      btn.type = "button";
      btn.onclick = (e) => {
        e.stopPropagation();
        item.aspect_ratio = val;
        renderRecipeCards();
        if (inspectedRecipeId === item.id) renderInspector();
        saveSoon();
      };
      outpaintPresetBtns[val] = btn;
      row.append(btn);
    }
    body.insertBefore(row, actions);
  }
  let relightPresetBtns = null;
  if (op === "relight") {
    const row = element("div", undefined, "card-preset-row");
    relightPresetBtns = {};
    for (const [val, label] of [["golden_hour", "Golden Hour"], ["blue_hour", "Blue Hour"], ["soft", "Soft"], ["studio", "Studio"], ["dramatic", "Dramatic"], ["neon", "Neon"]]) {
      const btn = element("button", label, "preset-chip card-preset-btn");
      btn.type = "button";
      btn.onclick = (e) => {
        e.stopPropagation();
        item.lighting_style = val;
        renderRecipeCards();
        saveSoon();
      };
      relightPresetBtns[val] = btn;
      row.append(btn);
    }
    body.insertBefore(row, actions);
  }
  const status = element("p", undefined, "card-status-line");
  body.insertBefore(variants, actions);
  body.append(status);

  const nodeMedia = element("div", undefined, "node-media");
  if (sketchComparison) nodeMedia.append(sketchComparison);

  let dropZone, fileInput;
  if (isImageNode) {
    dropZone = element("div", undefined, "image-drop-zone");
    dropZone.append(typeof uiIcon === "function" ? uiIcon("upload", 20) : element("span", "+"));
    dropZone.append(element("span", "Drop, paste (Ctrl+V), or click to upload image"));
    fileInput = element("input");
    fileInput.type = "file";
    fileInput.accept = "image/*";
    fileInput.hidden = true;
    fileInput.onchange = guarded(async () => {
      const f = fileInput.files?.[0];
      fileInput.value = "";
      if (f && typeof window.spawnImageFilesOnBoard === "function") {
        await window.spawnImageFilesOnBoard([f], null, null, item.id);
      }
    });
    dropZone.onclick = (e) => { e.stopPropagation(); fileInput.click(); };
    dropZone.onpointerdown = (e) => e.stopPropagation();
    nodeMedia.append(dropZone, fileInput);
  }

  let cropStage, cropImg, cropBox;
  if (isCropNode) {
    cropStage = element("div", undefined, "crop-stage");
    cropStage.hidden = true;
    cropStage.onpointerdown = (e) => e.stopPropagation();
    cropImg = element("img");
    cropImg.alt = "Crop source";
    cropBox = element("div", undefined, "crop-box");
    for (const corner of ["nw", "ne", "sw", "se"]) {
      const h = element("span", undefined, "crop-handle");
      h.dataset.corner = corner;
      cropBox.append(h);
    }
    const syncCropBox = () => {
      const r = item.crop_rect || { x: 0.15, y: 0.15, w: 0.7, h: 0.7 };
      cropBox.style.left = (r.x * 100) + "%";
      cropBox.style.top = (r.y * 100) + "%";
      cropBox.style.width = (r.w * 100) + "%";
      cropBox.style.height = (r.h * 100) + "%";
    };
    let cropDrag = null;
    cropBox.onpointerdown = (e) => {
      e.stopPropagation();
      const bounds = cropStage.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const r = { ...(item.crop_rect || { x: 0.15, y: 0.15, w: 0.7, h: 0.7 }) };
      cropDrag = {
        mode: e.target.dataset?.corner || "move",
        startX: e.clientX,
        startY: e.clientY,
        bounds,
        start: r,
      };
      cropBox.setPointerCapture(e.pointerId);
    };
    cropBox.onpointermove = (e) => {
      if (!cropDrag) return;
      e.stopPropagation();
      const dx = (e.clientX - cropDrag.startX) / cropDrag.bounds.width;
      const dy = (e.clientY - cropDrag.startY) / cropDrag.bounds.height;
      let { x, y, w, h } = cropDrag.start;
      const minSz = 0.08;
      if (cropDrag.mode === "move") {
        x = Math.max(0, Math.min(1 - w, x + dx));
        y = Math.max(0, Math.min(1 - h, y + dy));
      } else {
        if (cropDrag.mode.includes("e")) w = Math.max(minSz, Math.min(1 - x, w + dx));
        if (cropDrag.mode.includes("s")) h = Math.max(minSz, Math.min(1 - y, h + dy));
        if (cropDrag.mode.includes("w")) {
          const nx = Math.max(0, Math.min(x + w - minSz, x + dx));
          w = w + (x - nx);
          x = nx;
        }
        if (cropDrag.mode.includes("n")) {
          const ny = Math.max(0, Math.min(y + h - minSz, y + dy));
          h = h + (y - ny);
          y = ny;
        }
      }
      item.crop_rect = { x: +x.toFixed(4), y: +y.toFixed(4), w: +w.toFixed(4), h: +h.toFixed(4) };
      syncCropBox();
    };
    cropBox.onpointerup = cropBox.onpointercancel = () => {
      if (!cropDrag) return;
      cropDrag = null;
      saveSoon();
    };
    cropStage.append(cropImg, cropBox);
    nodeMedia.append(cropStage);

    const presets = element("div", undefined, "crop-presets-row");
    for (const [label, ratio] of [["Free", null], ["1:1", 1], ["4:3", 4 / 3], ["16:9", 16 / 9]]) {
      const chip = element("button", label, "preset-chip");
      chip.type = "button";
      chip.onclick = () => {
        if (!ratio) {
          item.crop_rect = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
        } else {
          const iw = cropImg.naturalWidth || 4;
          const ih = cropImg.naturalHeight || 3;
          const targetNorm = ratio / (iw / ih);
          let w = 0.8;
          let h = w / targetNorm;
          if (h > 0.85) { h = 0.85; w = h * targetNorm; }
          item.crop_rect = { x: +((1 - w) / 2).toFixed(4), y: +((1 - h) / 2).toFixed(4), w: +w.toFixed(4), h: +h.toFixed(4) };
        }
        syncCropBox();
        saveSoon();
      };
      presets.append(chip);
    }
    body.insertBefore(presets, actions);
  }

  let wipeStage, wipeBeforeImg, wipeAfterImg, wipeDivider;
  if (isWipeNode) {
    wipeStage = element("div", undefined, "wipe-card-stage");
    wipeStage.hidden = true;
    wipeStage.onpointerdown = (e) => e.stopPropagation();
    wipeBeforeImg = element("img", undefined, "wipe-before");
    wipeBeforeImg.alt = "Before";
    wipeAfterImg = element("img", undefined, "wipe-after");
    wipeAfterImg.alt = "After";
    wipeDivider = element("div", undefined, "wipe-divider");
    wipeDivider.append(element("span", "‹›", "wipe-grip"));
    const applyWipe = (pct) => {
      const clamped = Math.max(0, Math.min(100, pct));
      item.wipe_pos = Math.round(clamped * 10) / 10;
      wipeDivider.style.left = clamped + "%";
      wipeAfterImg.style.clipPath = "inset(0 0 0 " + clamped + "%)";
    };
    let wiping = false;
    wipeDivider.onpointerdown = (e) => {
      e.stopPropagation();
      wiping = true;
      wipeDivider.setPointerCapture(e.pointerId);
    };
    wipeDivider.onpointermove = (e) => {
      if (!wiping) return;
      e.stopPropagation();
      const rect = wipeStage.getBoundingClientRect();
      if (rect.width > 0) applyWipe(((e.clientX - rect.left) / rect.width) * 100);
    };
    wipeDivider.onpointerup = wipeDivider.onpointercancel = () => {
      if (!wiping) return;
      wiping = false;
      saveSoon();
    };
    wipeStage.append(wipeBeforeImg, wipeAfterImg, element("span", "BEFORE", "wipe-badge before"), element("span", "AFTER", "wipe-badge after"), wipeDivider);
    nodeMedia.append(wipeStage);
  }

  let collageStage;
  if (op === "local_collage") {
    collageStage = element("div", undefined, "collage-stage");
    collageStage.hidden = true;
    collageStage.onpointerdown = (e) => e.stopPropagation();
    nodeMedia.append(collageStage);
  }

  let inlineMeshStage, inlineMeshBtn;
  if (["mesh", "gsplat"].includes(definition.media_type)) {
    inlineMeshStage = element("div", undefined, "inline-mesh-stage");
    inlineMeshStage.hidden = true;
    inlineMeshStage.onpointerdown = (e) => e.stopPropagation();
    inlineMeshStage.addEventListener("wheel", (e) => e.stopPropagation(), { passive: false });
    inlineMeshBtn = element("button", definition.media_type === "gsplat" ? "Orbit 3DGS" : "Orbit 3D", "inline-mesh-trigger");
    inlineMeshBtn.type = "button";
    inlineMeshBtn.hidden = true;
    inlineMeshBtn.onpointerdown = (e) => e.stopPropagation();
    inlineMeshBtn.onclick = guarded(async (e) => {
      e.stopPropagation();
      const st = window.selectedStageForRecipe(item.id);
      if (st && ["mesh", "gsplat"].includes(st.media_type)) {
        inlineMeshBtn.hidden = true;
        image.hidden = true;
        await mountInlineMesh(item.id, st, inlineMeshStage);
      }
    });
    nodeMedia.append(inlineMeshStage, inlineMeshBtn);
  }

  if (isWorld) {
    worldStage = element("div", undefined, "world-stage");
    worldStage.hidden = true;
    worldStage.onpointerdown = (e) => e.stopPropagation();

    worldVideo = element("video", undefined, "world-video");
    worldVideo.autoplay = true;
    worldVideo.playsInline = true;
    worldVideo.muted = true;
    worldVideo.tabIndex = 0;
    worldVideo.setAttribute("aria-label", definition.title + " live stream");

    const WORLD_ACTIONS = ["forward", "back", "left", "right", "turn_left", "turn_right", "look_up", "look_down", "jump"];
    const releaseAllWorldKeys = () => {
      const sess = activeWorldSessions.get(item.id);
      if (!sess) return;
      for (const act of WORLD_ACTIONS) sess.setKey(act, false);
      worldStage?.querySelectorAll?.(".world-dpad-btn.active").forEach((b) => b.classList.remove("active"));
    };
    let worldModCache = null;
    import("./fal-world-client.js").then((mod) => { worldModCache = mod; }).catch(() => {});

    worldVideo.addEventListener("keydown", (e) => {
      const sess = activeWorldSessions.get(item.id);
      if (!sess || sess.profile?.mode !== "walkable") return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const action = worldModCache?.mapKeyToWorldAction?.(e.key);
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      sess.setKey(action, true);
    });
    worldVideo.addEventListener("keyup", (e) => {
      const sess = activeWorldSessions.get(item.id);
      if (!sess || sess.profile?.mode !== "walkable") return;
      const action = worldModCache?.mapKeyToWorldAction?.(e.key);
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      sess.setKey(action, false);
    });
    worldVideo.addEventListener("blur", releaseAllWorldKeys);
    worldVideo.onclick = () => worldVideo.focus();

    const worldHudTop = element("div", undefined, "world-hud-top");
    const worldLivePill = element("span", undefined, "world-live-pill");
    const worldLiveDot = element("span", undefined, "world-live-dot");
    worldTimerEl = element("span", "CONNECTING");
    worldLivePill.append(worldLiveDot, worldTimerEl);

    worldMuteBtn = element("button", "Unmute", "world-hud-btn");
    worldMuteBtn.type = "button";
    worldMuteBtn.onclick = (e) => {
      e.stopPropagation();
      worldVideo.muted = !worldVideo.muted;
      worldMuteBtn.textContent = worldVideo.muted ? "Unmute" : "Mute";
    };

    const worldSnapBtn = element("button", "Snap → Card", "world-hud-btn");
    worldSnapBtn.type = "button";
    worldSnapBtn.onclick = guarded(async (e) => {
      e.stopPropagation();
      const sess = activeWorldSessions.get(item.id);
      if (!sess) return;
      const dataUrl = sess.snapshot();
      await window.spawnSnapshotImageCard(dataUrl, null, card, {
        fileName: "world-snap.png",
        title: "World Snap",
        statusMsg: "Captured World frame as Image card.",
      });
    });

    worldRecBtn = element("button", "Rec", "world-hud-btn");
    worldRecBtn.type = "button";
    worldRecBtn.onclick = guarded(async (e) => {
      e.stopPropagation();
      const sess = activeWorldSessions.get(item.id);
      if (!sess) return;
      if (sess.isRecording()) {
        const blob = await sess.stopRecording();
        worldRecBtn.classList.remove("is-rec");
        worldRecBtn.textContent = "Rec";
        if (blob && blob.size > 0) {
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "world-clip-" + Date.now() + ".webm";
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
        }
      } else {
        sess.startRecording();
        worldRecBtn.classList.add("is-rec");
        worldRecBtn.textContent = "Stop Rec";
      }
    });

    const worldStopBtn = element("button", "Stop", "world-hud-btn world-stop-btn");
    worldStopBtn.type = "button";
    worldStopBtn.onclick = guarded(async (e) => {
      e.stopPropagation();
      await stopWorldSession(item.id);
      renderRecipeCards();
    });

    worldHudTop.append(worldLivePill, worldMuteBtn, worldSnapBtn, worldRecBtn, worldStopBtn);

    const worldHudBottom = element("div", undefined, "world-hud-bottom");
    worldDpadWrap = element("div");
    worldDpadWrap.style.display = "flex";
    worldDpadWrap.style.alignItems = "center";
    worldDpadWrap.style.justifyContent = "space-between";
    worldDpadWrap.style.width = "100%";
    worldDpadWrap.style.gap = "8px";
    const worldDpad = element("div", undefined, "world-dpad");
    const padKeys = [
      ["↖", "turn_left", "Turn left"],
      ["W", "forward", "Move forward"],
      ["↗", "turn_right", "Turn right"],
      ["A", "left", "Strafe left"],
      ["S", "back", "Move back"],
      ["D", "right", "Strafe right"],
    ];
    for (const [label, action, title] of padKeys) {
      const btn = element("button", label, "world-dpad-btn");
      btn.type = "button";
      btn.title = title;
      const setPressed = (pressed, ev) => {
        ev?.stopPropagation?.();
        const sess = activeWorldSessions.get(item.id);
        btn.classList.toggle("active", pressed);
        if (sess) sess.setKey(action, pressed);
      };
      btn.onpointerdown = (ev) => setPressed(true, ev);
      btn.onpointerup = (ev) => setPressed(false, ev);
      btn.onpointercancel = (ev) => setPressed(false, ev);
      btn.onpointerleave = (ev) => {
        if (btn.classList.contains("active")) setPressed(false, ev);
      };
      worldDpad.append(btn);
    }
    const worldHintPill = element("span", "Click feed · WASD + Arrows", "world-hint-pill");
    worldDpadWrap.append(worldDpad, worldHintPill);

    worldSteerRow = element("div", undefined, "world-steer-row");
    worldSteerRow.hidden = true;
    const worldSteerInput = element("input", undefined, "world-steer-input");
    worldSteerInput.type = "text";
    worldSteerInput.placeholder = "Steer scene live…";
    worldSteerInput.setAttribute("aria-label", "Steer live world prompt");
    worldSteerInput.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        const sess = activeWorldSessions.get(item.id);
        if (sess && worldSteerInput.value.trim()) {
          sess.steer(worldSteerInput.value.trim());
        }
      }
    };
    const worldSteerBtn = element("button", "Steer →", "world-hud-btn");
    worldSteerBtn.type = "button";
    worldSteerBtn.onclick = (e) => {
      e.stopPropagation();
      const sess = activeWorldSessions.get(item.id);
      if (sess && worldSteerInput.value.trim()) {
        sess.steer(worldSteerInput.value.trim());
      }
    };
    worldSteerRow.append(worldSteerInput, worldSteerBtn);

    worldHudBottom.append(worldDpadWrap, worldSteerRow);
    worldStage.append(worldVideo, worldHudTop, worldHudBottom);
    nodeMedia.append(worldStage);
  }

  const markupCanvas = document.createElement("canvas");
  markupCanvas.className = "markup-canvas";
  markupCanvas.hidden = true;
  const markupToolbar = element("div", undefined, "markup-toolbar");
  markupToolbar.hidden = true;
  markupToolbar.onpointerdown = (e) => e.stopPropagation();

  let markupState = {
    active: false,
    tool: "pen",
    color: "#ef4444",
    strokes: [],
    drawing: null,
  };

  const redrawMarkupCanvas = () => {
    const w = markupCanvas.width, h = markupCanvas.height;
    if (!w || !h) return;
    const ctx = markupCanvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);
    const list = markupState.drawing ? [...markupState.strokes, markupState.drawing] : markupState.strokes;
    drawMarkupStrokes(ctx, w, h, list);
  };

  const syncMarkupOverlayGeometry = () => {
    const w = Math.max(1, image.clientWidth || nodeMedia.clientWidth);
    const h = Math.max(1, image.clientHeight || nodeMedia.clientHeight);
    markupCanvas.width = w;
    markupCanvas.height = h;
    markupCanvas.style.left = image.offsetLeft + "px";
    markupCanvas.style.top = image.offsetTop + "px";
    markupCanvas.style.width = w + "px";
    markupCanvas.style.height = h + "px";
    redrawMarkupCanvas();
  };

  toggleMarkupMode = (forceState) => {
    const next = typeof forceState === "boolean" ? forceState : !markupState.active;
    if (next) {
      const parts = recipeNodes.get(item.id);
      if (!parts?.activeStage || image.hidden) return;
    }
    markupState.active = next;
    card.classList.toggle("is-markup-active", next);
    markupCanvas.hidden = !next;
    markupToolbar.hidden = !next;
    if (next) syncMarkupOverlayGeometry();
    arrange();
  };

  const normPt = (event) => {
    const r = markupCanvas.getBoundingClientRect();
    if (!r.width || !r.height) return { x: 0.5, y: 0.5 };
    return {
      x: Math.max(0, Math.min(1, (event.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (event.clientY - r.top) / r.height)),
    };
  };

  markupCanvas.addEventListener("pointerdown", (e) => {
    if (!markupState.active || e.button !== 0) return;
    e.stopPropagation();
    const p = normPt(e);
    if (markupState.tool === "pen") {
      markupState.drawing = { tool: "pen", color: markupState.color, points: [p] };
    } else {
      markupState.drawing = { tool: markupState.tool, color: markupState.color, x1: p.x, y1: p.y, x2: p.x, y2: p.y };
    }
    markupCanvas.setPointerCapture(e.pointerId);
    redrawMarkupCanvas();
  });
  markupCanvas.addEventListener("pointermove", (e) => {
    if (!markupState.drawing) return;
    e.stopPropagation();
    const p = normPt(e);
    if (markupState.drawing.tool === "pen") {
      markupState.drawing.points.push(p);
    } else {
      markupState.drawing.x2 = p.x;
      markupState.drawing.y2 = p.y;
    }
    redrawMarkupCanvas();
  });
  const endMarkupStroke = (e) => {
    if (!markupState.drawing) return;
    e.stopPropagation();
    markupState.strokes.push(markupState.drawing);
    markupState.drawing = null;
    redrawMarkupCanvas();
  };
  markupCanvas.addEventListener("pointerup", endMarkupStroke);
  markupCanvas.addEventListener("pointercancel", endMarkupStroke);

  const swatchBtns = [];
  for (const hex of ["#ef4444", "#38bdf8", "#facc15"]) {
    const sb = element("button", "", "markup-swatch");
    sb.type = "button";
    sb.style.background = hex;
    sb.title = "Ink color";
    sb.classList.toggle("active", hex === markupState.color);
    sb.onclick = () => {
      markupState.color = hex;
      swatchBtns.forEach((b) => b.classList.toggle("active", b === sb));
    };
    swatchBtns.push(sb);
    markupToolbar.append(sb);
  }
  const toolBtns = [];
  for (const [toolId, toolLabel] of [["pen", "Pen"], ["arrow", "Arrow"], ["circle", "Circle"]]) {
    const tb = element("button", toolLabel, "markup-tool-btn");
    tb.type = "button";
    tb.classList.toggle("active", toolId === markupState.tool);
    tb.onclick = () => {
      markupState.tool = toolId;
      toolBtns.forEach((b) => b.classList.toggle("active", b === tb));
    };
    toolBtns.push(tb);
    markupToolbar.append(tb);
  }
  const undoMarkupBtn = element("button", "Undo", "markup-tool-btn");
  undoMarkupBtn.type = "button";
  undoMarkupBtn.onclick = () => { markupState.strokes.pop(); redrawMarkupCanvas(); };
  const clearMarkupBtn = element("button", "Clear", "markup-tool-btn");
  clearMarkupBtn.type = "button";
  clearMarkupBtn.onclick = () => { markupState.strokes = []; redrawMarkupCanvas(); };
  const doneMarkupBtn = element("button", "Done", "markup-tool-btn");
  doneMarkupBtn.type = "button";
  doneMarkupBtn.onclick = () => toggleMarkupMode(false);
  const sendMarkupBtn = element("button", "Send → Edit", "primary-btn markup-send-btn");
  sendMarkupBtn.type = "button";
  sendMarkupBtn.onclick = guarded(async () => {
    const st = window.selectedStageForRecipe(item.id);
    if (!st?.file) return;
    if (!markupState.strokes.length) {
      throw new Error("Draw a markup stroke on the image before sending.");
    }
    const baseImg = await new Promise((resolve, reject) => {
      const loader = new Image();
      loader.crossOrigin = "anonymous";
      loader.onload = () => resolve(loader);
      loader.onerror = () => reject(new Error("Could not load card image for markup export."));
      loader.src = media(st.file);
    });
    const outW = baseImg.naturalWidth || st.width || 1024;
    const outH = baseImg.naturalHeight || st.height || 1024;
    const off = document.createElement("canvas");
    off.width = outW;
    off.height = outH;
    const octx = off.getContext("2d");
    octx.drawImage(baseImg, 0, 0, outW, outH);
    drawMarkupStrokes(octx, outW, outH, markupState.strokes);
    const dataUrl = off.toDataURL("image/png");
    const added = await api("add-image", { id: project.id, image: dataUrl, name: "redline-markup.png" });
    if (typeof window.mergeServerProjectPreservingCanvas === "function") {
      window.mergeServerProjectPreservingCanvas(added.project || added);
    } else if (added?.project || added?.stages) {
      project = added.project || added;
    }
    const uploadedStage = added?.stage || project?.stages?.at(-1);
    markupState.strokes = [];
    toggleMarkupMode(false);
    const editDef = recipeDefinitions.find((r) => r.id === "image-edit" || r.operation === "render");
    if (editDef && uploadedStage) {
      const dropPos = { x: card.offsetLeft + card.offsetWidth + 72, y: card.offsetTop };
      const created = await addRecipe(editDef, uploadedStage, dropPos);
      if (created) {
        created.prompt = "Follow the visual markup annotations accurately and remove all markup ink lines, preserving everything else.";
        render();
        await saveCanvas();
        if (typeof selectCard === "function") selectCard(created.id);
        const createdParts = recipeNodes.get(created.id);
        if (createdParts?.prompt) createdParts.prompt.focus();
      }
    } else {
      render();
      await saveCanvas();
    }
  });
  markupToolbar.append(undoMarkupBtn, clearMarkupBtn, doneMarkupBtn, sendMarkupBtn);

  nodeMedia.append(image, video, videoOverlay, videoScrubBar, markupCanvas, mediaCaptionBar, emptyBox);

  const runningOverlay = element("div", undefined, "running-overlay");
  runningOverlay.hidden = true;
  const spinnerLg = element("span", undefined, "spinner-lg");
  spinnerLg.setAttribute("aria-hidden", "true");
  const runningOverlayText = element("span", "Rendering…", "running-overlay-text");
  runningOverlay.append(spinnerLg, runningOverlayText);
  nodeMedia.append(runningOverlay);

  const versionBar = element("div", undefined, "version-bar");
  versionBar.hidden = true;
  const prevVerBtn = element("button", "‹", "version-btn");
  prevVerBtn.type = "button";
  prevVerBtn.title = "Previous version";
  prevVerBtn.setAttribute("aria-label", "Previous version");
  const verLabel = element("span", "1 / 1", "version-label");
  const nextVerBtn = element("button", "›", "version-btn");
  nextVerBtn.type = "button";
  nextVerBtn.title = "Next version";
  nextVerBtn.setAttribute("aria-label", "Next version");
  versionBar.append(prevVerBtn, verLabel, nextVerBtn);

  card.append(nodeMedia, markupToolbar, versionBar, body);
  $("board").append(card);

  recipeNodes.set(item.id, {
    item, definition, model, modelPill, modelPillLabel, card, nodeMedia, runningOverlay, runningOverlayText,
    versionBar, prevVerBtn, verLabel, nextVerBtn, image, video, videoOverlay, videoPlayBtn, videoAudioBtn,
    videoScrubBar, videoScrubRange, videoTimeLabel, videoGrabBtn,
    syncVideoButtons, mediaCaptionBar, emptyBox, dropZone, fileInput,
    markupCanvas, markupToolbar, toggleMarkupMode, syncMarkupOverlayGeometry,
    cropStage, cropImg, cropBox, collageStage, collagePresetRow, collageBgBtns, collageEditBtn, wipeStage, wipeBeforeImg, wipeAfterImg, wipeDivider,
    inlineMeshStage, inlineMeshBtn, worldStage, worldVideo, worldTimerEl, worldDpadWrap, worldSteerRow, worldMuteBtn, worldRecBtn, titleSpan,
    runButton, updateRunButtonLabel, costBadge, send, downloadPbrBtn, variants, status, maskButton,
    framePosBtns, frameTimeChip, videoJoinPill, multiRefPill, anglePresetBtns, outpaintPresetBtns, relightPresetBtns,
    sketch, renderedSketch, prompt, providerSelect, roleSelect, llmOutputBox, llmOutput,
    inspectMesh, inspectBtn, duplicateBtn, quickHeroBtn, quickSyncBtn, quickExpandBtn, quickMarkupBtn, quickCopyBtn, quickDownloadBtn, removeBtn, activeStage: null, beforeStage: null,
  });
  return recipeNodes.get(item.id);
}

function updateRecipeModel(parts) {
  if (!parts.model) return;
  const endpoint = parts.item.endpoint || parts.definition.endpoint;
  fillModelSelect(parts.model, parts.definition.operation, endpoint);
  if (parts.modelPillLabel) {
    const active = parts.model.value || endpoint;
    parts.modelPillLabel.textContent = typeof modelDisplayName === "function"
      ? modelDisplayName(parts.definition.operation, active)
      : active;
  }
}

function renderRecipeCards() {
  if ((project?.id || null) !== versionTrackerProjectId) {
    for (const [id, ctrl] of [...activeWorldSessions.entries()]) {
      activeWorldSessions.delete(id);
      try { ctrl?.stop?.(); } catch {}
    }
    cardStageSelection.clear();
    cardLastStageCount.clear();
    versionTrackerProjectId = project?.id || null;
  }
  const items = project?.canvas.recipes || [];
  const ids = new Set(items.map(item => item.id));
  for (const [id, parts] of recipeNodes) if (!ids.has(id)) { stopWorldSession(id); parts.card.remove(); recipeNodes.delete(id); }
  for (const item of items) {
    const definition = recipeDefinitions.find(recipe => recipe.id === item.type);
    if (!definition) continue;
    let parts = recipeNodes.get(item.id);
    if (parts && parts.item !== item) {
      disposeInlineMesh(item.id);
      parts.card.remove();
      recipeNodes.delete(item.id);
      parts = null;
    }
    parts ||= makeRecipeCard(item, definition);
    const op = definition.operation;
    parts.card.classList.toggle("is-hero", !!item.hero && !["sticky_note", "section_frame"].includes(op));
    if (parts.quickHeroBtn) {
      parts.quickHeroBtn.textContent = item.hero ? "1×" : "2×";
    }
    if (parts.titleSpan) parts.titleSpan.textContent = item.title || definition.title;
    if (op === "section_frame") {
      if (parts.frameTitleInput && document.activeElement !== parts.frameTitleInput) parts.frameTitleInput.value = item.title || "Exploration";
      const fsize = item.frame_size || { w: 540, h: 380 };
      parts.card.style.width = fsize.w + "px";
      parts.card.style.height = fsize.h + "px";
      parts.card.style.left = item.position.x + "px";
      parts.card.style.top = item.position.y + "px";
      parts.card.classList.toggle("selected", typeof selectedCardIds !== "undefined" ? selectedCardIds.has(item.id) : selectedCardId === item.id);
      continue;
    }
    if (op === "sticky_note") {
      parts.card.dataset.noteColor = item.note_color || "yellow";
      if (parts.prompt && document.activeElement !== parts.prompt) parts.prompt.value = item.prompt || "";
      parts.card.style.left = item.position.x + "px";
      parts.card.style.top = item.position.y + "px";
      parts.card.classList.toggle("selected", typeof selectedCardIds !== "undefined" ? selectedCardIds.has(item.id) : selectedCardId === item.id);
      continue;
    }
    if (op === "prompt_node") {
      if (parts.prompt && document.activeElement !== parts.prompt) parts.prompt.value = item.prompt || "";
      const refKey = "recipe:" + item.id;
      const count = items.filter((r) => r.prompt_source === refKey).length;
      if (parts.syncPill) parts.syncPill.textContent = count > 0 ? "Synced to " + count + (count === 1 ? " card" : " cards") : "Wire + to drive prompts";
      parts.card.style.left = item.position.x + "px";
      parts.card.style.top = item.position.y + "px";
      parts.card.classList.toggle("selected", typeof selectedCardIds !== "undefined" ? selectedCardIds.has(item.id) : selectedCardId === item.id);
      continue;
    }
    updateRecipeModel(parts);
    parts.costBadge.textContent = recipeCostBadge(item, definition);
    parts.updateRunButtonLabel();
    const selected = recipeInputs(item, definition);
    if (parts.framePosBtns) {
      const hasCustomTime = item.frame_time !== undefined && item.frame_time !== null && Number.isFinite(Number(item.frame_time));
      const activePos = item.frame_position || "last";
      for (const [k, btn] of Object.entries(parts.framePosBtns)) {
        btn.classList.toggle("active", !hasCustomTime && k === activePos);
      }
      if (parts.frameTimeChip) {
        parts.frameTimeChip.hidden = !hasCustomTime;
        if (hasCustomTime) parts.frameTimeChip.textContent = "At " + Number(item.frame_time).toFixed(2) + "s";
      }
    }
    if (parts.videoJoinPill) {
      const connectedCount = selected.filter((v) => v && v !== "none").length;
      parts.videoJoinPill.textContent = "Wire 2–6 video clips · " + connectedCount + " connected";
    }
    if (parts.multiRefPill) {
      const connectedCount = selected.filter((v) => v && v !== "none").length;
      parts.multiRefPill.textContent = `Wire 1–${definition.multi_inputs} reference images · ${connectedCount} connected`;
    }
    if (parts.anglePresetBtns) {
      const ch = Number(item.horizontal_angle ?? 45);
      const cv = Number(item.vertical_angle ?? 0);
      for (const { btn, h, v } of Object.values(parts.anglePresetBtns)) {
        btn.classList.toggle("active", ch === h && cv === v);
      }
    }
    if (parts.outpaintPresetBtns) {
      const ar = item.aspect_ratio || "16:9";
      for (const [val, btn] of Object.entries(parts.outpaintPresetBtns)) {
        btn.classList.toggle("active", ar === val);
      }
    }
    if (parts.relightPresetBtns) {
      const st = item.lighting_style || "golden_hour";
      for (const [val, btn] of Object.entries(parts.relightPresetBtns)) {
        btn.classList.toggle("active", st === val);
      }
    }
    if (parts.providerSelect) parts.providerSelect.value = item.provider || "gemini";
    if (parts.roleSelect && item.system_role) parts.roleSelect.value = item.system_role;
    if (parts.prompt && document.activeElement !== parts.prompt) parts.prompt.value = item.prompt || "";

    const cardStages = project.stages.filter(stage => stage.recipe_id === item.id);
    const prevCount = cardLastStageCount.get(item.id) || 0;
    if (cardStages.length > prevCount && cardStages.length > 0) {
      cardStageSelection.set(item.id, cardStages.at(-1).id);
    }
    cardLastStageCount.set(item.id, cardStages.length);
    const stage = window.selectedStageForRecipe(item.id);

    if (parts.versionBar) {
      if (cardStages.length > 1) {
        const idx = Math.max(0, cardStages.findIndex(s => s.id === stage?.id));
        const activeStage = cardStages[idx] || stage;
        const epTag = activeStage?.endpoint
          ? " · " + (typeof modelDisplayName === "function"
              ? modelDisplayName(definition.operation, activeStage.endpoint)
              : activeStage.endpoint.split("/").at(-1))
          : "";
        parts.verLabel.textContent = (idx + 1) + " / " + cardStages.length + epTag;
        parts.verLabel.title = parts.verLabel.textContent;
        parts.prevVerBtn.disabled = idx <= 0;
        parts.nextVerBtn.disabled = idx >= cardStages.length - 1;
        parts.prevVerBtn.onclick = (event) => {
          event.stopPropagation();
          if (idx > 0) {
            cardStageSelection.set(item.id, cardStages[idx - 1].id);
            renderRecipeCards();
            if (typeof arrange === "function") arrange();
            if (inspectedRecipeId === item.id) renderInspector();
          }
        };
        parts.nextVerBtn.onclick = (event) => {
          event.stopPropagation();
          if (idx < cardStages.length - 1) {
            cardStageSelection.set(item.id, cardStages[idx + 1].id);
            renderRecipeCards();
            if (typeof arrange === "function") arrange();
            if (inspectedRecipeId === item.id) renderInspector();
          }
        };
        parts.versionBar.hidden = false;
      } else {
        parts.versionBar.hidden = true;
      }
    }
    parts.inspectMesh.hidden = !["mesh", "gsplat"].includes(stage?.media_type);
    if (parts.quickSyncBtn) {
      const hasPrompt = definition.prompt !== undefined || definition.text_only;
      const siblingCount = hasPrompt ? items.filter(r => r.id !== item.id && r.type === item.type).length : 0;
      parts.quickSyncBtn.hidden = siblingCount === 0;
    }
    if (parts.quickCopyBtn) {
      const canCopy = !!(stage && stage.file && (stage.media_type || "image") === "image" && !definition.text_only);
      parts.quickCopyBtn.hidden = !canCopy;
    }
    if (parts.quickExpandBtn) {
      const canExpand = !!(stage && stage.file && (stage.media_type || "image") === "image" && !definition.text_only);
      parts.quickExpandBtn.hidden = !canExpand;
    }
    if (parts.quickDownloadBtn) {
      const canDl = !!(stage && stage.file && (!definition.text_only || definition.media_type === "video"));
      parts.quickDownloadBtn.hidden = !canDl;
      if (canDl) {
        parts.quickDownloadBtn.href = media(stage.file);
        parts.quickDownloadBtn.download = stage.file;
      }
    }
    const isTextMedia = definition.media_type === "text";
    const isPbr = ["pbr_text", "pbr_extract"].includes(definition.operation);
    const batch = ((definition.text_only && !definition.media_type) || isPbr) ? latestBatch(item) : [];
    if (parts.downloadPbrBtn) {
      const hasPbr = isPbr && batch.length > 0;
      parts.downloadPbrBtn.hidden = !hasPbr;
      if (hasPbr) {
        parts.downloadPbrBtn.href = "/edit-workspace/pbr-pack?id=" + encodeURIComponent(project.id) + "&recipe=" + encodeURIComponent(item.id) + (batch[0]?.batch_id ? "&batch=" + encodeURIComponent(batch[0].batch_id) : "");
      }
    }
    const hasVariations = (definition.text_only && !definition.media_type && batch.length > 0) || (isPbr && batch.length > 1);
    if ((definition.text_only && !definition.media_type) || isPbr) renderVariations(parts.variants, hasVariations ? batch : []);
    if (parts.quickMarkupBtn) {
      const canMarkup = !!(stage && stage.file && (stage.media_type || "image") === "image" && !definition.text_only && !parts.cropStage && !parts.wipeStage && !parts.sketch && !hasVariations && !["mesh", "gsplat", "local_collage"].includes(op));
      parts.quickMarkupBtn.hidden = !canMarkup;
      if (!canMarkup && parts.toggleMarkupMode) parts.toggleMarkupMode(false);
      else if (canMarkup && parts.card.classList.contains("is-markup-active") && parts.syncMarkupOverlayGeometry) {
        requestAnimationFrame(() => parts.syncMarkupOverlayGeometry());
      }
    }

    let beforeStage = null;
    if (parts.sketch) {
      const sourceId = stage ? stage.base_stage : resolveInputStageRef(selected[0]);
      const sourceStage = project.stages.find(saved => saved.id === sourceId);
      parts.sketch.width = sourceStage?.width || project.width;
      parts.sketch.height = sourceStage?.height || project.height;
      parts.sketch.src = media(sourceStage?.file || "source.png");
      parts.renderedSketch.closest("figure").hidden = !stage;
      if (stage) {
        parts.renderedSketch.width = stage.width || project.width;
        parts.renderedSketch.height = stage.height || project.height;
        parts.renderedSketch.src = media(stage.file);
      }
      beforeStage = sourceStage || { id: "source", file: "source.png", width: project.width, height: project.height, operation: "source" };
    } else if (stage && ["edit", "remove", "background", "cutout", "render", "multi_ref", "outpaint", "camera_angle", "relight", "upscale", "local_upscale", "local_canny", "gemini_render"].includes(definition.operation)) {
      const beforeRef = stage.base_stage || resolveInputStageRef(selected[0]);
      if (beforeRef && beforeRef !== stage.id) {
        beforeStage = project.stages.find(saved => saved.id === beforeRef) ||
          (beforeRef === "source" ? { id: "source", file: "source.png", width: project.width, height: project.height, operation: "source" } : null);
      }
    }
    parts.activeStage = stage && (stage.media_type || "image") === "image" ? stage : null;
    parts.beforeStage = beforeStage;

    const isWorldLive = !!(op === "fal_world" && activeWorldSessions.has(item.id));
    const hasWorldPosterRef = !!(op === "fal_world" && resolveInputStageRef(selected[0]));
    if (parts.worldStage) parts.worldStage.hidden = !isWorldLive;
    const showCollageEditor = !!(op === "local_collage" && parts.collageStage && (!stage || item._editCollageLayout));
    const showImage = !isWorldLive && !isTextMedia && (!definition.text_only || op === "image_node") && !hasVariations && !parts.sketch && !parts.wipeStage && !showCollageEditor && (!!stage || (!!definition.media_type && !definition.video_input && !definition.text_only && (op !== "fal_world" || hasWorldPosterRef))) && stage?.media_type !== "video";
    parts.image.hidden = !showImage || (["mesh", "gsplat"].includes(op) && inlineMeshViewers.has(item.id));
    if (parts.dropZone) parts.dropZone.hidden = !!(op === "image_node" && stage);
    if (parts.inlineMeshBtn) parts.inlineMeshBtn.hidden = !(["mesh", "gsplat"].includes(op) && ["mesh", "gsplat"].includes(stage?.media_type) && !inlineMeshViewers.has(item.id));
    if (parts.collageStage) {
      const refs = (Array.isArray(item.inputs) ? item.inputs : []).map(resolveInputStageRef).filter(Boolean);
      const layerFiles = refs.map((ref) => ref === "source" ? "source.png" : project.stages.find((s) => s.id === ref)?.file).filter(Boolean);
      const showCollage = !!(showCollageEditor && layerFiles.length);
      parts.collageStage.hidden = !showCollage;
      if (parts.collageEditBtn) {
        parts.collageEditBtn.hidden = !stage;
        parts.collageEditBtn.textContent = item._editCollageLayout ? "View Output" : "Edit Layout";
      }
      if (parts.collageBgBtns) {
        const bgCur = item.collage_layout?.bg || "dark";
        for (const [k, btn] of Object.entries(parts.collageBgBtns)) btn.classList.toggle("active", k === bgCur);
      }
      if (showCollage) {
        item.collage_layout ||= { bg: "dark", layers: defaultCollageLayout(layerFiles.length, "grid") };
        while (item.collage_layout.layers.length < layerFiles.length) {
          const idx = item.collage_layout.layers.length;
          item.collage_layout.layers.push(defaultCollageLayout(4, "grid")[idx % 4]);
        }
        parts.collageStage.dataset.bg = item.collage_layout.bg || "dark";
        parts.collageStage.replaceChildren();
        layerFiles.forEach((fname, idx) => {
          const layer = item.collage_layout.layers[idx];
          const box = element("div", undefined, "collage-layer");
          box.style.left = (layer.x * 100) + "%";
          box.style.top = (layer.y * 100) + "%";
          box.style.width = (layer.w * 100) + "%";
          box.style.zIndex = String((layer.z ?? idx) + 1);
          const lImg = element("img");
          lImg.src = media(fname);
          lImg.alt = "Layer " + (idx + 1);
          const handle = element("span", undefined, "collage-scale-handle");
          box.append(lImg, handle);
          box.onpointerdown = (e) => {
            e.stopPropagation();
            const isScale = e.target === handle;
            const maxZ = Math.max(0, ...item.collage_layout.layers.map((l) => Number(l.z) || 0));
            layer.z = maxZ + 1;
            box.style.zIndex = String(layer.z + 1);
            box.classList.add("is-active");
            const bounds = parts.collageStage.getBoundingClientRect();
            const start = { ...layer };
            const sx = e.clientX, sy = e.clientY;
            box.setPointerCapture(e.pointerId);
            const onMove = (ev) => {
              if (!bounds.width || !bounds.height) return;
              const dx = (ev.clientX - sx) / bounds.width;
              const dy = (ev.clientY - sy) / bounds.height;
              if (isScale) {
                layer.w = +Math.max(0.12, Math.min(0.96, start.w + dx)).toFixed(4);
                box.style.width = (layer.w * 100) + "%";
              } else {
                layer.x = +Math.max(-0.2, Math.min(0.92, start.x + dx)).toFixed(4);
                layer.y = +Math.max(-0.2, Math.min(0.92, start.y + dy)).toFixed(4);
                box.style.left = (layer.x * 100) + "%";
                box.style.top = (layer.y * 100) + "%";
              }
            };
            const onUp = () => {
              box.classList.remove("is-active");
              box.removeEventListener("pointermove", onMove);
              box.removeEventListener("pointerup", onUp);
              box.removeEventListener("pointercancel", onUp);
              saveSoon();
            };
            box.addEventListener("pointermove", onMove);
            box.addEventListener("pointerup", onUp);
            box.addEventListener("pointercancel", onUp);
          };
          parts.collageStage.append(box);
        });
      }
    }
    if (parts.cropStage) {
      const srcRef = resolveInputStageRef(selected[0]);
      const srcStage = srcRef && srcRef !== "source" ? project.stages.find((s) => s.id === srcRef) : null;
      const srcFile = srcStage?.file || (srcRef === "source" ? "source.png" : null);
      const showCrop = !!(op === "local_crop" && !stage && srcFile);
      parts.cropStage.hidden = !showCrop;
      if (showCrop) {
        parts.cropImg.src = media(srcFile);
        const r = item.crop_rect || { x: 0.15, y: 0.15, w: 0.7, h: 0.7 };
        parts.cropBox.style.left = (r.x * 100) + "%";
        parts.cropBox.style.top = (r.y * 100) + "%";
        parts.cropBox.style.width = (r.w * 100) + "%";
        parts.cropBox.style.height = (r.h * 100) + "%";
      }
    }
    if (parts.wipeStage) {
      const refs = (Array.isArray(item.inputs) ? item.inputs : []).map(resolveInputStageRef).filter(Boolean);
      const getFile = (ref) => ref === "source" ? "source.png" : project.stages.find((s) => s.id === ref)?.file;
      const f1 = refs[0] ? getFile(refs[0]) : null;
      const f2 = refs[1] ? getFile(refs[1]) : null;
      const showWipe = !!(f1 && f2);
      parts.wipeStage.hidden = !showWipe;
      if (showWipe) {
        parts.wipeBeforeImg.src = media(f1);
        parts.wipeAfterImg.src = media(f2);
        const pct = Number.isFinite(item.wipe_pos) ? item.wipe_pos : 50;
        parts.wipeDivider.style.left = pct + "%";
        parts.wipeAfterImg.style.clipPath = "inset(0 0 0 " + pct + "%)";
      }
    }
    parts.image.style.cursor = parts.activeStage ? "zoom-in" : "";
    parts.image.title = parts.activeStage ? "Click to inspect full-resolution image" : "";
    if (parts.renderedSketch) {
      parts.renderedSketch.style.cursor = parts.activeStage ? "zoom-in" : "";
      parts.renderedSketch.title = parts.activeStage ? "Click to compare sketch vs render" : "";
    }
    if (parts.sketch) {
      parts.sketch.style.cursor = (parts.activeStage || parts.beforeStage) ? "zoom-in" : "";
    }
    if (showImage) {
      if (stage) {
        const posterRef = resolveInputStageRef(selected[0]);
        const posterStage = posterRef && posterRef !== "source" ? project.stages.find((saved) => saved.id === posterRef) : null;
        const posterFile = stage.preview_file || posterStage?.file || "source.png";
        parts.image.width = stage.width || project.width;
        parts.image.height = stage.height || project.height;
        parts.image.src = media(["video", "mesh", "gsplat"].includes(stage.media_type) ? posterFile : stage.file);
      } else if (definition.media_type) {
        const resolved = resolveInputStageRef(selected[0]);
        const input = resolved === "selected" ? project.active_base || "source" : resolved;
        const inputStage = project.stages.find(saved => saved.id === input);
        parts.image.width = inputStage?.width || project.width;
        parts.image.height = inputStage?.height || project.height;
        parts.image.src = media(inputStage?.file || "source.png");
      }
    }

    parts.video.hidden = stage?.media_type !== "video";
    if (parts.videoOverlay) parts.videoOverlay.hidden = stage?.media_type !== "video";
    if (parts.videoScrubBar) parts.videoScrubBar.hidden = stage?.media_type !== "video";
    if (stage?.media_type === "video") {
      const url = new URL(media(stage.file), location.href).href;
      if (parts.video.src !== url) parts.video.src = url;
      parts.video.poster = media(stage.preview_file || "source.png");
      if (parts.syncVideoButtons) parts.syncVideoButtons();
    } else if (parts.video.dataset.pinned || parts.video.dataset.scrubbed) {
      parts.video.dataset.pinned = "";
      parts.video.dataset.scrubbed = "";
      if (!parts.video.paused) parts.video.pause();
    }

    const hasMedia = isWorldLive || (op === "fal_world" && showImage && hasWorldPosterRef) || !!(showImage && stage) || !parts.video.hidden || !!(parts.sketch && stage) || hasVariations;
    parts.card.classList.toggle("has-media", hasMedia);
    if (parts.mediaCaptionBar) {
      if (hasMedia && stage && !hasVariations) {
        const ep = stage.endpoint || item.endpoint || definition.endpoint || "";
        const shortModel = ep && typeof modelDisplayName === "function"
          ? modelDisplayName(definition.operation, ep)
          : (definition.title || "");
        const splatCount = stage.observed?.splat_count;
        const tag = stage.media_type === "video"
          ? "VIDEO"
          : stage.media_type === "mesh"
            ? "3D GLB"
            : stage.media_type === "gsplat"
              ? (splatCount ? `${Math.round(splatCount / 1000)}K SPLATS · PLY` : "3DGS PLY")
              : (stage.width && stage.height ? stage.width + "×" + stage.height : "");
        parts.mediaCaptionBar.replaceChildren(
          element("span", shortModel, "media-caption-model"),
          element("span", tag, "media-caption-tag")
        );
        parts.mediaCaptionBar.hidden = false;
      } else {
        parts.mediaCaptionBar.hidden = true;
      }
    }

    parts.emptyBox.hidden = isWorldLive || !!parts.sketch || showImage || !parts.video.hidden || hasVariations || (isTextMedia && !!stage) || !!(parts.dropZone) || !!(parts.cropStage && !parts.cropStage.hidden) || !!(parts.collageStage && !parts.collageStage.hidden) || !!(parts.wipeStage && !parts.wipeStage.hidden);

    if (isTextMedia && parts.llmOutputBox) {
      if (stage) {
        parts.llmOutputBox.hidden = false;
        const cached = fetchStageText(stage, (loaded) => {
          parts.llmOutput.value = loaded;
          arrange();
        });
        parts.llmOutput.value = typeof cached === "string" ? cached : "Loading…";
      } else {
        parts.llmOutputBox.hidden = true;
        parts.llmOutput.value = "";
      }
    }

    parts.send.hidden = isTextMedia || definition.text_only || !stage || !["image", "video"].includes(stage.media_type || "image") || stage.operation === "segment";
    parts.status.textContent = isWorldLive
      ? "LIVE · WEBRTC"
      : stage
      ? isTextMedia
        ? (op === "describe_image" ? "CAPTION · VISION" : "TEXT · " + (stage.provider || item.provider || "LLM").toUpperCase())
        : ["video", "mesh", "gsplat"].includes(stage.media_type)
          ? stage.media_type.toUpperCase() + " · " + (stage.bytes / 1048576).toFixed(1) + " MB"
          : stage.width + " × " + stage.height
      : "";
    parts.status.hidden = !parts.status.textContent;
    parts.card.style.left = item.position.x + "px";
    parts.card.style.top = item.position.y + "px";
    parts.card.classList.toggle("selected", typeof selectedCardIds !== "undefined" ? selectedCardIds.has(item.id) : (typeof selectedCardId !== "undefined" && selectedCardId === item.id));
  }

  recipeControls();
  const jump = $("jump-to"), previous = jump.value;
  jump.replaceChildren(new Option("Focus…", ""));
  const freeform = isFreeform();
  for (const [key, id] of Object.entries(nodeIds)) {
    if (freeform && key !== "source") continue;
    jump.add(new Option({source:"Source",a:"Render A",b:"Render B",selected:"Selected",edit:"Masked edit",export:"Export"}[key], id));
  }
  for (const item of items) jump.add(new Option(recipeDefinitions.find(r => r.id === item.type)?.title || item.type, item.id));
  jump.value = previous;
  if (typeof updateRunAllButton === "function") updateRunAllButton();
}

function getRunnableBatchEntries() {
  const recipes = project?.canvas?.recipes || [];
  if (!recipes.length) {
    return { entries: [], autoCompareRecipeId: null, unrenderedCount: 0, totalRunnable: 0 };
  }
  const stages = project?.stages || [];
  const runnable = [];
  for (const item of recipes) {
    const def = recipeDefinitions.find((r) => r.id === item.type);
    if (!def) continue;
    if (["compare", "cutout", "segment", "fal_world"].includes(def.operation)) continue;
    if (def.reference === true && !item.reference_file) continue;
    if (!def.text_only) {
      const inputs = recipeInputs(item, def).filter(Boolean);
      const waitingOnUpstream = inputs.some((ref) => {
        if (typeof ref !== "string" || !ref.startsWith("recipe:")) return false;
        return resolveInputStageRef(ref).startsWith("recipe:");
      });
      if (waitingOnUpstream) continue;
    }
    const hasStage = stages.some((s) => s.recipe_id === item.id);
    runnable.push({ item, def, hasStage });
  }

  const unrendered = runnable.filter((entry) => !entry.hasStage);
  let chosen = [];
  if (unrendered.length >= 2) chosen = unrendered;
  else if (runnable.length >= 2) chosen = runnable;

  const entries = chosen.map(({ item, def }) => ({
    recipeId: item.id,
    label: def.title || item.type,
    item,
    definition: def,
    request: buildRecipeRequest(item, def),
  }));

  const chosenIds = new Set(chosen.map((e) => e.item.id));
  let autoCompareRecipeId = null;
  for (const item of recipes) {
    const def = recipeDefinitions.find((r) => r.id === item.type);
    if (!def || def.operation !== "compare") continue;
    const compareInputs = recipeInputs(item, def).filter(Boolean);
    const wiredToBatch = compareInputs.some((ref) => {
      if (typeof ref !== "string") return false;
      if (ref.startsWith("recipe:")) return chosenIds.has(ref.slice(7));
      const st = stages.find((s) => s.id === ref);
      return !!(st?.recipe_id && chosenIds.has(st.recipe_id));
    });
    if (wiredToBatch) {
      autoCompareRecipeId = item.id;
      break;
    }
  }

  return {
    entries,
    autoCompareRecipeId,
    unrenderedCount: unrendered.length,
    totalRunnable: runnable.length,
  };
}
window.getRunnableBatchEntries = getRunnableBatchEntries;

function updateRunAllButton() {
  const btn = $("toolbar-run-all");
  if (!btn) return;
  const scratchpadEl = $("scratchpad");
  if (!project || (scratchpadEl && !scratchpadEl.hidden)) {
    btn.hidden = true;
    return;
  }
  const waves = typeof window.buildPipelineWaves === "function" ? window.buildPipelineWaves(null) : [];
  if (waves.length > 1) {
    const chainTotal = waves.flat().length;
    setButtonContent(btn, "sparkles", "Run Chain (" + chainTotal + ")", 14);
    btn.hidden = false;
    btn.disabled = (typeof opening !== "undefined" && opening);
    return;
  }
  const { entries, unrenderedCount, totalRunnable } = getRunnableBatchEntries();
  if (entries.length < 2) {
    btn.hidden = true;
    return;
  }
  const isPartial = unrenderedCount >= 2 && unrenderedCount < totalRunnable;
  const label = isPartial ? "Run " + entries.length + " Remaining" : "Run All (" + entries.length + ")";
  setButtonContent(btn, "sparkles", label, 14);
  btn.hidden = false;
  btn.disabled = (typeof opening !== "undefined" && opening);
}
window.updateRunAllButton = updateRunAllButton;

function recipeControls() {
  $("recipes-open").disabled = !project;
  for (const parts of recipeNodes.values()) {
    const cardBusy = !!(typeof window.jobForRecipe === "function" && window.jobForRecipe(parts.item.id));
    for (const control of [parts.runButton, parts.maskButton, parts.send, parts.model, parts.modelPill, parts.duplicateBtn, parts.quickSyncBtn, parts.removeBtn, parts.providerSelect, parts.roleSelect, ...(parts.variants?.querySelectorAll?.("button") || [])]) {
      if (control) control.disabled = cardBusy;
    }
    const worldBusy = activeWorldSessions.has(parts.item.id);
    if (worldBusy) {
      if (parts.model) parts.model.disabled = true;
      if (parts.modelPill) parts.modelPill.disabled = true;
      if (parts.runButton) parts.runButton.disabled = false;
    }
    if (parts.model && !selectedModelAvailable(parts.model) && parts.runButton && !worldBusy) {
      parts.runButton.disabled = true;
    }
  }
}

function resolveSourceCardElement(ref) {
  if (!ref || ref === "none") return null;
  if (ref === "selected") {
    if (isFreeform()) {
      const active = project.active_base;
      const stage = active && project.stages.find(s => s.id === active);
      return stage?.recipe_id ? document.getElementById(stage.recipe_id) : $("source-card");
    }
    return $("selected-card");
  }
  if (ref === "source") return $("source-card");
  if (ref.startsWith("recipe:")) return document.getElementById(ref.slice(7));
  const stage = project.stages.find(s => s.id === ref);
  if (!stage) return null;
  if (stage.recipe_id) return document.getElementById(stage.recipe_id);
  if (stage.operation === "render_a") return $("render-a-card");
  if (stage.operation === "render_b") return $("render-b-card");
  return $("edit-card");
}

function appendRecipeWire(from, to, meta) {
  if (!from || !to || from === to || from.hidden || to.hidden) return;
  const x1 = from.offsetLeft + from.offsetWidth;
  const y1 = from.offsetTop + 18;
  const x2 = to.offsetLeft;
  const y2 = meta.linkKind === "reference_source" ? (to.offsetTop + 56) : (to.offsetTop + 18);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", `M ${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}`);
  path.classList.add("active", "recipe-wire");
  if (meta.linkKind === "prompt_source") path.classList.add("prompt-wire");
  if (meta.linkKind === "reference_source") path.classList.add("ref-wire");
  if (meta.isVideoWire) path.classList.add("video-wire");
  path.dataset.fromNode = from.dataset.node || from.id || "";
  path.dataset.toNode = to.dataset.node || to.id || "";
  path.dataset.toRecipe = meta.toRecipe;
  path.dataset.linkKind = meta.linkKind;
  if (meta.inputIndex !== undefined) path.dataset.inputIndex = String(meta.inputIndex);
  if (typeof attachWireHandlers === "function") attachWireHandlers(path);
  $("connections").append(path);
}

function recipeConnections() {
  for (const item of project?.canvas.recipes || []) {
    const definition = recipeDefinitions.find(recipe => recipe.id === item.type);
    const to = document.getElementById(item.id);
    if (!to) continue;
    if (!definition?.text_only) {
      const inputs = recipeInputs(item, definition);
      inputs.forEach((chosen, index) => {
        if (!chosen || chosen === "none") return;
        const from = resolveSourceCardElement(chosen);
        const fromKey = from?.dataset?.node || from?.id || "";
        const fromRecipe = project.canvas?.recipes?.find(r => r.id === fromKey);
        const fromDef = fromRecipe && recipeDefinitions.find(d => d.id === fromRecipe.type);
        const isVideoWire = !!(fromDef?.media_type === "video" && definition?.video_input);
        appendRecipeWire(from, to, {
          toRecipe: item.id,
          linkKind: Array.isArray(item.inputs) ? "inputs" : "input",
          inputIndex: index,
          isVideoWire,
        });
      });
    }
    if (item.prompt_source) {
      const from = resolveSourceCardElement(item.prompt_source);
      appendRecipeWire(from, to, { toRecipe: item.id, linkKind: "prompt_source" });
    }
    if (item.reference_source) {
      const from = resolveSourceCardElement(item.reference_source);
      appendRecipeWire(from, to, { toRecipe: item.id, linkKind: "reference_source" });
    }
  }
}

function renderRecipeLibrary() {
  const search = $("recipe-search").value.toLowerCase(), group = $("recipe-group").value;
  const showAdvanced = !!$("recipes-show-advanced")?.checked;
  $("recipe-library").replaceChildren();
  const isTextLink = linkedStage?.media_type === "text";
  const isVideoLink = linkedStage?.media_type === "video";
  for (const definition of recipeDefinitions) {
    if (definition.advanced && !showAdvanced) continue;
    if (isTextLink) {
      if (definition.operation === "llm_partner" || (definition.prompt === undefined && !definition.text_only)) continue;
    } else if (isVideoLink) {
      if (!definition.video_input) continue;
    } else if (linkedStage && (definition.text_only || definition.video_input || (!allowsLarge(definition) &&
      (linkedStage.width !== project.width || linkedStage.height !== project.height)))) {
      continue;
    }
    if (group !== "All" && group !== definition.group) continue;
    if (!(definition.title + " " + definition.description).toLowerCase().includes(search)) continue;
    const entry = element("article", undefined, "recipe-entry");
    const add = element("button", linkedStage ? "Connect → " + definition.title : "Add to canvas", "primary-btn");
    add.onclick = guarded(() => {
      const dropPos = pendingDropPosition;
      pendingDropPosition = null;
      return addRecipe(definition, linkedStage, dropPos);
    });
    entry.append(element("span", definition.group + " · " + definition.cost, "recipe-meta"), element("h3", definition.title),
      element("p", definition.description));
    entry.append(add);
    $("recipe-library").append(entry);
  }
}

async function loadRecipes() {
  recipeDefinitions = (await api("recipes")).recipes;
  renderRecipeLibrary();
  $("text-start").disabled = false;
}
