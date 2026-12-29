const $ = (id) => document.getElementById(id);
const viewport = $("viewport");
const mask = document.createElement("canvas");
const maskContext = mask.getContext("2d", { willReadFrequently: true });
const context = $("canvas").getContext("2d");
const positions = {
  source: { x: 48, y: 240 }, a: { x: 400, y: 48 }, b: { x: 400, y: 480 },
  selected: { x: 760, y: 240 }, edit: { x: 1120, y: 240 }, export: { x: 1480, y: 240 },
};
const nodeIds = {
  source: "source-card", a: "render-a-card", b: "render-b-card",
  selected: "selected-card", edit: "edit-card", export: "export-card",
};
const defaults = {
  a: { prompt: $("prompt-a").value, model: "blackforestlabs/flux-3.1/edit-image" },
  b: { prompt: $("prompt-b").value, model: "google/nano-banana-3/edit" },
};
const coreModelOperations = {
  "model-a": "render_a", "model-b": "render_b", model: "edit",
  "model-background": "background", "model-segment": "segment", "model-upscale": "upscale",
};
const extraModelOperations = ["background", "segment", "upscale"];
const DEFAULT_OPERATION_CATEGORIES = {
  text_image: "text-to-image",
  render_a: "image-to-image",
  render_b: "image-to-image",
  render: "image-to-image",
  sketch_render: "image-to-image",
  edit: "image-to-image",
  remove: "image-to-image",
  background: "image-to-image",
  upscale: "image-to-image",
  video: "image-to-video",
  video_edit: "video-to-video",
  text_video: "text-to-video",
  ref_video: "image-to-video",
  video_audio: "video-to-audio",
  mesh: "image-to-3d",
  gsplat: "image-to-3d",
  fal_world: "worlds",
  multi_ref: "image-to-image",
  outpaint: "image-to-image",
  camera_angle: "image-to-image",
  relight: "image-to-image",
  depth: "image-to-image",
  material_id: "image-to-image",
  detect: "image-to-image",
  describe_image: "vision",
  pbr_text: "text-to-image",
  pbr_extract: "image-to-image",
};
let modelChoices = {};
let operationCategories = { ...DEFAULT_OPERATION_CATEGORIES };
let catalogModels = [];
let modelCatalogContext = null;
let modelCatalogLimit = 50;
let project = null;
let source = null;
let dirty = false;
let erasing = false;
let brushDrag = null;
let undo = [];
let panDrag = null;
let cardDrag = null;
let polling = false;
let monitorPromise = null;
let jobTimerInterval = null;
const jobStartFallbacks = new Map();
let opening = false;
let saveTimer;
let toastTimer;
let currentEditId = null;
let inspectedRecipeId = null;
let selectedCardId = null;
const selectedCardIds = new Set();
let canvasTool = "pan";
let marqueeDrag = null;
let resizeFrameDrag = null;
let studioMode = (() => {
  try { return localStorage.getItem("scratchpad_studio_mode") !== "false"; } catch { return true; }
})();
let uiTheme = (() => {
  try { return localStorage.getItem("scratchpad_theme") === "light" ? "light" : "dark"; } catch { return "dark"; }
})();

function applyTheme() {
  if (uiTheme === "light") document.documentElement.dataset.theme = "light";
  else delete document.documentElement.dataset.theme;
  const btn = $("theme-toggle");
  if (btn) {
    const isLight = uiTheme === "light";
    btn.setAttribute("aria-pressed", String(isLight));
    const nextLabel = isLight ? "Switch to Dark Mode" : "Switch to Light Mode";
    btn.title = nextLabel;
    btn.setAttribute("aria-label", nextLabel);
    if (typeof uiIcon === "function") btn.replaceChildren(uiIcon(isLight ? "moon" : "sun", 14));
    else btn.textContent = isLight ? "Dark" : "Light";
  }
}
let spaceDown = false;
let lightboxState = null;
let view = { x: 32, y: 32, zoom: 0.75 };
let allProjectsCache = [];
let trashedProjectsCache = [];
let activeHubTab = "saved";

function applyStudioMode() {
  document.body.classList.toggle("studio-mode", !!studioMode);
  const btn = $("toggle-studio-mode");
  if (btn) {
    btn.setAttribute("aria-pressed", String(!!studioMode));
    btn.title = studioMode
      ? "Studio Mode on: media-first folded cards (click to show all controls)"
      : "Full Mode on: all card controls visible (click for media-first Studio Mode)";
    const label = studioMode ? "Studio" : "Full";
    if (typeof uiIcon === "function") btn.replaceChildren(uiIcon("eye", 14), document.createTextNode(label));
    else btn.textContent = label;
  }
}

function applyCanvasTool() {
  viewport.classList.toggle("select-mode", canvasTool === "select");
  if ($("tool-pan")) $("tool-pan").setAttribute("aria-pressed", String(canvasTool === "pan"));
  if ($("tool-select")) $("tool-select").setAttribute("aria-pressed", String(canvasTool === "select"));
}

function setCanvasTool(tool) {
  canvasTool = tool === "select" ? "select" : "pan";
  applyCanvasTool();
}

function syncSelectedDomClasses() {
  document.querySelectorAll(".node.selected").forEach((node) => node.classList.remove("selected"));
  for (const id of selectedCardIds) {
    const el = document.getElementById(id) || (nodeIds[id] && $(nodeIds[id]));
    if (el) el.classList.add("selected");
  }
}

function selectCards(ids) {
  const prev = selectedCardId;
  selectedCardIds.clear();
  for (const id of ids || []) {
    if (id) selectedCardIds.add(id);
  }
  selectedCardId = selectedCardIds.size ? [...selectedCardIds].at(-1) : null;
  syncSelectedDomClasses();
  if (typeof window.syncWireHighlights === "function") window.syncWireHighlights();
  if (studioMode && prev !== selectedCardId && typeof arrange === "function") {
    requestAnimationFrame(() => arrange());
  }
}

function selectCard(id, { additive = false, toggle = false } = {}) {
  const prev = selectedCardId;
  if (!id) {
    selectedCardIds.clear();
    selectedCardId = null;
  } else if (toggle) {
    if (selectedCardIds.has(id)) selectedCardIds.delete(id);
    else selectedCardIds.add(id);
    selectedCardId = selectedCardIds.size ? [...selectedCardIds].at(-1) : null;
  } else if (additive) {
    selectedCardIds.add(id);
    selectedCardId = id;
  } else {
    selectedCardIds.clear();
    selectedCardIds.add(id);
    selectedCardId = id;
  }
  syncSelectedDomClasses();
  if (typeof window.syncWireHighlights === "function") window.syncWireHighlights();
  if (studioMode && prev !== selectedCardId && typeof arrange === "function") {
    requestAnimationFrame(() => arrange());
  }
}

window.activeJobsList = function activeJobsList() {
  if (!project) return [];
  if (project.jobs && typeof project.jobs === "object") {
    const list = Object.values(project.jobs).filter((j) => j && typeof j === "object");
    if (list.length) return list;
  }
  return project.job ? [project.job] : [];
};

window.jobForRecipe = function jobForRecipe(recipeId) {
  if (!recipeId) return null;
  return window.activeJobsList().find((j) => j.recipe_id === recipeId) || null;
};

window.mergeServerProjectPreservingCanvas = function mergeServerProjectPreservingCanvas(updated) {
  if (!updated) return project;
  if (project && updated.id === project.id && project.canvas) {
    updated.canvas = project.canvas;
  }
  project = updated;
  return project;
};

function hydrateStaticIcons() {
  if (typeof uiIcon !== "function") return;
  const savedCount = allProjectsCache.filter((item) => !item.draft).length;
  const specs = [
    ["sketch-open", "pen", "Sketch", 14],
    ["projects-open", "layers", savedCount > 0 ? "Boards (" + savedCount + ")" : "Boards", 14],
    ["header-save-project", "check", "Save", 14],
    ["clear-board-btn", "trash", "", 13],
    ["tool-pan", "hand", "Pan", 13],
    ["tool-select", "pointer", "Select", 13],
    ["scratch-pen", "pen", "Pen", 14],
    ["scratch-eraser", "eraser", "Eraser", 14],
    ["scratch-undo", "undo", "Undo", 14],
    ["scratch-grid", "grid", "Grid", 14],
    ["recipes-open", "plus", "Add Node", 14],
    ["templates-open", "layers", "Templates", 14],
    ["settings-open", "settings", "Settings", 14],
    ["more-menu-btn", "more", "", 15],
    ["fit", "fit", "Fit", 14],
    ["zoom-in", "zoom-in", "", 14],
    ["zoom-out", "minus", "", 14],
    ["canvas-undo", "undo", "Undo", 14],
    ["canvas-redo", "redo", "Redo", 14],
    ["tidy-canvas", "tidy", "Tidy", 14],
    ["toolbar-fanout", "columns", "Fan Out", 14],
    ["toolbar-run-all", "sparkles", "Run All", 14],
    ["source-fanout", "columns", "Compare Models…", 14],
    ["lightbox-copy", "clipboard", "Copy image", 14],
    ["lightbox-download", "download", "Download", 14],
    ["lightbox-send", "send", "Send to node…", 14],
    ["lightbox-comfy", "comfy", "Open in ComfyUI", 14],
  ];
  for (const [id, iconName, text, size] of specs) {
    const el = $(id);
    if (!el) continue;
    el.replaceChildren(uiIcon(iconName, size));
    if (text) el.append(document.createTextNode(text));
  }
  if (typeof window.updateSettingsKeyIndicator === "function" && typeof providerSettingsCache !== "undefined") {
    window.updateSettingsKeyIndicator(providerSettingsCache);
  }
  applyStudioMode();
  applyTheme();
}

function setEngineOnline(online) {
  const badge = $("engine-offline-badge");
  if (badge) badge.hidden = !!online;
}

async function api(route, data) {
  const options = data === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  };
  let response;
  try {
    response = await fetch("api/" + route, options);
  } catch (err) {
    if (err instanceof TypeError || err?.name === "TypeError") {
      setEngineOnline(false);
      throw new Error("ComfyUI Desktop is offline. Start ComfyUI Desktop and retry.");
    }
    throw err;
  }
  setEngineOnline(true);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || response.statusText);
  return result;
}

function showStatus(message, { sticky = false } = {}) {
  const toast = $("status-toast");
  if (!toast) return;
  clearTimeout(toastTimer);
  toast.classList.remove("is-running");
  if (!message) {
    toast.hidden = true;
    return;
  }
  toast.textContent = message;
  toast.hidden = false;
  if (!sticky) {
    toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
  }
}

function activeJobStartedMs(jobObj = null) {
  const target = jobObj || project?.job;
  if (!target) return Date.now();
  const metaStart = window.activeJobMeta?.recipeId && window.activeJobMeta.recipeId === target.recipe_id
    ? window.activeJobMeta.startedAt
    : (window.activeJobMetaByRecipe?.get?.(target.recipe_id)?.startedAt);
  if (Number.isFinite(metaStart)) return metaStart;
  const parsed = Date.parse(target.started_at);
  if (Number.isFinite(parsed)) return parsed;
  const key = target.id || "__active__";
  if (!jobStartFallbacks.has(key)) jobStartFallbacks.set(key, Date.now());
  return jobStartFallbacks.get(key);
}

function runningCardIdForJob(jobObj) {
  if (!jobObj) return null;
  return jobObj.recipe_id ||
    ({
      render_a: "render-a-card",
      render_b: "render-b-card",
      edit: "edit-card",
      remove: "edit-card",
      background: "edit-card",
      cutout: "edit-card",
      export: "export-card",
      upscale: "export-card",
    }[jobObj.operation]) ||
    null;
}

function activeRunningCardId() {
  return runningCardIdForJob(window.activeJobsList()[0] || project?.job);
}

function activeRunningCardIds() {
  const ids = new Set();
  for (const jobObj of window.activeJobsList()) {
    const cid = runningCardIdForJob(jobObj);
    if (cid) ids.add(cid);
  }
  return ids;
}
window.activeRunningCardIds = activeRunningCardIds;

window.updateLiveRunningUI = () => {
  document.querySelectorAll(".node.is-running").forEach((el) => el.classList.remove("is-running"));
  document.querySelectorAll(".running-overlay").forEach((el) => { el.hidden = true; });
  if (typeof recipeNodes !== "undefined") {
    for (const parts of recipeNodes.values()) {
      if (typeof parts.updateRunButtonLabel === "function") parts.updateRunButtonLabel();
    }
  }

  const activeJobs = window.activeJobsList();
  const toast = $("status-toast");
  if (!activeJobs.length) {
    if (jobTimerInterval) {
      clearInterval(jobTimerInterval);
      jobTimerInterval = null;
    }
    if (toast) toast.classList.remove("is-running");
    return;
  }

  if (!jobTimerInterval) {
    jobTimerInterval = setInterval(window.updateLiveRunningUI, 1000);
  }

  const labels = [];
  let maxElapsed = 0;
  let anySaveFailed = false;
  for (const jobObj of activeJobs) {
    const elapsed = Math.max(0, Math.floor((Date.now() - activeJobStartedMs(jobObj)) / 1000));
    maxElapsed = Math.max(maxElapsed, elapsed);
    const op = jobObj.operation || "";
    const endpoint = jobObj.endpoint;
    const label = (endpoint && typeof modelDisplayName === "function")
      ? modelDisplayName(op, endpoint)
      : (endpoint || op.replaceAll("_", " ") || "job");
    labels.push(label);
    if (jobObj.state === "save_failed") anySaveFailed = true;

    const cardId = runningCardIdForJob(jobObj);
    const cardEl = cardId ? document.getElementById(cardId) : null;
    if (cardEl) {
      cardEl.classList.add("is-running");
      const parts = typeof recipeNodes !== "undefined" ? recipeNodes.get(cardId) : null;
      if (parts) {
        if (parts.runningOverlay) parts.runningOverlay.hidden = false;
        if (parts.runningOverlayText) {
          parts.runningOverlayText.textContent = jobObj.state === "save_failed"
            ? "Generation finished — retry save"
            : "Rendering " + label + " · " + elapsed + "s";
        }
        if (parts.runButton) {
          const spinner = document.createElement("span");
          spinner.className = "spinner";
          spinner.setAttribute("aria-hidden", "true");
          parts.runButton.replaceChildren(spinner, document.createTextNode("Running… " + elapsed + "s"));
        }
      }
    }
  }

  if (toast) {
    clearTimeout(toastTimer);
    const batchPrefix = window.batchQueueState?.active
      ? "Batch " + window.batchQueueState.total + " · "
      : "";
    const statusText = anySaveFailed
      ? "Generation finished — retry local save"
      : activeJobs.length === 1
        ? batchPrefix + "Running " + labels[0] + " · " + maxElapsed + "s"
        : batchPrefix + "Running " + activeJobs.length + " jobs · " + labels.slice(0, 2).join(", ") + (labels.length > 2 ? "…" : "") + " · " + maxElapsed + "s";
    const dot = document.createElement("span");
    dot.className = "toast-dot";
    dot.setAttribute("aria-hidden", "true");
    const textEl = document.createElement("span");
    textEl.className = "toast-text";
    textEl.textContent = statusText;
    toast.replaceChildren(dot, textEl);
    if (window.batchQueueState?.active && !window.batchQueueState.cancelRequested) {
      const stopBtn = document.createElement("button");
      stopBtn.type = "button";
      stopBtn.id = "toast-stop-batch";
      stopBtn.className = "toast-stop-btn";
      stopBtn.textContent = "Stop queue";
      stopBtn.onclick = () => window.cancelBatchRun?.();
      toast.append(stopBtn);
    }
    toast.classList.add("is-running");
    toast.hidden = false;
  }
  if (typeof window.syncWireHighlights === "function") window.syncWireHighlights();
};

function fail(error) {
  $("error").textContent = error.message || String(error);
  $("error").hidden = false;
}

function guarded(action) {
  return async (...args) => {
    try { await action(...args); } catch (error) { fail(error); }
  };
}

function media(file) {
  return "media?id=" + project.id + "&file=" + encodeURIComponent(file);
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not open this saved image."));
    image.src = url;
  });
}

function latest(operation) {
  return project?.stages.filter((stage) => stage.operation === operation).at(-1);
}

function baseFile() {
  return project.stages.find((stage) => stage.id === project.active_base)?.file || "source.png";
}

function editsForBase() {
  return project.stages.filter((stage) =>
    ["edit", "remove", "cutout", "background"].includes(stage.operation) &&
    (stage.base_stage || null) === project.active_base);
}

function stageLabel(stage) {
  if (stage?.map_type) return "PBR · " + String(stage.map_type).toUpperCase();
  if (stage.operation === "text_image_four") return "Variation " + stage.variation;
  if (stage.operation === "text_image") return "Text to Image";
  const names = {
    render_a: "Render A", render_b: "Render B", sketch_render: "Sketch to Render",
    edit: "Masked edit", remove: "Object removal", background: "Background removal",
    cutout: "Cutout", export: "PNG export", upscale: "Upscale 2×",
    local_upscale: "Local Upscale", local_canny: "Canny Edge",
    gemini_render: "Gemini Render", llm_partner: "Design Partner",
    segment: "Selection", render: "Reference render", compare: "Comparison board",
    video: "Video", video_edit: "Video Extend", local_last_frame: "Last Frame", local_video_join: "Joined Video", mesh: "3D model",
    depth: "Depth Map", material_id: "Material ID", detect: "Object Detection",
    pbr_text: "PBR Material", pbr_extract: "PBR Maps",
  };
  return names[stage.operation] || stage.operation;
}

function isFreeform() {
  if (!project) return true;
  if (project.canvas?.mode === "freeform") return true;
  if (project.canvas?.mode === "studio") return false;
  const hasRecipes = (project.canvas?.recipes || []).length > 0;
  const hasSpineStages = (project.stages || []).some((s) => ["render_a", "render_b", "edit", "remove"].includes(s.operation));
  return hasRecipes && !hasSpineStages;
}

function shouldHideSourceCard() {
  if (!isFreeform()) return false;
  if (project?.canvas?.show_source === true) return false;
  if (project?.canvas?.hide_source === true) return true;
  const recipes = project?.canvas?.recipes || [];
  if (!recipes.length) return false;
  const referencesSource = recipes.some((item) => {
    if (item.input === "source" || item.reference_source === "source") return true;
    if (item.input === "selected" && !project?.active_base) return true;
    if (Array.isArray(item.inputs) && item.inputs.some((ref) => ref === "source" || (ref === "selected" && !project?.active_base))) return true;
    return false;
  });
  return !referencesSource;
}

function applyCanvasMode() {
  const freeform = isFreeform();
  for (const key of ["a", "b", "selected", "edit", "export"]) {
    const el = $(nodeIds[key]);
    if (el) el.hidden = freeform;
  }
  const sourceEl = $(nodeIds.source);
  if (sourceEl) sourceEl.hidden = shouldHideSourceCard();
  const toggle = $("freeform-toggle");
  if (toggle) {
    toggle.setAttribute("aria-pressed", String(!freeform));
    toggle.textContent = freeform ? "Show Classic Spine" : "Hide Classic Spine";
  }
}

async function openInComfy(payload) {
  if (!project) return;
  $("error").hidden = true;
  await saveMask();
  await saveCanvas();
  const result = await api("export-comfy-graph", { id: project.id, ...payload });
  const title = result.title || "Scratchpad Workflow";
  const graph = result.graph || result.api_graph;
  if (!graph) throw new Error("No ComfyUI graph was returned.");
  if (window.parent !== window) {
    window.parent.postMessage({ type: "scratchpad-open-graph", title, graph }, location.origin);
    showStatus("Opened \"" + title + "\" in ComfyUI (" + (result.node_count || "?") + " nodes).");
  } else {
    const safeName = title.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "scratchpad-workflow";
    const blob = new Blob([JSON.stringify(graph, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = safeName + ".comfyui.json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showStatus("Downloaded " + link.download + " (" + (result.node_count || "?") + " nodes).");
  }
}

function preview(id, file, emptyId) {
  $(id).hidden = !file;
  if (file) $(id).src = media(file);
  if (emptyId) $(emptyId).hidden = !!file;
}

function controls() {
  const activeJobs = window.activeJobsList();
  const hasAnyJob = activeJobs.length > 0;
  const spineBusy = activeJobs.some((j) => !j.recipe_id) || opening;
  document.querySelectorAll("[data-operation]").forEach((button) => {
    const selector = coreModelFor(button.dataset.operation);
    button.disabled = !project || spineBusy || (!!selector && !selectedModelAvailable(selector));
  });
  for (const id of Object.keys(coreModelOperations)) $(id).disabled = spineBusy || !project;
  for (const id of ["pick-a", "pick-b", "use-source", "source-fanout", "mask-open", "selected-video", "selected-mesh", "selected-send", "projects", "sample", "starter-sketch-select", "tidy-canvas", "freeform-toggle", "toolbar-fanout"]) {
    if ($(id)) $(id).disabled = opening || (!project && !["projects", "sample", "starter-sketch-select"].includes(id));
  }
  document.querySelectorAll(".open-comfy-btn").forEach((button) => {
    button.disabled = !project || opening;
  });
  $("scratch-open").disabled = opening;
  if ($("sketch-open")) $("sketch-open").disabled = opening;
  if ($("projects-open")) $("projects-open").disabled = opening;
  if ($("header-save-project")) $("header-save-project").disabled = opening || !project;
  if ($("header-project-title")) $("header-project-title").disabled = opening || !project;
  if ($("clear-board-btn")) $("clear-board-btn").disabled = opening || !project || hasAnyJob;
  $("trash-project").disabled = opening || !project || hasAnyJob || !!project.live_board;
  if ($("project-rename")) $("project-rename").disabled = opening || !project;
  if ($("save-as-template")) $("save-as-template").disabled = !project || !(project.canvas?.recipes?.length);
  $("history-open").disabled = !project;
  $("bundle-import").disabled = opening;
  $("bundle-export").disabled = opening || !project;
  $("pick-a").disabled ||= !latest("render_a");
  $("pick-b").disabled ||= !latest("render_b");
  for (const id of ["clear", "invert", "undo", "mask-upload", "masks", "brush", "paint", "erase"]) {
    $(id).disabled = !project || spineBusy;
  }
  const hasExport = !!$("export-stage").value;
  $("export").disabled ||= !hasExport;
  $("upscale").disabled ||= !hasExport || $("export-stage").value === "source";
  if (!project) {
    showStatus("");
  }
  recipeControls();
  if (typeof updateHistoryButtons === "function") updateHistoryButtons();
  if (typeof window.updateLiveRunningUI === "function") window.updateLiveRunningUI();
  if (typeof updateRunAllButton === "function") updateRunAllButton();
  $("retry-save").hidden = $("viewport").hidden || !activeJobs.some((j) => j.state === "save_failed");
}

function render() {
  if (!project) { updateHeaderProjectBar(); controls(); arrange(); return; }
  applyCanvasMode();
  $("project-name").textContent = project.name;
  $("dimensions").textContent = project.width + " × " + project.height;
  $("source-preview").width = project.width;
  $("source-preview").height = project.height;
  preview("source-preview", "source.png", "source-empty");
  $(nodeIds.source)?.classList.toggle("has-media", !$("source-preview").hidden);
  for (const slot of ["a", "b"]) {
    const stage = latest("render_" + slot);
    preview("preview-" + slot, stage?.file, "empty-" + slot);
    const picked = !!stage && project.active_base === stage.id;
    $(nodeIds[slot]).classList.toggle("picked", picked);
    $(nodeIds[slot]).classList.toggle("has-media", !!stage?.file);
    $("badge-" + slot).textContent = picked ? "PICKED" : "";
  }
  preview("selected-preview", baseFile());
  $(nodeIds.selected)?.classList.toggle("has-media", !$("selected-preview").hidden);
  const selected = project.stages.find((stage) => stage.id === project.active_base);
  $("selected-label").textContent = selected ? stageLabel(selected) : "Original source";
  $("mask-info").textContent = project.mask === "mask.png" ? "No selection saved." : "Saved selection · " + project.mask;
  const edits = editsForBase();
  const edited = edits.find((stage) => stage.id === currentEditId) || edits.at(-1);
  $("edit-comparison").hidden = !edited;
  $("empty-edit").hidden = !!edited;
  $("slider-label").hidden = !edited;
  $(nodeIds.edit)?.classList.toggle("has-media", !!edited);
  if (edited) {
    $("edit-before").src = media(baseFile());
    $("edit-after").src = media(edited.file);
    comparison();
  }
  const previous = $("export-stage").value;
  $("export-stage").replaceChildren();
  $("export-stage").add(new Option(selected ? stageLabel(selected) : "Original source", selected?.id || "source"));
  for (const stage of edits) $("export-stage").add(new Option(stageLabel(stage) + " · " + stage.id.slice(0, 6), stage.id));
  const preferred = project.canvas.export_stage || previous;
  $("export-stage").value = [...$("export-stage").options].some((option) => option.value === preferred)
    ? preferred : edited?.id || selected?.id || "source";
  const output = project.stages.filter((stage) =>
    ["export", "upscale"].includes(stage.operation) && (stage.base_stage || null) === project.active_base).at(-1);
  preview("export-preview", output?.file);
  $(nodeIds.export)?.classList.toggle("has-media", !!output?.file);
  $("download").hidden = !output;
  if (output) {
    $("download").href = media(output.file);
    $("export-info").textContent = stageLabel(output) + " · " + output.width + " × " + output.height;
  } else $("export-info").textContent = "Export a render or edit.";
  $("masks").replaceChildren();
  const maskNames = new Set([project.mask]);
  for (const stage of project.stages) {
    if (stage.operation === "segment" && (stage.base_stage || null) === project.active_base) maskNames.add(stage.file);
  }
  for (const file of maskNames) $("masks").add(new Option(file, file));
  $("masks").value = project.mask;
  renderHistory();
  renderRecipeCards();
  if ($("canvas-hint")) {
    $("canvas-hint").hidden = !(project && isFreeform() && (project.canvas?.recipes?.length || 0) <= 1);
  }
  if (inspectedRecipeId && typeof renderInspector === "function") renderInspector();
  updateHeaderProjectBar();
  controls();
  arrange();
}

function renderHistory() {
  $("stages").replaceChildren();
  for (const stage of project.stages) {
    const tile = document.createElement("div");
    tile.className = "stage";
    const selectBtn = document.createElement("button");
    selectBtn.className = "stage-select";
    if (stage.media_type !== "text") {
      const image = document.createElement("img");
      image.src = media(["video", "mesh"].includes(stage.media_type) ? stage.preview_file || "source.png" : stage.file);
      image.alt = stageLabel(stage);
      selectBtn.append(image);
    }
    const label = document.createElement("span");
    label.textContent = stageLabel(stage) + " · " + (stage.media_type === "text" ? "TEXT" : ["video", "mesh"].includes(stage.media_type) ? stage.media_type.toUpperCase() : stage.width + " × " + stage.height);
    selectBtn.append(label);
    selectBtn.onclick = guarded(async () => {
      if (stage.media_type === "mesh") {
        $("history-dialog").close();
        await openMesh(stage);
        return;
      }
      if (project.job) throw new Error("Wait for the active run to finish.");
      if (["render_a", "render_b"].includes(stage.operation)) {
        await pick(stage.id);
      } else if (["edit", "remove", "cutout", "background"].includes(stage.operation)) {
        await pick(stage.base_stage || null);
        currentEditId = stage.id;
        project.canvas.export_stage = stage.id;
        render();
        await saveCanvas();
      } else if (stage.operation === "segment" && (stage.base_stage || null) === project.active_base) {
        await openMask();
        await readMask(stage.file);
        dirty = true;
      } else {
        window.open(media(stage.file), "_blank", "noopener");
      }
      $("history-dialog").close();
    });
    const comfyBtn = document.createElement("button");
    comfyBtn.type = "button";
    comfyBtn.className = "stage-comfy";
    comfyBtn.textContent = "Open in ComfyUI";
    comfyBtn.onclick = guarded(async () => {
      await openInComfy({
        stage_id: stage.id,
        operation: stage.operation,
        endpoint: stage.endpoint,
        prompt: stage.prompt,
        recipe_id: stage.recipe_id,
        provider: stage.provider,
        system_role: stage.system_role,
      });
      if (window.parent !== window) $("history-dialog").close();
    });
    tile.append(selectBtn, comfyBtn);
    $("stages").append(tile);
  }
}

function comparison() {
  $("edit-after").style.clipPath = "inset(0 " + (100 - Number($("slider").value)) + "% 0 0)";
}

function formatRelativeTime(iso) {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return diffMin + "m ago";
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return diffHr + "h ago";
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return diffDay + "d ago";
  const diffMo = Math.floor(diffDay / 30);
  if (diffMo < 12) return diffMo + "mo ago";
  return Math.floor(diffMo / 12) + "y ago";
}

function projectThumbUrl(item) {
  return "media?id=" + encodeURIComponent(item.id) + "&file=" + encodeURIComponent(item.preview_file || "source.png");
}

function setProjectsButtonLabel(savedCount) {
  const btn = $("projects-open");
  if (!btn) return;
  const label = savedCount > 0 ? "Boards (" + savedCount + ")" : "Boards";
  btn.replaceChildren();
  if (typeof uiIcon === "function") btn.append(uiIcon("layers", 14));
  btn.append(document.createTextNode(label));
}

function updateHeaderProjectBar() {
  const bar = $("header-project-bar");
  if (!bar) return;
  const active = !!(project && $("scratchpad").hidden);
  bar.hidden = !active;
  if (!active) {
    if ($("header-project-input")) $("header-project-input").hidden = true;
    if ($("header-project-title")) $("header-project-title").hidden = false;
    if ($("clear-board-btn")) $("clear-board-btn").hidden = true;
    return;
  }
  const isLive = !!project.live_board;
  const isDraft = !!project.draft;
  if ($("header-draft-badge")) {
    const showDraftBadge = isDraft && !isLive;
    $("header-draft-badge").hidden = !showDraftBadge;
    $("header-draft-badge").textContent = "Draft";
  }
  if ($("header-save-project")) $("header-save-project").hidden = !(isDraft || isLive);
  if ($("clear-board-btn")) $("clear-board-btn").hidden = !isLive;
  const titleBtn = $("header-project-title");
  const input = $("header-project-input");
  if (titleBtn) titleBtn.textContent = project.name;
  const editing = !!(input && !input.hidden && document.activeElement === input);
  if (!editing) {
    if (input) input.hidden = true;
    if (titleBtn) titleBtn.hidden = false;
  }
}

function showScratchpad(show, { clearProject = false } = {}) {
  $("scratchpad").hidden = !show;
  $("viewport").hidden = show;
  $("recipes-open").hidden = show;
  $("scratch-open").setAttribute("aria-pressed", String(!show));
  if ($("sketch-open")) $("sketch-open").setAttribute("aria-pressed", String(show));
  if (show && clearProject) {
    project = null;
    source = null;
    inspectedRecipeId = null;
    selectCard(null);
    if ($("inspector")) $("inspector").hidden = true;
    $("projects").value = "";
    $("error").hidden = true;
    showStatus("");
  }
  updateHeaderProjectBar();
  controls();
}

async function openLiveBoard({ ensureCard = true } = {}) {
  const board = await api("live-board");
  if (ensureCard && !(board.canvas?.recipes?.length) && !(board.stages?.length)) {
    const def = recipeDefinitions.find((r) => r.id === "text-image");
    if (def) {
      board.canvas ||= { version: 1, mode: "freeform", hide_source: true, options: {}, view: { x: 40, y: 40, zoom: 0.8 }, recipes: [] };
      board.canvas.mode = "freeform";
      board.canvas.hide_source = true;
      board.canvas.recipes = [{
        id: "recipe-" + crypto.randomUUID(),
        type: def.id,
        input: "",
        prompt: "",
        endpoint: def.endpoint,
        position: { x: 420, y: 120 },
      }];
      await api("canvas", { id: board.id, canvas: board.canvas });
    }
  }
  await openProject(board);
  if (board.canvas?.recipes?.length === 1 && !(board.stages?.length) && board.canvas.recipes[0].type === "text-image") {
    const first = board.canvas.recipes[0];
    selectCard(first.id);
    requestAnimationFrame(() => {
      const area = document.querySelector("#" + first.id + " textarea");
      if (area) area.focus();
    });
  }
  return board;
}
window.openLiveBoard = openLiveBoard;

function syncUiFromCanvas() {
  if (!project) return;
  project.canvas.options ||= {};
  view = { ...(project.canvas.view || { x: 32, y: 32, zoom: 0.75 }) };
  if (!Number.isFinite(view.zoom) || view.zoom < 0.35 || view.zoom > 1.25) {
    view.zoom = 0.75;
  }
  for (const slot of ["a", "b"]) {
    const settings = project.canvas.options[slot] || defaults[slot];
    $("prompt-" + slot).value = settings.prompt;
    fillModelSelect($("model-" + slot), "render_" + slot, settings.model);
  }
  $("prompt").value = project.canvas.edit_prompt || $("prompt").defaultValue;
  fillModelSelect($("model"), "edit", project.canvas.edit_model);
  for (const operation of extraModelOperations) {
    fillModelSelect($("model-" + operation), operation, project.canvas.models?.[operation]);
  }
}

function fitCanvas({ readableClamp = true } = {}) {
  const cards = [...document.querySelectorAll(".node")].filter((card) => !card.hidden);
  if (!cards.length || !viewport.clientWidth || !viewport.clientHeight) return;
  const minX = Math.min(...cards.map((card) => card.offsetLeft));
  const minY = Math.min(...cards.map((card) => card.offsetTop));
  const maxX = Math.max(...cards.map((card) => card.offsetLeft + card.offsetWidth));
  const maxY = Math.max(...cards.map((card) => card.offsetTop + card.offsetHeight));
  const spanW = Math.max(1, maxX - minX);
  const spanH = Math.max(1, maxY - minY);

  const padTop = 64;
  const padBottom = 108;
  const padSide = 36;
  const safeW = Math.max(160, viewport.clientWidth - padSide * 2);
  const safeH = Math.max(160, viewport.clientHeight - padTop - padBottom);
  const rawZoom = Math.min(safeW / spanW, safeH / spanH, 1);

  if (readableClamp && rawZoom < 0.42) {
    const zoom = 0.62;
    view = {
      x: padSide - minX * zoom,
      y: padTop - minY * zoom,
      zoom,
    };
  } else {
    const zoom = Math.max(0.35, Math.min(1, rawZoom));
    view = {
      x: padSide + Math.max(0, (safeW - spanW * zoom) / 2) - minX * zoom,
      y: padTop + Math.max(0, (safeH - spanH * zoom) / 2) - minY * zoom,
      zoom,
    };
  }
  arrange();
}

async function openProject(value) {
  opening = true;
  try {
    project = value;
    currentEditId = null;
    inspectedRecipeId = null;
    selectCard(null);
    if ($("inspector")) $("inspector").hidden = true;
    source = null; dirty = false; undo = [];
    if (typeof resetCanvasHistory === "function") resetCanvasHistory();
    syncUiFromCanvas();
    $("projects").value = project.id;
    showScratchpad(false);
    updateHeaderProjectBar();
    $("error").hidden = !project.error;
    if (project.error) fail(project.error);
    render();
    const fitAll = (project.canvas?.recipes?.length || 0) <= 6;
    requestAnimationFrame(() => fitCanvas({ readableClamp: !fitAll }));
  } finally { opening = false; controls(); }
  if (window.activeJobsList().length) monitor();
}

function syncProjectsSelectAndBadge(items) {
  allProjectsCache = items;
  const counts = new Map();
  for (const item of items) counts.set(item.name, (counts.get(item.name) || 0) + 1);
  $("projects").replaceChildren(new Option("Choose a project", ""));
  for (const item of items) {
    const label = counts.get(item.name) > 1 ? item.name + " · #" + item.id.slice(0, 4) : item.name;
    $("projects").add(new Option(label, item.id));
  }
  if (project && $("scratchpad").hidden) $("projects").value = project.id;
  const savedCount = items.filter((item) => !item.draft).length;
  setProjectsButtonLabel(savedCount);
  updateHeaderProjectBar();
}

async function listProjects() {
  const items = await api("projects");
  syncProjectsSelectAndBadge(items);
  return items;
}

async function saveCanvas() {
  clearTimeout(saveTimer);
  if (!project) return;
  for (const slot of ["a", "b"]) project.canvas.options[slot] = {
    prompt: $("prompt-" + slot).value, model: $("model-" + slot).value,
  };
  project.canvas.view = { ...view };
  project.canvas.edit_prompt = $("prompt").value;
  project.canvas.edit_model = $("model").value;
  project.canvas.models = Object.fromEntries(extraModelOperations.map(operation => [operation, $("model-" + operation).value]));
  await api("canvas", { id: project.id, canvas: project.canvas });
}

function saveSoon() {
  clearTimeout(saveTimer);
  if (project) saveTimer = setTimeout(() => saveCanvas().catch(fail), 400);
}

async function pick(stageId) {
  await saveMask();
  await saveCanvas();
  project = await api("select", { id: project.id, stage: stageId });
  delete project.canvas.export_stage;
  currentEditId = null;
  source = null; dirty = false;
  render();
  await saveCanvas();
}

async function run(operation) {
  if (!project || window.activeJobsList().some((j) => !j.recipe_id)) return;
  $("error").hidden = true;
  await saveMask();
  await saveCanvas();
  const slot = operation === "render_a" ? "a" : operation === "render_b" ? "b" : null;
  const endpoint = coreModelFor(operation)?.value;
  await submitRun({
    id: project.id, operation, endpoint,
    prompt: operation === "segment" ? $("region").value : $(slot ? "prompt-" + slot : "prompt").value,
    seed: slot === "b" ? 422 : 421, stage: $("export-stage").value,
  });
}

function monitor() {
  if (monitorPromise) return monitorPromise;
  monitorPromise = (async () => {
    polling = true;
    try {
      while (window.activeJobsList().length > 0) {
        await new Promise((resolve) => setTimeout(resolve, 1800));
        const id = project?.id;
        if (!id) break;
        const prevStageCount = project.stages?.length || 0;
        const prevJobIds = new Set(window.activeJobsList().map((j) => j.id));
        const prevError = project.error || "";
        const updated = await api("project?id=" + id);
        if (!project || project.id !== id) break;
        updated.canvas = project.canvas;
        project = updated;

        const nextJobs = window.activeJobsList();
        const nextJobIds = new Set(nextJobs.map((j) => j.id));
        const completedAny = [...prevJobIds].some((jid) => !nextJobIds.has(jid));
        const stageChanged = (project.stages?.length || 0) !== prevStageCount;
        const errorChanged = (project.error || "") !== prevError;

        if (nextJobs.some((j) => j.state === "save_failed") && project.error) {
          fail(project.error);
        }
        if (completedAny || stageChanged || errorChanged) {
          if (completedAny && !project.error) {
            showStatus(nextJobs.length ? "Stage finished · remaining jobs running…" : "Done.");
            listProjects().catch(() => {});
          } else if (project.error && errorChanged) {
            fail(project.error);
          }
          const last = project.stages.at(-1);
          if (last?.operation === "segment" && $("mask-dialog").open) await readMask(project.mask);
          render();
        } else {
          controls();
        }
      }
    } catch (error) {
      fail(error);
    } finally {
      polling = false;
      monitorPromise = null;
    }
  })();
  return monitorPromise;
}

function arrange() {
  const layout = project?.canvas.positions || {};
  const freeform = isFreeform();
  for (const [key, id] of Object.entries(nodeIds)) {
    const el = $(id);
    if (el.hidden) continue;
    const pos = layout[key] || positions[key];
    el.style.left = pos.x + "px"; el.style.top = pos.y + "px";
  }
  for (const item of project?.canvas.recipes || []) {
    const card = document.getElementById(item.id);
    if (card) { card.style.left = item.position.x + "px"; card.style.top = item.position.y + "px"; }
  }
  const allCards = [...document.querySelectorAll(".node")].filter(card => !card.hidden);
  $("board").style.width = Math.max(2000, ...allCards.map(card => card.offsetLeft + card.offsetWidth + 96)) + "px";
  $("board").style.height = Math.max(1200, ...allCards.map(card => card.offsetTop + card.offsetHeight + 96)) + "px";
  $("board").style.transform = "translate(" + view.x + "px," + view.y + "px) scale(" + view.zoom + ")";
  $("zoom").textContent = Math.round(view.zoom * 100) + "%";
  $("connections").replaceChildren();
  if (!freeform) {
    const routes = [["source", "a"], ["source", "b"], ["a", "selected"], ["b", "selected"], ["selected", "edit"], ["edit", "export"]];
    for (const [from, to] of routes) {
      const left = $(nodeIds[from]), right = $(nodeIds[to]);
      if (left.hidden || right.hidden) continue;
      const x1 = left.offsetLeft + left.offsetWidth, y1 = left.offsetTop + 18;
      const x2 = right.offsetLeft, y2 = right.offsetTop + 18;
      const middle = (x1 + x2) / 2;
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M " + x1 + " " + y1 + " C " + middle + " " + y1 + ", " + middle + " " + y2 + ", " + x2 + " " + y2);
      path.dataset.fromNode = from;
      path.dataset.toNode = to;
      if (project && ((from === "a" && latest("render_a")?.id === project.active_base) ||
          (from === "b" && latest("render_b")?.id === project.active_base) || from === "selected" || from === "edit")) path.classList.add("active");
      $("connections").append(path);
    }
  }
  recipeConnections();
  if (typeof syncSelectedWireClass === "function") syncSelectedWireClass();
  if (typeof window.syncWireHighlights === "function") window.syncWireHighlights();
}

function zoomAt(zoom, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
  if (typeof window.closeQuickSpawnMenu === "function") window.closeQuickSpawnMenu();
  if (typeof window.closeCardContextMenu === "function") window.closeCardContextMenu();
  const next = Math.max(0.25, Math.min(1.6, zoom));
  view.x = x - (x - view.x) * next / view.zoom;
  view.y = y - (y - view.y) * next / view.zoom;
  view.zoom = next; arrange(); saveSoon();
}

viewport.addEventListener("wheel", (event) => {
  if (event.target.closest("textarea,select,.inspector")) return;
  event.preventDefault();
  const rect = viewport.getBoundingClientRect();
  const zoomFactor = event.ctrlKey ? 0.008 : 0.001;
  zoomAt(view.zoom * Math.exp(-event.deltaY * zoomFactor), event.clientX - rect.left, event.clientY - rect.top);
}, { passive: false });
viewport.onpointerdown = (event) => {
  if (spaceDown && event.button === 0) {
    event.preventDefault();
    panDrag = { x: event.clientX, y: event.clientY, view: { ...view } };
    viewport.classList.add("panning");
    viewport.setPointerCapture(event.pointerId);
    return;
  }
  const portOut = event.target.closest(".port.out");
  if (portOut && typeof startWireDrag === "function") {
    startWireDrag(event, portOut);
    return;
  }
  const resizeGrip = event.target.closest(".frame-resize-handle");
  if (resizeGrip && project) {
    event.stopPropagation();
    const frameEl = resizeGrip.closest(".node");
    const frameRecipe = project.canvas?.recipes?.find((r) => r.id === frameEl?.dataset?.node);
    if (frameRecipe) {
      resizeFrameDrag = {
        recipe: frameRecipe,
        startX: event.clientX,
        startY: event.clientY,
        w: frameRecipe.frame_size?.w || frameEl.offsetWidth || 420,
        h: frameRecipe.frame_size?.h || frameEl.offsetHeight || 280,
        snapshot: typeof snapshotCanvas === "function" ? snapshotCanvas() : null,
      };
      viewport.setPointerCapture(event.pointerId);
    }
    return;
  }
  if (event.target.closest(".inspector,.canvas-pill,.status-toast,.quick-spawn-menu,.card-context-menu,.inline-mesh-stage,.crop-box,.wipe-divider")) return;
  if (typeof window.closeQuickSpawnMenu === "function") window.closeQuickSpawnMenu();
  if (typeof window.closeCardContextMenu === "function") window.closeCardContextMenu();
  const hitNode = event.target.closest(".node");
  if (hitNode) {
    const key = hitNode.dataset.node;
    if (event.shiftKey) selectCard(key, { toggle: true });
    else if (!selectedCardIds.has(key)) selectCard(key);
  }
  const title = event.target.closest(".node-title");
  if (event.target.closest("button,input,textarea,select")) return;
  if (title) {
    const node = title.closest(".node");
    const key = node.dataset.node;
    if (!selectedCardIds.has(key)) selectCard(key);
    if (typeof clearSelectedWire === "function") clearSelectedWire();
    const dragKeys = new Set(selectedCardIds);
    dragKeys.add(key);
    // Include cards whose centers sit inside any dragged section frame
    const recipes = project?.canvas?.recipes || [];
    for (const r of [...recipes]) {
      if (dragKeys.has(r.id) && r.type === "section-frame") {
        const fx = r.position.x;
        const fy = r.position.y;
        const fw = r.frame_size?.w || 420;
        const fh = r.frame_size?.h || 280;
        for (const child of recipes) {
          if (child.id === r.id || dragKeys.has(child.id)) continue;
          const cel = document.getElementById(child.id);
          const cx = child.position.x + (cel?.offsetWidth || 300) / 2;
          const cy = child.position.y + (cel?.offsetHeight || 200) / 2;
          if (cx >= fx && cx <= fx + fw && cy >= fy && cy <= fy + fh) {
            dragKeys.add(child.id);
          }
        }
      }
    }
    const items = [];
    for (const dk of dragKeys) {
      const pos = project?.canvas.recipes?.find((item) => item.id === dk)?.position || project?.canvas.positions?.[dk] || positions[dk];
      if (pos) items.push({ key: dk, position: { ...pos } });
    }
    cardDrag = {
      key,
      items,
      x: event.clientX,
      y: event.clientY,
      snapshot: typeof snapshotCanvas === "function" ? snapshotCanvas() : null,
      moved: false,
    };
  } else if (!hitNode) {
    if (typeof clearSelectedWire === "function") clearSelectedWire();
    if (event.shiftKey || (canvasTool === "select" && !spaceDown)) {
      const vpRect = viewport.getBoundingClientRect();
      marqueeDrag = {
        startX: event.clientX - vpRect.left,
        startY: event.clientY - vpRect.top,
        additive: event.shiftKey,
        baseSelection: new Set(event.shiftKey ? selectedCardIds : []),
      };
      const box = $("marquee-box");
      if (box) {
        box.hidden = false;
        box.style.left = marqueeDrag.startX + "px";
        box.style.top = marqueeDrag.startY + "px";
        box.style.width = "0px";
        box.style.height = "0px";
      }
    } else {
      selectCard(null);
      panDrag = { x: event.clientX, y: event.clientY, view: { ...view } };
      viewport.classList.add("panning");
    }
  } else return;
  viewport.setPointerCapture(event.pointerId);
};
viewport.addEventListener("dblclick", (event) => {
  if (!project) return;
  if (event.target.closest(".node,.inspector,.canvas-pill,.status-toast,.quick-spawn-menu,.card-context-menu,#connections path")) return;
  if (typeof clientToBoard === "function") {
    const boardPos = clientToBoard(event.clientX, event.clientY);
    if (typeof window.openQuickSpawnMenu === "function") {
      window.openQuickSpawnMenu(null, boardPos, event.clientX, event.clientY);
    } else {
      openRecipeLibrary(null, boardPos);
    }
  }
});
async function spawnImageFilesOnBoard(files, clientX, clientY, targetImageCardId = null) {
  if (!project) return;
  const imageFiles = [...files].filter((f) => f && f.type && f.type.startsWith("image/"));
  if (!imageFiles.length) {
    fail(new Error("Drop or paste image files (PNG, JPEG, WebP)."));
    return;
  }
  if (imageFiles.length > 12) {
    fail(new Error("Add up to 12 images at a time."));
    return;
  }
  for (const file of imageFiles) {
    if (file.size > 24 * 1024 * 1024) {
      fail(new Error("\"" + file.name + "\" exceeds 24 MB."));
      return;
    }
  }
  const imgDef = recipeDefinitions.find((d) => d.id === "image-node");
  if (!imgDef) throw new Error("Image node definition is not loaded yet.");
  const vpRect = viewport.getBoundingClientRect();
  const basePos = typeof clientToBoard === "function"
    ? clientToBoard(clientX ?? (vpRect.left + vpRect.width / 2), clientY ?? (vpRect.top + vpRect.height / 2))
    : { x: 140, y: 120 };

  if (targetImageCardId && imageFiles.length === 1) {
    const file = imageFiles[0];
    const pid = project.id;
    const res = await api("add-image", { id: pid, image: await fileData(file), name: file.name || "Image", recipe_id: targetImageCardId });
    if (!project || project.id !== pid) return;
    window.mergeServerProjectPreservingCanvas(res.project);
    const targetItem = project.canvas?.recipes?.find((r) => r.id === targetImageCardId);
    if (targetItem) targetItem.title = (file.name || "Image").replace(/\.[^.]+$/, "").slice(0, 40) || "Image";
    render();
    await saveCanvas();
    showStatus("Updated image card with \"" + (file.name || "image") + "\".");
    return;
  }

  if (typeof recordCanvasUndo === "function") recordCanvasUndo();
  const createdIds = [];
  for (let i = 0; i < imageFiles.length; i++) {
    const file = imageFiles[i];
    const pos = {
      x: Math.max(24, Math.round(basePos.x + i * 36 - 140)),
      y: Math.max(24, Math.round(basePos.y + i * 28 - 90)),
    };
    const item = {
      id: "recipe-" + crypto.randomUUID(),
      type: imgDef.id,
      title: (file.name || "Image").replace(/\.[^.]+$/, "").slice(0, 40) || "Image",
      input: "",
      prompt: "",
      position: pos,
    };
    project.canvas.recipes ||= [];
    project.canvas.recipes.push(item);
    const pid = project.id;
    const res = await api("add-image", { id: pid, image: await fileData(file), name: file.name || "Image", recipe_id: item.id });
    if (!project || project.id !== pid) return;
    window.mergeServerProjectPreservingCanvas(res.project);
    createdIds.push(item.id);
  }
  render();
  selectCards(createdIds);
  await saveCanvas();
  showStatus("Added " + imageFiles.length + (imageFiles.length === 1 ? " image card." : " image cards."));
}
window.spawnImageFilesOnBoard = spawnImageFilesOnBoard;

viewport.addEventListener("dragover", (event) => {
  if (!project || $("viewport").hidden) return;
  if (!Array.from(event.dataTransfer?.types || []).includes("Files")) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  if ($("canvas-drop-overlay")) $("canvas-drop-overlay").hidden = false;
});
viewport.addEventListener("dragleave", (event) => {
  const overlay = $("canvas-drop-overlay");
  if (overlay && !viewport.contains(event.relatedTarget)) overlay.hidden = true;
});
viewport.addEventListener("drop", (event) => {
  const overlay = $("canvas-drop-overlay");
  if (overlay) overlay.hidden = true;
  if (!project || $("viewport").hidden) return;
  if (!Array.from(event.dataTransfer?.types || []).includes("Files")) return;
  event.preventDefault();
  const files = [...(event.dataTransfer?.files || [])];
  const dropCard = document.elementFromPoint(event.clientX, event.clientY)?.closest?.(".node[data-operation='image_node']");
  guarded(() => spawnImageFilesOnBoard(files, event.clientX, event.clientY, dropCard?.dataset?.node || null))();
});
window.addEventListener("paste", (event) => {
  if (!project || $("viewport").hidden || document.querySelector("dialog[open]")) return;
  if (isEditableTarget(document.activeElement)) return;
  const items = event.clipboardData?.items;
  if (!items) return;
  const files = [];
  for (const item of items) {
    if (item.type && item.type.startsWith("image/")) {
      const f = item.getAsFile();
      if (f) files.push(f);
    }
  }
  if (!files.length) return;
  event.preventDefault();
  guarded(() => spawnImageFilesOnBoard(files))();
});
function isEditableTarget(el) {
  return !!el && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable);
}
window.addEventListener("keydown", (event) => {
  if (!$("scratchpad").hidden || document.querySelector("dialog[open]") || isEditableTarget(document.activeElement)) return;
  if (event.code === "Space" || event.key === " ") {
    event.preventDefault();
    if (!spaceDown) {
      spaceDown = true;
      viewport.classList.add("space-pan");
    }
    return;
  }
  if ((event.key === "Delete" || event.key === "Backspace") && selectedCardIds.size > 0 && !(typeof selectedWire !== "undefined" && selectedWire)) {
    const recipeIds = [...selectedCardIds].filter((id) => project?.canvas?.recipes?.some((r) => r.id === id));
    if (recipeIds.length && typeof removeRecipes === "function") {
      event.preventDefault();
      guarded(() => removeRecipes(recipeIds))();
    } else if (recipeIds.length && typeof removeRecipe === "function") {
      event.preventDefault();
      guarded(() => removeRecipe(recipeIds[0]))();
    }
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "d" && selectedCardIds.size > 0) {
    const items = (project?.canvas?.recipes || []).filter((r) => selectedCardIds.has(r.id));
    if (items.length && typeof duplicateRecipes === "function") {
      event.preventDefault();
      guarded(() => duplicateRecipes(items))();
    } else if (items.length && typeof duplicateRecipe === "function") {
      event.preventDefault();
      guarded(() => duplicateRecipe(items[0]))();
    }
    return;
  }
  if (!event.ctrlKey && !event.metaKey && !event.altKey && $("viewport") && !$("viewport").hidden) {
    const k = event.key.toLowerCase();
    if (k === "v") { event.preventDefault(); setCanvasTool("select"); return; }
    if (k === "h") { event.preventDefault(); setCanvasTool("pan"); return; }
  }
});
window.addEventListener("keyup", (event) => {
  if (event.code === "Space" || event.key === " ") {
    spaceDown = false;
    viewport.classList.remove("space-pan");
  }
});
window.addEventListener("blur", () => {
  spaceDown = false;
  viewport.classList.remove("space-pan");
});
viewport.onpointermove = (event) => {
  if (typeof wireDrag !== "undefined" && wireDrag && typeof updateWireDrag === "function") {
    updateWireDrag(event);
    return;
  }
  if (resizeFrameDrag && project) {
    const nw = Math.max(260, Math.round(resizeFrameDrag.w + (event.clientX - resizeFrameDrag.startX) / view.zoom));
    const nh = Math.max(180, Math.round(resizeFrameDrag.h + (event.clientY - resizeFrameDrag.startY) / view.zoom));
    resizeFrameDrag.recipe.frame_size = { w: nw, h: nh };
    const el = document.getElementById(resizeFrameDrag.recipe.id);
    if (el) { el.style.width = nw + "px"; el.style.height = nh + "px"; }
    return;
  }
  if (marqueeDrag && project) {
    const vpRect = viewport.getBoundingClientRect();
    const curX = event.clientX - vpRect.left;
    const curY = event.clientY - vpRect.top;
    const left = Math.min(marqueeDrag.startX, curX);
    const top = Math.min(marqueeDrag.startY, curY);
    const width = Math.abs(curX - marqueeDrag.startX);
    const height = Math.abs(curY - marqueeDrag.startY);
    const box = $("marquee-box");
    if (box) {
      box.style.left = left + "px";
      box.style.top = top + "px";
      box.style.width = width + "px";
      box.style.height = height + "px";
    }
    const nextSel = new Set(marqueeDrag.baseSelection);
    for (const node of document.querySelectorAll(".node")) {
      if (node.hidden) continue;
      const r = node.getBoundingClientRect();
      const nl = r.left - vpRect.left;
      const nt = r.top - vpRect.top;
      const nr = nl + r.width;
      const nb = nt + r.height;
      const isFrame = node.classList.contains("is-section-frame");
      const hit = isFrame
        ? (nl >= left && nt >= top && nr <= left + width && nb <= top + height)
        : (nr >= left && nl <= left + width && nb >= top && nt <= top + height);
      if (hit && node.dataset.node) nextSel.add(node.dataset.node);
    }
    selectCards(nextSel);
    return;
  }
  if (panDrag) {
    view.x = panDrag.view.x + event.clientX - panDrag.x;
    view.y = panDrag.view.y + event.clientY - panDrag.y;
    arrange();
  }
  if (cardDrag && project) {
    project.canvas.positions ||= {};
    const dx = (event.clientX - cardDrag.x) / view.zoom;
    const dy = (event.clientY - cardDrag.y) / view.zoom;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) cardDrag.moved = true;
    for (const entry of cardDrag.items || []) {
      const position = {
        x: Math.max(0, Math.round(entry.position.x + dx)),
        y: Math.max(0, Math.round(entry.position.y + dy)),
      };
      const recipe = project.canvas.recipes?.find((item) => item.id === entry.key);
      if (recipe) recipe.position = position;
      else project.canvas.positions[entry.key] = position;
    }
    arrange();
  }
};
viewport.onpointerup = viewport.onpointercancel = (event) => {
  if (typeof wireDrag !== "undefined" && wireDrag && typeof finishWireDrag === "function") {
    finishWireDrag(event);
    return;
  }
  if (resizeFrameDrag) {
    if (resizeFrameDrag.snapshot && typeof pushUndoSnapshot === "function") pushUndoSnapshot(resizeFrameDrag.snapshot);
    resizeFrameDrag = null;
    arrange();
    saveSoon();
    return;
  }
  if (marqueeDrag) {
    marqueeDrag = null;
    if ($("marquee-box")) $("marquee-box").hidden = true;
    return;
  }
  if (cardDrag?.moved && cardDrag.snapshot && typeof pushUndoSnapshot === "function") {
    pushUndoSnapshot(cardDrag.snapshot);
  }
  if (panDrag || cardDrag) saveSoon();
  panDrag = null; cardDrag = null; viewport.classList.remove("panning");
};
if ($("tool-pan")) $("tool-pan").onclick = () => setCanvasTool("pan");
if ($("tool-select")) $("tool-select").onclick = () => setCanvasTool("select");
$("fit").onclick = () => { fitCanvas({ readableClamp: false }); saveSoon(); };
$("zoom-in").onclick = () => zoomAt(view.zoom * 1.2);
$("zoom-out").onclick = () => zoomAt(view.zoom / 1.2);
window.addEventListener("resize", arrange);
document.querySelectorAll(".preview,.comparison img").forEach((image) => image.onload = arrange);

async function readMask(filename) {
  const image = await loadImage(media(filename));
  maskContext.drawImage(image, 0, 0, mask.width, mask.height);
  dirty = false; undo = []; drawMask();
}

async function openMask() {
  source = await loadImage(media(baseFile()));
  $("canvas").width = mask.width = source.width;
  $("canvas").height = mask.height = source.height;
  await readMask(project.mask);
  $("mask-dialog").showModal();
}

function drawMask() {
  if (!source) return;
  context.clearRect(0, 0, source.width, source.height); context.drawImage(source, 0, 0);
  if (!$("overlay").checked) return;
  const pixels = maskContext.getImageData(0, 0, mask.width, mask.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const opacity = pixels.data[i] * 0.42;
    pixels.data[i] = 255; pixels.data[i + 1] = 68; pixels.data[i + 2] = 130; pixels.data[i + 3] = opacity;
  }
  const tinted = document.createElement("canvas");
  tinted.width = mask.width; tinted.height = mask.height;
  tinted.getContext("2d").putImageData(pixels, 0, 0); context.drawImage(tinted, 0, 0);
}

function rememberMask() {
  undo.push(maskContext.getImageData(0, 0, mask.width, mask.height));
  if (undo.length > 12) undo.shift();
}

async function saveMask() {
  if (!project || !dirty) return;
  project = await api("mask", { id: project.id, mask: mask.toDataURL("image/png") });
  dirty = false;
}

function point(event) {
  const rect = $("canvas").getBoundingClientRect();
  return [(event.clientX - rect.left) * mask.width / rect.width, (event.clientY - rect.top) * mask.height / rect.height];
}

function paint(event) {
  if (!brushDrag) return;
  const next = point(event);
  maskContext.strokeStyle = erasing ? "black" : "white";
  maskContext.fillStyle = maskContext.strokeStyle;
  maskContext.lineWidth = Number($("brush").value); maskContext.lineCap = "round";
  maskContext.beginPath(); maskContext.moveTo(...brushDrag); maskContext.lineTo(...next); maskContext.stroke();
  maskContext.beginPath(); maskContext.arc(next[0], next[1], maskContext.lineWidth / 2, 0, Math.PI * 2); maskContext.fill();
  brushDrag = next; dirty = true; drawMask();
}
$("canvas").onpointerdown = (event) => {
  if (project.job) return;
  rememberMask(); brushDrag = point(event); $("canvas").setPointerCapture(event.pointerId); paint(event);
};
$("canvas").onpointermove = paint;
$("canvas").onpointerup = $("canvas").onpointercancel = () => { brushDrag = null; };
$("paint").onclick = () => { erasing = false; $("paint").setAttribute("aria-pressed", "true"); $("erase").setAttribute("aria-pressed", "false"); };
$("erase").onclick = () => { erasing = true; $("paint").setAttribute("aria-pressed", "false"); $("erase").setAttribute("aria-pressed", "true"); };
$("undo").onclick = () => { if (undo.length) { maskContext.putImageData(undo.pop(), 0, 0); dirty = true; drawMask(); } };
$("clear").onclick = () => { rememberMask(); maskContext.fillStyle = "black"; maskContext.fillRect(0, 0, mask.width, mask.height); dirty = true; drawMask(); };
$("invert").onclick = () => {
  rememberMask();
  const pixels = maskContext.getImageData(0, 0, mask.width, mask.height);
  for (let i = 0; i < pixels.data.length; i += 4) pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = 255 - pixels.data[i];
  maskContext.putImageData(pixels, 0, 0); dirty = true; drawMask();
};
$("overlay").onchange = drawMask;
$("masks").onchange = guarded(async () => { await readMask($("masks").value); dirty = true; });
$("mask-open").onclick = guarded(openMask);
$("mask-close").onclick = guarded(async () => { await saveMask(); $("mask-dialog").close(); render(); });
$("mask-dialog").addEventListener("cancel", (event) => {
  event.preventDefault();
  guarded(async () => { await saveMask(); $("mask-dialog").close(); render(); })();
});
$("history-open").onclick = () => { closeMoreMenu(); $("history-dialog").showModal(); };
$("history-close").onclick = () => $("history-dialog").close();
$("recipes-open").onclick = () => openRecipeLibrary();
$("selected-send").onclick = () => openRecipeLibrary(
  project.stages.find(stage => stage.id === project.active_base) ||
  { id: "source", width: project.width, height: project.height });
$("recipes-close").onclick = () => $("recipes-dialog").close();
$("selected-video").onclick = guarded(() => addRecipe(recipeDefinitions.find(recipe => recipe.id === "video")));
$("selected-mesh").onclick = guarded(() => addRecipe(recipeDefinitions.find(recipe => recipe.id === "mesh")));
$("retry-save").onclick = guarded(async () => {
  $("retry-save").disabled = true;
  try {
    project = await api("retry-save", {id:project.id});
    if (project.error) fail(project.error); else $("error").hidden = true;
    render();
  } finally { $("retry-save").disabled = false; }
});
$("jump-to").onchange = () => { if ($("jump-to").value) focusRecipe($("jump-to").value); };
$("recipe-search").oninput = renderRecipeLibrary;
$("recipe-group").onchange = renderRecipeLibrary;
if ($("recipes-show-advanced")) $("recipes-show-advanced").onchange = renderRecipeLibrary;
$("slider").oninput = comparison;
$("export-stage").onchange = () => { project.canvas.export_stage = $("export-stage").value; saveSoon(); };
$("use-source").onclick = guarded(() => pick(null));
for (const slot of ["a", "b"]) $("pick-" + slot).onclick = guarded(() => pick(latest("render_" + slot).id));
document.querySelectorAll("[data-operation]").forEach((button) => button.onclick = guarded(() => run(button.dataset.operation)));
for (const id of ["prompt-a", "prompt-b", "prompt", ...Object.keys(coreModelOperations)]) {
  $(id).addEventListener("change", () => { controls(); saveSoon(); });
}

function fileData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file);
  });
}
$("scratch-open").onclick = guarded(async () => {
  if (!project) {
    await openLiveBoard();
    return;
  }
  showScratchpad(false);
  render();
});
if ($("sketch-open")) {
  $("sketch-open").onclick = guarded(async () => {
    if (!$("scratchpad").hidden) {
      if (project) showScratchpad(false);
      else await openLiveBoard();
      return;
    }
    await saveMask(); await saveCanvas();
    showScratchpad(true, { clearProject: false });
  });
}
if ($("clear-board-btn")) {
  $("clear-board-btn").onclick = guarded(async () => {
    if (!project || !project.live_board || window.activeJobsList().length) return;
    const hasContent = (project.canvas?.recipes?.length || 0) > 0 || (project.stages?.length || 0) > 0;
    if (hasContent && !window.confirm("Clear all cards and images from the Live Board? Saved Boards are untouched.")) return;
    const fresh = await api("reset-board", {});
    await openProject(fresh);
    showStatus("Board cleared.");
  });
}
$("mask-upload").onchange = guarded(async () => {
  const file = $("mask-upload").files[0];
  if (!file) return;
  const image = await loadImage(await fileData(file));
  if (image.width !== mask.width || image.height !== mask.height) throw new Error("Mask dimensions must match the selected image.");
  rememberMask(); maskContext.drawImage(image, 0, 0); dirty = true; drawMask();
});
$("projects").onchange = guarded(async () => {
  const id = $("projects").value;
  if (!id) {
    await saveMask(); await saveCanvas();
    showScratchpad(true);
    return;
  }
  await saveMask(); await saveCanvas();
  await openProject(await api("project?id=" + id));
});
$("sample").onclick = guarded(async () => {
  await saveCanvas();
  const next = await api("sample", {});
  await listProjects(); await openProject(next);
});
if ($("starter-sketch-select")) {
  $("starter-sketch-select").onchange = guarded(async () => {
    const choice = $("starter-sketch-select").value;
    $("starter-sketch-select").value = "";
    if (!choice) return;
    if (choice === "crab-dispenser" && typeof loadCrabDispenserSketchOnCanvas === "function") {
      await loadCrabDispenserSketchOnCanvas();
      return;
    }
    if (choice === "robot-toy" && typeof loadRobotToySketchOnCanvas === "function") {
      await loadRobotToySketchOnCanvas();
      return;
    }
    if (choice === "pavilion" && typeof loadPavilionSketchOnCanvas === "function") {
      await loadPavilionSketchOnCanvas();
      return;
    }
  });
}

window.copyImageToClipboard = async function (imageUrl) {
  if (!navigator.clipboard || typeof navigator.clipboard.write !== "function" || typeof ClipboardItem !== "function") {
    throw new Error("Clipboard image copy is not available in this browser context.");
  }
  const response = await fetch(imageUrl);
  if (!response.ok) throw new Error("Could not read image for clipboard copy.");
  const rawBlob = await response.blob();
  let pngBlob = rawBlob;
  if (rawBlob.type !== "image/png") {
    const bitmap = await createImageBitmap(rawBlob);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    if (typeof bitmap.close === "function") bitmap.close();
    pngBlob = await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not encode PNG."))), "image/png")
    );
  }
  await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
  if (typeof showStatus === "function") showStatus("Copied image to clipboard.");
};

function coreModelFor(operation) {
  const modelOperation = operation === "remove" ? "edit" : operation;
  const id = Object.keys(coreModelOperations).find(key => coreModelOperations[key] === modelOperation);
  return id ? $(id) : null;
}

function selectedModelAvailable(select) {
  return !!select.value && !select.selectedOptions[0]?.disabled;
}

function modelDisplayName(operation, endpoint) {
  if (!endpoint) return "Choose model";
  const opMatch = (modelChoices[operation] || []).find(item => item.id === endpoint);
  if (opMatch?.label) return opMatch.label;
  const catalogMatch = catalogModels.find(item => item.id === endpoint);
  if (catalogMatch?.label) return catalogMatch.label;
  for (const list of Object.values(modelChoices)) {
    const found = (list || []).find(item => item.id === endpoint);
    if (found?.label) return found.label;
  }
  return endpoint;
}

function modelPickTag(operation, model) {
  if (model.tag) return model.tag;
  const text = (model.id + " " + model.label).toLowerCase();
  if (operation === "video" || /seedance|kling|veo|wan|runway|luma|video/.test(text)) return "Video";
  if (operation === "mesh" || /trellis|rodin|tripo|meshy|3d/.test(text)) return "3D";
  if (/schnell|flash|turbo|fast|lite/.test(text)) return "Fast";
  if (operation === "sketch_render" || /sketch|canny|control/.test(text)) return "Sketch";
  if (operation === "upscale" || /topaz|upscale|clarity|esrgan/.test(text)) return "Upscale";
  if (["segment", "background"].includes(operation) || /sam|birefnet|rmbg/.test(text)) return "Mask";
  if (/gemini/.test(text)) return "Gemini";
  if (/pro|ultra|max|flux-3\.1|flux-2-pro|nano-banana-3|seedream\/v5/.test(text)) return "Flagship";
  return "Top Pick";
}

function fillModelSelect(select, operation, endpoint, label) {
  const entries = modelChoices[operation] || [];
  select.replaceChildren(...entries.map(item => new Option(item.label, item.id)));
  if (endpoint && !entries.some(item => item.id === endpoint)) {
    const customName = catalogModels.find(m => m.id === endpoint)?.label || label || endpoint;
    const cat = operationCategories[operation];
    const inCatalog = catalogModels.some(m => m.id === endpoint && (!cat || m.category === cat));
    if (inCatalog || !catalogModels.length) {
      select.add(new Option(customName, endpoint));
    } else {
      const unavailable = new Option(customName + " (unavailable)", endpoint);
      unavailable.disabled = true;
      select.add(unavailable);
    }
  }
  if (!entries.length && !endpoint) select.add(new Option("No compatible model available", ""));
  if (endpoint) select.value = endpoint;
}

function renderModelCatalog() {
  const category = $("model-category").value;
  const query = $("model-search").value.trim().toLowerCase();
  const curatedList = modelCatalogContext ? (modelChoices[modelCatalogContext.operation] || []) : [];
  const curatedMap = new Map(curatedList.map((m, idx) => [m.id, idx]));
  const compatibleCategory = modelCatalogContext ? operationCategories[modelCatalogContext.operation] : null;

  const topPicksHost = $("model-top-picks");
  const showTopPicks = !!(topPicksHost && modelCatalogContext && !query && $("model-compatible").checked && curatedList.length);
  if (topPicksHost) {
    topPicksHost.hidden = !showTopPicks;
    if (showTopPicks) {
      const currentValue = modelCatalogContext.select?.value || "";
      const targetCardId = modelCatalogContext.select?.closest?.(".node")?.dataset?.node;
      const cardBusy = !!(opening || (targetCardId && window.jobForRecipe?.(targetCardId)));
      topPicksHost.replaceChildren(...curatedList.map(model => {
        const card = element("button", undefined, "top-pick-card" + (model.id === currentValue ? " active" : ""));
        card.type = "button";
        card.disabled = cardBusy;
        const head = element("div", undefined, "top-pick-head");
        head.append(element("strong", model.label));
        if (model.id === currentValue && typeof uiIcon === "function") {
          head.append(uiIcon("check", 14));
        }
        const meta = element("div", undefined, "top-pick-meta");
        meta.append(
          element("span", modelPickTag(modelCatalogContext.operation, model), "top-pick-tag"),
          element("span", model.id, "top-pick-id"),
        );
        card.append(head, meta);
        card.onclick = () => {
          const select = modelCatalogContext.select;
          if (![...select.options].some(o => o.value === model.id)) {
            select.add(new Option(model.label, model.id));
          }
          select.value = model.id;
          select.dispatchEvent(new Event("change", { bubbles: true }));
          $("model-catalog-dialog").close();
          saveSoon();
        };
        return card;
      }));
    } else {
      topPicksHost.replaceChildren();
    }
  }

  const filtered = catalogModels.filter((model) => {
    if (category && model.category !== category) return false;
    if ($("model-compatible").checked && modelCatalogContext) {
      const ok = curatedMap.has(model.id) || (compatibleCategory && model.category === compatibleCategory);
      if (!ok) return false;
    }
    return (model.label + " " + model.id).toLowerCase().includes(query);
  });
  if (modelCatalogContext) {
    filtered.sort((a, b) => {
      const ai = curatedMap.has(a.id) ? curatedMap.get(a.id) : 9999;
      const bi = curatedMap.has(b.id) ? curatedMap.get(b.id) : 9999;
      if (ai !== bi) return ai - bi;
      return a.label.localeCompare(b.label);
    });
  }
  const countText = filtered.length === 1 ? "1 model" : filtered.length + " models";
  $("model-count").textContent = showTopPicks ? "All compatible models · " + countText : countText;
  $("model-more").hidden = filtered.length <= modelCatalogLimit;
  $("model-results").replaceChildren(...filtered.slice(0, modelCatalogLimit).map(model => {
    const row = element("li");
    const info = element("div");
    info.append(element("strong", model.label), element("p", model.id + " · " + model.category));
    const isCurated = curatedMap.has(model.id);
    const badge = element("span", isCurated ? "★ Top Pick" : (compatibleCategory && model.category === compatibleCategory ? "Auto-mapped" : model.category), "model-badge" + (isCurated ? " verified" : ""));
    const link = element("a", "Docs");
    link.href = "https://fal.ai/models/" + model.id.split("/").map(encodeURIComponent).join("/");
    link.target = "_blank"; link.rel = "noopener noreferrer";
    row.append(info, badge, link);

    const canUseInNode = modelCatalogContext && (isCurated || (compatibleCategory && model.category === compatibleCategory));
    if (canUseInNode) {
      const use = element("button", "Use model", isCurated ? "primary-btn" : "");
      use.setAttribute("aria-label", "Use " + model.label);
      const targetCardId = modelCatalogContext.select?.closest?.(".node")?.dataset?.node;
      use.disabled = !!(opening || (targetCardId && window.jobForRecipe?.(targetCardId)));
      use.onclick = () => {
        const select = modelCatalogContext.select;
        if (![...select.options].some(o => o.value === model.id)) {
          select.add(new Option(model.label, model.id));
        }
        select.value = model.id;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        $("model-catalog-dialog").close();
      };
      row.append(use);
    } else if (!modelCatalogContext && project && ["text-to-image", "image-to-image", "text-to-video", "image-to-video", "video-to-video", "video-to-audio", "image-to-3d"].includes(model.category)) {
      const addBtn = element("button", "Add card");
      addBtn.disabled = !!opening;
      addBtn.onclick = guarded(async () => {
        const recipeMap = {
          "text-to-image": "text-image",
          "image-to-image": "sketch-render",
          "text-to-video": "text-video",
          "image-to-video": "video",
          "video-to-video": "video-edit",
          "video-to-audio": "video-audio",
          "image-to-3d": "mesh",
        };
        const def = recipeDefinitions.find(r => r.id === recipeMap[model.category]);
        if (!def) return;
        $("model-catalog-dialog").close();
        const created = await addRecipe(def);
        if (created) {
          created.endpoint = model.id;
          render();
          await saveCanvas();
        }
      });
      row.append(addBtn);
    }
    return row;
  }));
}

async function openModelCatalog(operation, select) {
  closeMoreMenu();
  const dialog = $("model-catalog-dialog");
  catalogModels = await api("models");
  if (dialog.open) return;
  modelCatalogContext = operation ? { operation, select } : null;
  $("model-catalog-title").textContent = operation ? "Choose model (" + operation.replaceAll("_", " ") + ")" : "Fal Model Catalog";
  $("model-search").value = "";
  const categories = [...new Set(catalogModels.map(model => model.category))].sort();
  const chooser = $("model-category");
  chooser.replaceChildren(new Option("All categories", ""), ...categories.map(id => new Option(id, id)));
  chooser.value = operation ? (operationCategories[operation] || "") : "";
  $("model-compatible-label").hidden = !operation;
  $("model-compatible").checked = !!operation;
  modelCatalogLimit = 50;
  renderModelCatalog();
  dialog.showModal();
}

function modelBrowseButton(operation, select) {
  const button = element("button", "All", "browse-models");
  button.type = "button";
  button.title = "Browse all Fal models for this node";
  button.onclick = guarded(() => openModelCatalog(operation, select));
  return button;
}

$("model-catalog-open").onclick = guarded(() => openModelCatalog());
$("model-catalog-close").onclick = () => $("model-catalog-dialog").close();
$("model-more").onclick = () => { modelCatalogLimit += 50; renderModelCatalog(); };
for (const id of ["model-search", "model-category", "model-compatible"]) {
  $(id).addEventListener("input", () => { modelCatalogLimit = 50; renderModelCatalog(); });
}
for (const [id, operation] of Object.entries(coreModelOperations)) {
  $(id).closest("label, .model-row").append(modelBrowseButton(operation, $(id)));
}

async function catalog() {
  const cat = await api("catalog");
  modelChoices = cat.recipe_models;
  operationCategories = cat.operation_categories
    ? { ...cat.operation_categories }
    : { ...DEFAULT_OPERATION_CATEGORIES };
  if (!catalogModels.length || cat.count !== catalogModels.length) {
    catalogModels = await api("models").catch(() => catalogModels);
  }
  if ($("catalog-meta")) {
    $("catalog-meta").textContent = cat.count + " active Fal models · updated " + cat.generated.slice(0, 10) +
      (cat.status.refreshing ? " · refreshing…" : "");
  }
  for (const [id, operation] of Object.entries(coreModelOperations)) fillModelSelect($(id), operation, $(id).value);
  for (const parts of recipeNodes.values()) updateRecipeModel(parts);
  if ($("model-catalog-dialog").open) renderModelCatalog();
  controls();
}

function closeMoreMenu() {
  if ($("more-menu")) $("more-menu").hidden = true;
  if ($("more-menu-btn")) $("more-menu-btn").setAttribute("aria-expanded", "false");
}

if ($("more-menu-btn")) {
  $("more-menu-btn").onclick = (event) => {
    event.stopPropagation();
    const next = !$("more-menu").hidden;
    $("more-menu").hidden = next;
    $("more-menu-btn").setAttribute("aria-expanded", String(!next));
  };
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".menu-wrap")) closeMoreMenu();
  });
}

if ($("catalog-refresh")) {
  $("catalog-refresh").onclick = guarded(async () => {
    await api("refresh", {});
    showStatus("Refreshing Fal catalog in background…");
    setTimeout(() => catalog().catch(fail), 3000);
  });
}
if ($("inspector-close")) {
  $("inspector-close").onclick = () => {
    inspectedRecipeId = null;
    $("inspector").hidden = true;
    document.querySelectorAll(".node.inspected").forEach(n => n.classList.remove("inspected"));
  };
}
if ($("session-spend-pill")) {
  $("session-spend-pill").onclick = () => {
    if (window.confirm("Reset session spend tracker?")) window.resetSessionSpend?.();
  };
}
if ($("save-as-template")) {
  $("save-as-template").onclick = () => {
    closeMoreMenu();
    window.saveCurrentCanvasAsTemplate?.();
  };
}
if ($("project-rename")) {
  $("project-rename").onclick = guarded(async () => {
    closeMoreMenu();
    if (!project || project.job) return;
    const nextName = window.prompt("Rename project", project.name);
    if (nextName === null) return;
    const trimmed = nextName.trim();
    if (!trimmed || trimmed === project.name) return;
    const updated = await api("rename", { id: project.id, name: trimmed });
    project.name = updated.name || trimmed;
    $("project-name").textContent = project.name;
    await listProjects();
    showStatus("Project renamed to \"" + project.name + "\".");
  });
}

let headerRenameCanceled = false;
let headerRenameCommitting = false;

function beginHeaderRename() {
  if (!project || project.job || opening) return;
  const titleBtn = $("header-project-title");
  const input = $("header-project-input");
  if (!titleBtn || !input) return;
  headerRenameCanceled = false;
  headerRenameCommitting = false;
  input.value = project.name || "";
  titleBtn.hidden = true;
  input.hidden = false;
  input.focus();
  input.select();
}

function endHeaderRenameUi() {
  const titleBtn = $("header-project-title");
  const input = $("header-project-input");
  if (input) input.hidden = true;
  if (titleBtn) {
    if (project) titleBtn.textContent = project.name;
    titleBtn.hidden = false;
  }
}

async function commitHeaderRename() {
  const input = $("header-project-input");
  if (!input || input.hidden || headerRenameCommitting) return;
  if (headerRenameCanceled) {
    headerRenameCanceled = false;
    endHeaderRenameUi();
    return;
  }
  headerRenameCommitting = true;
  const trimmed = input.value.trim();
  const activeProject = project;
  endHeaderRenameUi();
  try {
    if (!activeProject || !trimmed || trimmed === activeProject.name) return;
    const updated = await api("rename", { id: activeProject.id, name: trimmed });
    const resolvedName = updated.name || trimmed;
    if (project && project.id === activeProject.id) {
      project.name = resolvedName;
      if ($("project-name")) $("project-name").textContent = project.name;
      updateHeaderProjectBar();
    }
    await listProjects();
    showStatus("Project renamed to \"" + resolvedName + "\".");
  } finally {
    headerRenameCommitting = false;
  }
}

if ($("header-project-title")) {
  $("header-project-title").onclick = beginHeaderRename;
}
if ($("header-project-input")) {
  $("header-project-input").onkeydown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      guarded(commitHeaderRename)();
    } else if (event.key === "Escape") {
      event.preventDefault();
      headerRenameCanceled = true;
      endHeaderRenameUi();
      $("header-project-title")?.focus();
    }
  };
  $("header-project-input").onblur = () => {
    if (headerRenameCanceled) {
      headerRenameCanceled = false;
      endHeaderRenameUi();
      return;
    }
    guarded(commitHeaderRename)();
  };
}

async function promoteProjectToSaved(targetProject) {
  if (!targetProject || window.activeJobsList().length) return;
  if (targetProject.live_board) {
    const suggested = "Board " + new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const entered = window.prompt("Save a snapshot of your Live Board as:", suggested);
    if (entered === null) return;
    const name = entered.trim() || suggested;
    await saveCanvas();
    await api("save-board", { id: targetProject.id, name });
    await listProjects();
    showStatus("Saved \"" + name + "\" to Boards — Live Scratchboard stays ready.");
    return;
  }
  let updated;
  try {
    updated = await api("save-project", { id: targetProject.id, name: targetProject.name });
  } catch (error) {
    if (String(error?.message || "").includes("Unknown action")) {
      targetProject.draft = false;
      if (project && project.id === targetProject.id) {
        project.draft = false;
        updateHeaderProjectBar();
      }
      await listProjects();
      showStatus("Saved to Projects.");
      return;
    }
    throw error;
  }
  if (project && project.id === targetProject.id) {
    if (updated && updated.id) {
      if (!updated.canvas && project.canvas) updated.canvas = project.canvas;
      project = updated;
    } else {
      project.draft = false;
    }
    updateHeaderProjectBar();
  }
  await listProjects();
  showStatus("Saved to Projects.");
}

if ($("header-save-project")) {
  $("header-save-project").onclick = guarded(async () => {
    await promoteProjectToSaved(project);
  });
}

function renderProjectHub() {
  const grid = $("projects-grid");
  const empty = $("projects-empty");
  if (!grid || !empty) return;

  if (!["saved", "drafts", "trash"].includes(activeHubTab)) activeHubTab = "saved";
  document.querySelectorAll("[data-hub-tab]").forEach((tabBtn) => {
    tabBtn.setAttribute("aria-selected", String(tabBtn.dataset.hubTab === activeHubTab));
  });

  const savedItems = allProjectsCache.filter((item) => !item.draft);
  const draftItems = allProjectsCache.filter((item) => !!item.draft);
  const trashItems = trashedProjectsCache;

  if ($("hub-count-saved")) $("hub-count-saved").textContent = String(savedItems.length);
  if ($("hub-count-drafts")) $("hub-count-drafts").textContent = String(draftItems.length);
  if ($("hub-count-trash")) $("hub-count-trash").textContent = String(trashItems.length);

  if ($("hub-clear-drafts")) {
    $("hub-clear-drafts").hidden = !(activeHubTab === "drafts" && draftItems.length > 0);
  }
  if ($("hub-empty-trash")) {
    $("hub-empty-trash").hidden = !(activeHubTab === "trash" && trashItems.length > 0);
  }

  const query = ($("hub-search")?.value || "").trim().toLowerCase();
  const sourceList = activeHubTab === "saved" ? savedItems : activeHubTab === "drafts" ? draftItems : trashItems;
  const filtered = query
    ? sourceList.filter((item) => (item.name || "").toLowerCase().includes(query) || (item.id || "").toLowerCase().includes(query))
    : sourceList;

  grid.replaceChildren();
  empty.hidden = filtered.length > 0;
  if (!filtered.length) {
    empty.textContent = query
      ? "No projects match \"" + query + "\"."
      : activeHubTab === "saved"
        ? "No saved projects yet. Draw a sketch or save a draft to keep it here."
        : activeHubTab === "drafts"
          ? "No drafts right now. Starter templates and Sketch to Render runs appear here."
          : "Trash is empty.";
    return;
  }

  for (const item of filtered) {
    const isCurrent = !!(project && project.id === item.id && activeHubTab !== "trash");
    const card = element("article", undefined, "project-card" + (isCurrent ? " active" : ""));

    const thumb = document.createElement("img");
    thumb.className = "project-thumb";
    thumb.src = projectThumbUrl(item);
    thumb.alt = item.name || "Project";
    thumb.loading = "lazy";
    thumb.onerror = () => { thumb.style.visibility = "hidden"; };

    const body = element("div", undefined, "project-card-body");
    const title = element("div", item.name || "Untitled", "project-card-title");
    const stages = Number(item.stage_count ?? item.stages?.length ?? 0);
    const cards = Number(item.card_count ?? item.canvas?.recipes?.length ?? 0);
    const rel = formatRelativeTime(item.updated_at || item.created_at || item.trashed_at);
    const metaText = [
      stages + (stages === 1 ? " render" : " renders"),
      cards + (cards === 1 ? " card" : " cards"),
      rel,
    ].filter(Boolean).join(" · ");
    const meta = element("div", metaText, "project-card-meta");

    const actions = element("div", undefined, "project-card-actions");

    if (activeHubTab === "saved") {
      const dupBtn = element("button", "Duplicate");
      dupBtn.type = "button";
      dupBtn.onclick = guarded(async (event) => {
        event.stopPropagation();
        await api("duplicate", { id: item.id });
        await openProjectHub("saved");
      });

      const shareBtn = element("button", "Share");
      shareBtn.type = "button";
      shareBtn.onclick = guarded(async (event) => {
        event.stopPropagation();
        if (project && project.id === item.id) {
          await saveMask();
          await saveCanvas();
        }
        const download = document.createElement("a");
        download.href = "bundle/export?id=" + encodeURIComponent(item.id);
        download.target = "_blank";
        download.rel = "noopener";
        download.download = "";
        download.click();
      });

      const trashBtn = element("button", "Trash");
      trashBtn.type = "button";
      trashBtn.onclick = guarded(async (event) => {
        event.stopPropagation();
        await api("trash", { id: item.id });
        if (project && project.id === item.id) {
          project = null;
          showScratchpad(true);
        }
        await openProjectHub(activeHubTab);
      });

      actions.append(dupBtn, shareBtn, trashBtn);
    } else if (activeHubTab === "drafts") {
      const saveBtn = element("button", "Save", "primary-btn");
      saveBtn.type = "button";
      saveBtn.onclick = guarded(async (event) => {
        event.stopPropagation();
        await promoteProjectToSaved(item);
        await openProjectHub(activeHubTab);
      });

      const delBtn = element("button", "Delete");
      delBtn.type = "button";
      delBtn.onclick = guarded(async (event) => {
        event.stopPropagation();
        await api("trash", { id: item.id });
        if (project && project.id === item.id) {
          project = null;
          showScratchpad(true);
        }
        await openProjectHub(activeHubTab);
      });

      actions.append(saveBtn, delBtn);
    } else {
      const restoreBtn = element("button", "Restore", "primary-btn");
      restoreBtn.type = "button";
      restoreBtn.onclick = guarded(async (event) => {
        event.stopPropagation();
        await api("restore", { id: item.id });
        await openProjectHub(activeHubTab);
      });

      const purgeBtn = element("button", "Delete forever");
      purgeBtn.type = "button";
      purgeBtn.onclick = guarded(async (event) => {
        event.stopPropagation();
        if (!window.confirm("Permanently delete \"" + (item.name || "this project") + "\"? This cannot be undone.")) return;
        await api("purge", { id: item.id });
        await openProjectHub(activeHubTab);
      });

      actions.append(restoreBtn, purgeBtn);
    }

    body.append(title, meta, actions);
    card.append(thumb, body);

    if (activeHubTab !== "trash") {
      card.tabIndex = 0;
      card.onclick = guarded(async (event) => {
        if (event.target.closest(".project-card-actions")) return;
        if (opening || project?.job) return;
        opening = true;
        controls();
        try {
          await saveMask();
          await saveCanvas();
          const loaded = await api("project?id=" + encodeURIComponent(item.id));
          $("projects-dialog").close();
          await openProject(loaded);
        } finally {
          opening = false;
          controls();
        }
      });
      card.onkeydown = (event) => {
        if (event.target === card && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          card.click();
        }
      };
    }

    grid.append(card);
  }
}

window.openProjectHub = async (tab = "saved") => {
  const [projectsList, trashList] = await Promise.all([
    api("projects"),
    api("trash").catch(() => []),
  ]);
  syncProjectsSelectAndBadge(Array.isArray(projectsList) ? projectsList : []);
  trashedProjectsCache = Array.isArray(trashList) ? trashList : [];
  activeHubTab = ["saved", "drafts", "trash"].includes(tab) ? tab : "saved";
  renderProjectHub();
  if ($("projects-dialog") && !$("projects-dialog").open) {
    $("projects-dialog").showModal();
  }
};

if ($("projects-open")) {
  $("projects-open").onclick = guarded(async () => {
    if (typeof closeMoreMenu === "function") closeMoreMenu();
    await openProjectHub(project?.draft ? "drafts" : "saved");
  });
}
if ($("projects-close")) {
  $("projects-close").onclick = () => $("projects-dialog").close();
}
if ($("hub-new-sketch")) {
  $("hub-new-sketch").onclick = guarded(async () => {
    $("projects-dialog").close();
    if ($("scratchpad").hidden) {
      await saveMask();
      await saveCanvas();
      showScratchpad(true, { clearProject: false });
    }
  });
}
if ($("hub-import")) {
  $("hub-import").onclick = () => {
    $("projects-dialog").close();
    $("bundle-file").click();
  };
}
if ($("hub-search")) {
  $("hub-search").oninput = renderProjectHub;
}
document.querySelectorAll("[data-hub-tab]").forEach((tabBtn) => {
  tabBtn.onclick = () => {
    activeHubTab = tabBtn.dataset.hubTab || "saved";
    renderProjectHub();
  };
});
if ($("hub-clear-drafts")) {
  $("hub-clear-drafts").onclick = guarded(async () => {
    await api("clear-drafts", { keep_id: null });
    if (project?.draft) {
      project = null;
      showScratchpad(true);
    }
    await openProjectHub("drafts");
  });
}
if ($("hub-empty-trash")) {
  $("hub-empty-trash").onclick = guarded(async () => {
    if (!window.confirm("Permanently delete all items in Trash? This cannot be undone.")) return;
    await api("empty-trash", {});
    await openProjectHub("trash");
  });
}
function normalizeLightboxStage(ref) {
  if (!ref || !project) return null;
  if (typeof ref === "string") {
    if (ref === "source") {
      return { id: "source", file: "source.png", width: project.width, height: project.height, operation: "source" };
    }
    return project.stages.find(s => s.id === ref) || null;
  }
  if (!ref.file && ref.id === "source") {
    return { id: "source", file: "source.png", width: project.width, height: project.height, operation: "source" };
  }
  return ref.file ? ref : null;
}
function updateLightboxComparison() {
  if (!$("lightbox-after") || !$("lightbox-slider")) return;
  $("lightbox-after").style.clipPath = "inset(0 " + (100 - Number($("lightbox-slider").value)) + "% 0 0)";
}
function renderLightboxView() {
  if (!lightboxState?.stage) return;
  const afterStage = lightboxState.stage;
  const before = lightboxState.beforeStage;
  const canCompare = !!(before && before.file && before.file !== afterStage.file);

  const dims = afterStage.width && afterStage.height ? afterStage.width + " × " + afterStage.height : "";
  $("lightbox-meta").textContent = [dims, afterStage.endpoint || "", canCompare ? "Before / After" : ""].filter(Boolean).join(" · ");

  $("lightbox-compare").hidden = !canCompare;
  $("lightbox-slider-wrap").hidden = !canCompare;
  $("lightbox-img").hidden = canCompare;
  if (canCompare) {
    $("lightbox-before").src = media(before.file);
    $("lightbox-after").src = media(afterStage.file);
    $("lightbox-slider").value = "50";
    updateLightboxComparison();
  } else {
    $("lightbox-img").src = media(afterStage.file);
  }
}
function openLightbox(stage, beforeStage = null) {
  const afterStage = normalizeLightboxStage(stage);
  if (!afterStage || !$("lightbox-dialog")) return;
  const before = normalizeLightboxStage(beforeStage);
  const canCompare = !!(before && before.file && before.file !== afterStage.file);
  lightboxState = { stage: afterStage, beforeStage: canCompare ? before : null };

  $("lightbox-title").textContent = afterStage.id === "source" ? "Original source" : stageLabel(afterStage);
  renderLightboxView();

  const compareSelect = $("lightbox-compare-select");
  const comparePicker = $("lightbox-compare-picker");
  if (compareSelect && comparePicker) {
    compareSelect.replaceChildren();
    compareSelect.add(new Option("Single image view", ""));
    if (afterStage.id !== "source") {
      compareSelect.add(new Option("Original source", "source"));
    }
    for (const s of project?.stages || []) {
      if (s.id === afterStage.id || s.operation === "segment" || (s.media_type || "image") !== "image" || !s.file) continue;
      const ep = s.endpoint
        ? " · " + (typeof modelDisplayName === "function" ? modelDisplayName(s.operation, s.endpoint) : s.endpoint)
        : "";
      compareSelect.add(new Option(stageLabel(s) + ep, s.id));
    }
    const targetValue = canCompare && [...compareSelect.options].some(o => o.value === before.id) ? before.id : "";
    compareSelect.value = targetValue;
    comparePicker.hidden = compareSelect.options.length < 2;
    compareSelect.onchange = () => {
      const nextId = compareSelect.value;
      const nextBefore = nextId ? normalizeLightboxStage(nextId) : null;
      lightboxState.beforeStage = (nextBefore && nextBefore.file && nextBefore.file !== afterStage.file) ? nextBefore : null;
      renderLightboxView();
    };
  }

  $("lightbox-download").href = media(afterStage.file);
  $("lightbox-download").download = afterStage.file || "image.png";
  const isImg = (afterStage.media_type || "image") === "image";
  if ($("lightbox-copy")) $("lightbox-copy").hidden = !isImg;
  const canSend = isImg && afterStage.operation !== "segment";
  $("lightbox-send").hidden = !canSend;
  $("lightbox-comfy").hidden = !afterStage.id || afterStage.id === "source";
  $("lightbox-dialog").showModal();
}
if ($("lightbox-slider")) $("lightbox-slider").oninput = updateLightboxComparison;
if ($("lightbox-close")) $("lightbox-close").onclick = () => $("lightbox-dialog").close();
if ($("lightbox-copy")) {
  $("lightbox-copy").onclick = guarded(async () => {
    const st = lightboxState?.stage;
    if (!st?.file) return;
    await window.copyImageToClipboard(media(st.file));
    const btn = $("lightbox-copy");
    if (typeof setButtonContent === "function") {
      setButtonContent(btn, "check", "Copied!", 14);
      setTimeout(() => setButtonContent(btn, "clipboard", "Copy image", 14), 1200);
    }
  });
}
if ($("lightbox-send")) {
  $("lightbox-send").onclick = () => {
    const st = lightboxState?.stage;
    $("lightbox-dialog").close();
    if (st) openRecipeLibrary(st);
  };
}
if ($("lightbox-comfy")) {
  $("lightbox-comfy").onclick = guarded(async () => {
    const st = lightboxState?.stage;
    if (!st || !st.id || st.id === "source") return;
    await openInComfy({
      stage_id: st.id,
      operation: st.operation,
      endpoint: st.endpoint,
      prompt: st.prompt,
      recipe_id: st.recipe_id,
      provider: st.provider,
      system_role: st.system_role,
    });
    if (window.parent !== window) $("lightbox-dialog").close();
  });
}
function smartOpenSpineLightbox(nodeKey, stage, beforeStage = null) {
  const el = $(nodeIds[nodeKey]);
  if (document.body.classList.contains("studio-mode") && el?.classList.contains("has-media") && !el.classList.contains("selected")) {
    selectCard(nodeKey);
    return;
  }
  openLightbox(stage, beforeStage);
}
$("source-preview").onclick = () => { if (project) smartOpenSpineLightbox("source", "source"); };
$("preview-a").onclick = () => { const st = latest("render_a"); if (st) smartOpenSpineLightbox("a", st, "source"); };
$("preview-b").onclick = () => { const st = latest("render_b"); if (st) smartOpenSpineLightbox("b", st, "source"); };
$("selected-preview").onclick = () => { if (project) smartOpenSpineLightbox("selected", project.active_base || "source"); };
$("edit-comparison").onclick = () => {
  if (!project) return;
  const edits = editsForBase();
  const edited = edits.find((stage) => stage.id === currentEditId) || edits.at(-1);
  if (edited) smartOpenSpineLightbox("edit", edited, project.active_base || "source");
};
$("export-preview").onclick = () => {
  if (!project) return;
  const output = project.stages.filter((stage) =>
    ["export", "upscale"].includes(stage.operation) && (stage.base_stage || null) === project.active_base).at(-1);
  if (output) smartOpenSpineLightbox("export", output);
};
if ($("expand")) $("expand").onclick = () => { closeMoreMenu(); parent.postMessage({ type: "edit-studio-expand" }, location.origin); };
$("source-fanout").onclick = () => {
  if (typeof openFanoutDialog === "function") {
    openFanoutDialog({
      operation: "sketch_render",
      prompt: $("prompt-a").value,
      inputStage: "source",
      sourceCardId: "source-card",
      label: "Source image",
    });
  }
};
window.exportPinupSheet = async function exportPinupSheet() {
  if (!project) {
    showStatus("Open a canvas first to export a Pin-Up Sheet.");
    return;
  }
  const allCompleted = (project.recipes || [])
    .filter((recipe) => {
      const file = recipe.stage?.file;
      return file && !/\.(mp4|mov|webm|glb|gltf)$/i.test(file);
    })
    .sort((a, b) => ((a.position?.y ?? 0) - (b.position?.y ?? 0)) || ((a.position?.x ?? 0) - (b.position?.x ?? 0)));

  const useSelected = typeof selectedCardIds !== "undefined" && selectedCardIds.size >= 2;
  const chosen = useSelected
    ? allCompleted.filter((recipe) => selectedCardIds.has(recipe.id))
    : allCompleted;

  const cards = (chosen.length ? chosen : allCompleted).slice(0, 16);
  if (!cards.length) {
    showStatus("No completed image cards to include in the Pin-Up Sheet.");
    return;
  }

  showStatus(`Rendering Pin-Up Sheet (${cards.length} card${cards.length === 1 ? "" : "s"})...`);

  const loadCardImage = (recipe) =>
    new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve({ recipe, img });
      img.onerror = () => resolve({ recipe, img: null });
      img.src = media(recipe.stage.file);
    });

  const loaded = (await Promise.all(cards.map(loadCardImage))).filter((item) => item.img);
  if (!loaded.length) {
    showStatus("Could not load card images for Pin-Up Sheet.");
    return;
  }

  const isLight = (typeof uiTheme !== "undefined" ? uiTheme : document.documentElement.dataset.theme) === "light";
  const bg = isLight ? "#f4f3ef" : "#0b0b0c";
  const surface = isLight ? "#ffffff" : "#151518";
  const border = isLight ? "#d6d3cb" : "#27272c";
  const ink = isLight ? "#141416" : "#f4f4f5";
  const muted = isLight ? "#5e5e66" : "#9c9ca6";

  const sheetWidth = 2400;
  const pad = 72;
  const gap = 36;
  const headerH = 128;
  const cols = loaded.length <= 1 ? 1 : loaded.length <= 4 ? 2 : loaded.length <= 9 ? 3 : 4;
  const rows = Math.ceil(loaded.length / cols);
  const cellW = Math.floor((sheetWidth - pad * 2 - gap * (cols - 1)) / cols);
  const imgBoxH = Math.round(cellW * 0.68);
  const captionH = 74;
  const cellH = imgBoxH + captionH;
  const footerH = 56;
  const sheetHeight = pad * 2 + headerH + rows * cellH + Math.max(0, rows - 1) * gap + footerH;

  const canvas = document.createElement("canvas");
  canvas.width = sheetWidth;
  canvas.height = sheetHeight;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, sheetWidth, sheetHeight);

  // Header
  ctx.fillStyle = ink;
  ctx.font = "600 44px Inter, system-ui, -apple-system, sans-serif";
  ctx.fillText(project.name || "Scratchpad Canvas", pad, pad + 44);

  ctx.fillStyle = muted;
  ctx.font = "500 22px Inter, system-ui, -apple-system, sans-serif";
  const dateLabel = new Date().toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  const subLabel = `${loaded.length} card${loaded.length === 1 ? "" : "s"}${useSelected ? " (selected)" : ""}  •  ${dateLabel}`;
  ctx.fillText(subLabel, pad, pad + 84);

  ctx.strokeStyle = border;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, pad + headerH - 18);
  ctx.lineTo(sheetWidth - pad, pad + headerH - 18);
  ctx.stroke();

  // Grid cells
  loaded.forEach(({ recipe, img }, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = pad + col * (cellW + gap);
    const y = pad + headerH + row * (cellH + gap);

    ctx.fillStyle = surface;
    ctx.strokeStyle = border;
    ctx.lineWidth = 2;
    ctx.fillRect(x, y, cellW, cellH);
    ctx.strokeRect(x, y, cellW, cellH);

    const innerPad = 14;
    const availW = cellW - innerPad * 2;
    const availH = imgBoxH - innerPad * 2;
    const scale = Math.min(availW / img.naturalWidth, availH / img.naturalHeight);
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    const drawX = x + innerPad + (availW - drawW) / 2;
    const drawY = y + innerPad + (availH - drawH) / 2;
    ctx.drawImage(img, drawX, drawY, drawW, drawH);

    const def = typeof recipeDefinitions !== "undefined" ? recipeDefinitions?.[recipe.operation] : null;
    const title = (recipe.label || def?.label || recipe.operation || "Card").slice(0, 46);
    const ep = recipe.endpoint || recipe.stage?.endpoint || "";
    const modelLabel = (typeof modelDisplayName === "function" && ep ? modelDisplayName(recipe.operation, ep) : ep) || recipe.operation || "";

    ctx.fillStyle = ink;
    ctx.font = "600 22px Inter, system-ui, -apple-system, sans-serif";
    ctx.fillText(title, x + innerPad, y + imgBoxH + 28);

    ctx.fillStyle = muted;
    ctx.font = "500 17px Inter, system-ui, -apple-system, sans-serif";
    ctx.fillText(String(modelLabel).slice(0, 56), x + innerPad, y + imgBoxH + 54);
  });

  // Footer
  ctx.fillStyle = muted;
  ctx.font = "500 18px Inter, system-ui, -apple-system, sans-serif";
  ctx.fillText("Scratchpad — Glass Box ComfyUI Studio", pad, sheetHeight - pad + 18);

  const safeSlug = String(project.name || "scratchpad")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "scratchpad";
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) {
    showStatus("Failed to encode Pin-Up Sheet PNG.");
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${safeSlug}-pinup-sheet.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showStatus(`Exported Pin-Up Sheet (${loaded.length} card${loaded.length === 1 ? "" : "s"}).`);
};

if ($("export-pinup-sheet")) {
  $("export-pinup-sheet").onclick = guarded(async () => {
    closeMoreMenu();
    await window.exportPinupSheet();
  });
}

if ($("toolbar-fanout")) {
  $("toolbar-fanout").onclick = () => {
    if (typeof openFanoutDialog === "function") {
      openFanoutDialog({
        operation: "sketch_render",
        prompt: $("prompt-a").value,
        inputStage: project?.active_base || "source",
        sourceCardId: "source-card",
        label: project?.active_base ? "Selected stage" : "Source image",
      });
    }
  };
}
if ($("toolbar-run-all")) {
  $("toolbar-run-all").onclick = guarded(async () => {
    if (!project || opening) return;
    $("error").hidden = true;
    await saveMask();
    await saveCanvas();
    if (typeof window.buildPipelineWaves === "function" && typeof window.runPipelineWaves === "function") {
      const waves = window.buildPipelineWaves(null);
      if (waves.length > 1) {
        await window.runPipelineWaves(waves);
        return;
      }
    }
    if (typeof getRunnableBatchEntries !== "function" || typeof window.submitBatchRun !== "function") return;
    const { entries, autoCompareRecipeId } = getRunnableBatchEntries();
    if (!entries.length) return;
    await window.submitBatchRun(entries, { autoCompareRecipeId });
  });
}
if ($("theme-toggle")) {
  $("theme-toggle").onclick = () => {
    uiTheme = uiTheme === "light" ? "dark" : "light";
    try { localStorage.setItem("scratchpad_theme", uiTheme); } catch {}
    applyTheme();
    showStatus(uiTheme === "light" ? "Light Mode · Architectural Daylight" : "Dark Mode · Obsidian Studio");
  };
}
if ($("toggle-studio-mode")) {
  $("toggle-studio-mode").onclick = () => {
    studioMode = !studioMode;
    try { localStorage.setItem("scratchpad_studio_mode", String(studioMode)); } catch {}
    applyStudioMode();
    arrange();
    showStatus(studioMode ? "Studio Mode · media-first cards" : "Full Mode · all card controls visible");
  };
}
document.querySelectorAll("[data-open-comfy]").forEach((button) => {
  button.onclick = guarded(async () => {
    if (!project) return;
    const slot = button.dataset.openComfy;
    if (slot === "a" || slot === "b") {
      const st = latest("render_" + slot);
      await openInComfy({
        operation: "render_" + slot,
        endpoint: $("model-" + slot).value,
        prompt: $("prompt-" + slot).value,
        seed: slot === "b" ? 422 : 421,
        ...(st ? { stage_id: st.id } : {}),
      });
    } else if (slot === "edit") {
      const st = editsForBase().at(-1);
      await openInComfy({
        operation: "edit",
        endpoint: $("model").value,
        prompt: $("prompt").value,
        seed: 421,
        input_stage: project.active_base || "source",
        ...(st ? { stage_id: st.id } : {}),
      });
    } else if (slot === "export") {
      const stageId = $("export-stage").value || "source";
      await openInComfy({
        operation: stageId !== "source" ? "upscale" : "export",
        stage: stageId,
        endpoint: $("model-upscale").value,
      });
    }
  });
});
window.addEventListener("beforeunload", (event) => {
  if (typeof window.stopAllWorldSessions === "function") {
    try { window.stopAllWorldSessions(); } catch {}
  }
  if (dirty) { event.preventDefault(); event.returnValue = ""; }
});
(async () => {
  try {
    hydrateStaticIcons();
    if (typeof window.updateSessionSpendUI === "function") window.updateSessionSpendUI();
    await catalog();
    catalogModels = await api("models").catch(() => []);
    await loadRecipes();
    await listProjects();
    if (typeof loadTemplates === "function") await loadTemplates();
    if (typeof loadProviderSettings === "function") await loadProviderSettings();
    applyCanvasTool();
    try {
      await openLiveBoard();
    } catch {
      render();
    }
  } catch (error) { fail(error); }
})();
setInterval(() => catalog().catch(fail), 60000);
