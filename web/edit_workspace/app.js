const $ = (id) => document.getElementById(id);
const viewport = $("viewport");
const mask = document.createElement("canvas");
const maskContext = mask.getContext("2d", { willReadFrequently: true });
const context = $("canvas").getContext("2d");
const positions = {
  source: { x: 48, y: 348 }, a: { x: 464, y: 48 }, b: { x: 464, y: 704 },
  selected: { x: 912, y: 348 }, edit: { x: 1360, y: 348 }, export: { x: 1808, y: 348 },
};
const nodeIds = {
  source: "source-card", a: "render-a-card", b: "render-b-card",
  selected: "selected-card", edit: "edit-card", export: "export-card",
};
const defaults = {
  a: { prompt: $("prompt-a").value, model: "fal-ai/flux-2-pro/edit" },
  b: { prompt: $("prompt-b").value, model: "fal-ai/flux-2-pro/edit" },
};
const coreModelOperations = {
  "model-a": "render_a", "model-b": "render_b", model: "edit",
  "model-background": "background", "model-segment": "segment", "model-upscale": "upscale",
};
const extraModelOperations = ["background", "segment", "upscale"];
let modelChoices = {};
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
let opening = false;
let saveTimer;
let currentEditId = null;
let view = { x: 32, y: 32, zoom: 0.7 };

async function api(route, data) {
  const options = data === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  };
  const response = await fetch("api/" + route, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || response.statusText);
  return result;
}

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
  if (stage.operation === "text_image_four") return "Variation " + stage.variation;
  if (stage.operation === "text_image") return "Text to Image";
  const names = { render_a: "Render A", render_b: "Render B", sketch_render: "Sketch to Render", edit: "Masked edit", remove: "Object removal",
    background: "Background removal", cutout: "Cutout", export: "PNG export", upscale: "Topaz 2×", segment: "Selection", render: "Reference render", compare: "Comparison board", video: "Video", mesh: "3D model" };
  return names[stage.operation] || stage.operation;
}

function preview(id, file, emptyId) {
  $(id).hidden = !file;
  if (file) $(id).src = media(file);
  if (emptyId) $(emptyId).hidden = !!file;
}

function controls() {
  const busy = !!project?.job || opening;
  document.querySelectorAll("[data-operation]").forEach((button) => {
    const selector = coreModelFor(button.dataset.operation);
    button.disabled = !project || busy || (!!selector && !selectedModelAvailable(selector));
  });
  for (const id of Object.keys(coreModelOperations)) $(id).disabled = busy || !project;
  for (const id of ["pick-a", "pick-b", "use-source", "mask-open", "selected-video", "selected-mesh", "selected-send", "projects", "sample"]) {
    $(id).disabled = busy || (!project && !["projects", "sample"].includes(id));
  }
  $("scratch-open").disabled = busy;
  $("trash-project").disabled = busy || !project;
  $("bundle-import").disabled = busy;
  $("bundle-export").disabled = opening || !project;
  $("pick-a").disabled ||= !latest("render_a");
  $("pick-b").disabled ||= !latest("render_b");
  for (const id of ["clear", "invert", "undo", "mask-upload", "masks", "brush", "paint", "erase"]) {
    $(id).disabled = !project || busy;
  }
  const hasExport = !!$("export-stage").value;
  $("export").disabled ||= !hasExport;
  $("upscale").disabled ||= !hasExport || $("export-stage").value === "source";
  $("status").textContent = project?.job
    ? project.job.state === "save_failed" ? "Generation finished. Retry the local download to keep this output."
      : "Running " + project.job.operation.replaceAll("_", " ") + " in ComfyUI · this run is saved."
    : project ? "Each render runs separately. Pick the result that feeds your edit." : "Open an image or the building sample to begin.";
  recipeControls();
  $("retry-save").hidden = $("viewport").hidden || project?.job?.state !== "save_failed";
}

function render() {
  if (!project) { controls(); arrange(); return; }
  $("project-name").textContent = project.name;
  $("dimensions").textContent = project.width + " × " + project.height;
  preview("source-preview", "source.png", "source-empty");
  for (const slot of ["a", "b"]) {
    const stage = latest("render_" + slot);
    preview("preview-" + slot, stage?.file, "empty-" + slot);
    const picked = !!stage && project.active_base === stage.id;
    $(nodeIds[slot]).classList.toggle("picked", picked);
    $("badge-" + slot).textContent = picked ? "PICKED" : "";
  }
  preview("selected-preview", baseFile());
  const selected = project.stages.find((stage) => stage.id === project.active_base);
  $("selected-label").textContent = selected ? stageLabel(selected) : "Original source";
  $("mask-info").textContent = project.mask === "mask.png" ? "No selection saved." : "Saved selection · " + project.mask;
  const edits = editsForBase();
  const edited = edits.find((stage) => stage.id === currentEditId) || edits.at(-1);
  $("edit-comparison").hidden = !edited;
  $("empty-edit").hidden = !!edited;
  $("slider-label").hidden = !edited;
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
  $("download").hidden = !output;
  if (output) {
    $("download").href = media(output.file);
    $("export-info").textContent = stageLabel(output) + " · " + output.width + " × " + output.height;
  } else $("export-info").textContent = "Export a selected render or a completed edit.";
  $("masks").replaceChildren();
  // Only offer masks created for this selected base.
  const maskNames = new Set([project.mask]);
  for (const stage of project.stages) {
    if (stage.operation === "segment" && (stage.base_stage || null) === project.active_base) maskNames.add(stage.file);
  }
  for (const file of maskNames) $("masks").add(new Option(file, file));
  $("masks").value = project.mask;
  renderHistory();
  renderRecipeCards();
  controls();
  arrange();
}

function renderHistory() {
  $("stages").replaceChildren();
  for (const stage of project.stages) {
    const button = document.createElement("button");
    button.className = "stage";
    const image = document.createElement("img");
    image.src = media(["video", "mesh"].includes(stage.media_type) ? stage.preview_file || "source.png" : stage.file); image.alt = stageLabel(stage);
    const label = document.createElement("span");
    label.textContent = stageLabel(stage) + " · " + (["video", "mesh"].includes(stage.media_type) ? stage.media_type.toUpperCase() : stage.width + " × " + stage.height);
    button.append(image, label);
    button.onclick = guarded(async () => {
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
    $("stages").append(button);
  }
}

function comparison() {
  $("edit-after").style.clipPath = "inset(0 " + (100 - Number($("slider").value)) + "% 0 0)";
}

function showScratchpad(show) {
  $("scratchpad").hidden = !show;
  $("scratch-open").setAttribute("aria-pressed", String(show));
  for (const id of ["viewport", "project-toolbar", "project-footer"]) $(id).hidden = show;
  if (show) {
    project = null;
    source = null;
    $("projects").value = "";
    $("error").hidden = true;
  }
  controls();
}

async function openProject(value) {
  opening = true;
  try {
    project = value;
    currentEditId = null;
    source = null; dirty = false; undo = [];
    view = { ...project.canvas.view };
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
    $("projects").value = project.id;
    showScratchpad(false);
    $("error").hidden = !project.error;
    if (project.error) fail(project.error);
    render();
  } finally { opening = false; controls(); }
  if (project.job) monitor();
}

async function listProjects() {
  const items = await api("projects");
  $("projects").replaceChildren(new Option("Choose a project", ""));
  for (const item of items) $("projects").add(new Option(item.name, item.id));
  if (project && $("scratchpad").hidden) $("projects").value = project.id;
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
  if (!project || project.job) return;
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

async function monitor() {
  if (polling) return;
  polling = true;
  try {
    while (project?.job) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const id = project.id;
      const updated = await api("project?id=" + id);
      if (project.id !== id) break;
      updated.canvas = project.canvas;
      project = updated;
      if (project.job?.state === "save_failed") {
        fail(project.error); controls(); break;
      }
      if (!project.job) {
        if (project.error) fail(project.error);
        const last = project.stages.at(-1);
        if (last?.operation === "segment" && $("mask-dialog").open) await readMask(project.mask);
        render();
      }
      controls();
    }
  } catch (error) { fail(error); } finally { polling = false; }
}

function arrange() {
  const layout = project?.canvas.positions || {};
  for (const [key, id] of Object.entries(nodeIds)) {
    const pos = layout[key] || positions[key];
    $(id).style.left = pos.x + "px"; $(id).style.top = pos.y + "px";
  }
  for (const item of project?.canvas.recipes || []) {
    const card = document.getElementById(item.id);
    if (card) { card.style.left = item.position.x + "px"; card.style.top = item.position.y + "px"; }
  }
  const allCards = [...document.querySelectorAll(".node")];
  $("board").style.width = Math.max(2300, ...allCards.map(card => card.offsetLeft + card.offsetWidth + 96)) + "px";
  $("board").style.height = Math.max(1300, ...allCards.map(card => card.offsetTop + card.offsetHeight + 96)) + "px";
  $("board").style.transform = "translate(" + view.x + "px," + view.y + "px) scale(" + view.zoom + ")";
  $("zoom").textContent = Math.round(view.zoom * 100) + "%";
  $("connections").replaceChildren();
  const routes = [["source", "a"], ["source", "b"], ["a", "selected"], ["b", "selected"], ["selected", "edit"], ["edit", "export"]];
  for (const [from, to] of routes) {
    const left = $(nodeIds[from]), right = $(nodeIds[to]);
    const x1 = left.offsetLeft + left.offsetWidth, y1 = left.offsetTop + 28;
    const x2 = right.offsetLeft, y2 = right.offsetTop + 28;
    const middle = (x1 + x2) / 2;
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M " + x1 + " " + y1 + " C " + middle + " " + y1 + ", " + middle + " " + y2 + ", " + x2 + " " + y2);
    if (project && ((from === "a" && latest("render_a")?.id === project.active_base) ||
        (from === "b" && latest("render_b")?.id === project.active_base) || from === "selected" || from === "edit")) path.classList.add("active");
    $("connections").append(path);
  }
  recipeConnections();
}

function zoomAt(zoom, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
  const next = Math.max(0.25, Math.min(1.8, zoom));
  view.x = x - (x - view.x) * next / view.zoom;
  view.y = y - (y - view.y) * next / view.zoom;
  view.zoom = next; arrange(); saveSoon();
}

viewport.addEventListener("wheel", (event) => {
  if (event.target.closest("textarea,select")) return;
  event.preventDefault();
  const rect = viewport.getBoundingClientRect();
  zoomAt(view.zoom * Math.exp(-event.deltaY * 0.001), event.clientX - rect.left, event.clientY - rect.top);
}, { passive: false });
viewport.onpointerdown = (event) => {
  const title = event.target.closest(".node-title");
  if (event.target.closest("button")) return;
  if (title) {
    const key = title.closest(".node").dataset.node;
    const pos = project?.canvas.recipes?.find(item => item.id === key)?.position || project?.canvas.positions?.[key] || positions[key];
    cardDrag = { key, x: event.clientX, y: event.clientY, position: { ...pos } };
  } else if (!event.target.closest(".node")) {
    panDrag = { x: event.clientX, y: event.clientY, view: { ...view } };
    viewport.classList.add("panning");
  } else return;
  viewport.setPointerCapture(event.pointerId);
};
viewport.onpointermove = (event) => {
  if (panDrag) {
    view.x = panDrag.view.x + event.clientX - panDrag.x;
    view.y = panDrag.view.y + event.clientY - panDrag.y;
    arrange();
  }
  if (cardDrag && project) {
    project.canvas.positions ||= {};
    const position = {
      x: Math.max(0, cardDrag.position.x + (event.clientX - cardDrag.x) / view.zoom),
      y: Math.max(0, cardDrag.position.y + (event.clientY - cardDrag.y) / view.zoom),
    };
    const recipe = project.canvas.recipes?.find(item => item.id === cardDrag.key);
    if (recipe) recipe.position = position;
    else project.canvas.positions[cardDrag.key] = position;
    arrange();
  }
};
viewport.onpointerup = viewport.onpointercancel = () => {
  if (panDrag || cardDrag) saveSoon();
  panDrag = null; cardDrag = null; viewport.classList.remove("panning");
};
$("fit").onclick = () => {
  const cards = [...document.querySelectorAll(".node")];
  const minX = Math.min(...cards.map((card) => card.offsetLeft));
  const minY = Math.min(...cards.map((card) => card.offsetTop));
  const maxX = Math.max(...cards.map((card) => card.offsetLeft + card.offsetWidth));
  const maxY = Math.max(...cards.map((card) => card.offsetTop + card.offsetHeight));
  const zoom = Math.min((viewport.clientWidth - 48) / (maxX - minX), (viewport.clientHeight - 48) / (maxY - minY), 1);
  view = { x: (viewport.clientWidth - (maxX - minX) * zoom) / 2 - minX * zoom,
    y: (viewport.clientHeight - (maxY - minY) * zoom) / 2 - minY * zoom, zoom };
  arrange(); saveSoon();
};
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
$("history-open").onclick = () => $("history-dialog").showModal();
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
  if (!$("scratchpad").hidden) return;
  await saveMask(); await saveCanvas();
  showScratchpad(true);
});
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

function coreModelFor(operation) {
  const modelOperation = operation === "remove" ? "edit" : operation;
  const id = Object.keys(coreModelOperations).find(key => coreModelOperations[key] === modelOperation);
  return id ? $(id) : null;
}

function selectedModelAvailable(select) {
  return !!select.value && !select.selectedOptions[0]?.disabled;
}

function fillModelSelect(select, operation, endpoint, label) {
  const entries = modelChoices[operation] || [];
  select.replaceChildren(...entries.map(item => new Option(item.label, item.id)));
  if (endpoint && !entries.some(item => item.id === endpoint)) {
    const unavailable = new Option((label || endpoint) + " (unavailable)", endpoint);
    unavailable.disabled = true;
    select.add(unavailable);
  }
  if (!entries.length && !endpoint) select.add(new Option("No compatible model available", ""));
  if (endpoint) select.value = endpoint;
}

const modelCategories = {
  text_image: "text-to-image", text_image_four: "text-to-image",
  video: "image-to-video", mesh: "image-to-3d",
};

function renderModelCatalog() {
  const category = $("model-category").value;
  const query = $("model-search").value.trim().toLowerCase();
  const compatible = new Set((modelChoices[modelCatalogContext?.operation] || []).map(model => model.id));
  const filtered = catalogModels.filter(model => (!category || model.category === category) &&
    (!$("model-compatible").checked || compatible.has(model.id)) &&
    (model.label + " " + model.id).toLowerCase().includes(query));
  $("model-count").textContent = filtered.length === 1 ? "1 model" : filtered.length + " models";
  $("model-more").hidden = filtered.length <= modelCatalogLimit;
  $("model-results").replaceChildren(...filtered.slice(0, modelCatalogLimit).map(model => {
    const row = element("li");
    const info = element("div");
    info.append(element("strong", model.label), element("p", model.id));
    const link = element("a", "Fal details");
    link.href = "https://fal.ai/models/" + model.id.split("/").map(encodeURIComponent).join("/");
    link.target = "_blank"; link.rel = "noopener noreferrer";
    row.append(info, link);
    if (modelCatalogContext) {
      if (compatible.has(model.id)) {
        const use = element("button", "Use model");
        use.setAttribute("aria-label", "Use " + model.label);
        use.disabled = !!project?.job;
        use.onclick = () => {
          const select = modelCatalogContext.select;
          select.value = model.id;
          select.dispatchEvent(new Event("change", { bubbles: true }));
          $("model-catalog-dialog").close();
        };
        row.append(use);
      } else {
        row.append(element("span", "Catalog only", "recipe-meta"));
      }
    }
    return row;
  }));
}

async function openModelCatalog(operation, select) {
  const dialog = $("model-catalog-dialog");
  catalogModels = await api("models");
  if (dialog.open) return;
  modelCatalogContext = operation ? { operation, select } : null;
  $("model-search").value = "";
  const categories = [...new Set(catalogModels.map(model => model.category))].sort();
  const chooser = $("model-category");
  chooser.replaceChildren(new Option("All categories", ""), ...categories.map(id => new Option(id, id)));
  chooser.value = operation ? modelCategories[operation] || "image-to-image" : "";
  $("model-compatible-label").hidden = !operation;
  $("model-compatible").checked = !!operation;
  modelCatalogLimit = 50;
  renderModelCatalog();
  dialog.showModal();
}

function modelBrowseButton(operation, select) {
  const button = element("button", "Browse models", "browse-models");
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
  $(id).closest("label").after(modelBrowseButton(operation, $(id)));
}

async function catalog() {
  const cat = await api("catalog");
  $("catalog").textContent = cat.count + " active model listings · " + cat.generated.slice(0, 10) +
    (cat.status.error ? " · " + cat.status.error : "") + (cat.status.refreshing ? " · Refreshing…" : "");
  modelChoices = cat.recipe_models;
  for (const [id, operation] of Object.entries(coreModelOperations)) fillModelSelect($(id), operation, $(id).value);
  for (const parts of recipeNodes.values()) updateRecipeModel(parts);
  if ($("model-catalog-dialog").open) renderModelCatalog();
  controls();
}
$("refresh").onclick = guarded(async () => { await api("refresh", {}); setTimeout(() => catalog().catch(fail), 3000); });
$("expand").onclick = () => parent.postMessage({ type: "edit-studio-expand" }, location.origin);
window.addEventListener("beforeunload", (event) => {
  if (dirty) { event.preventDefault(); event.returnValue = ""; }
});
(async () => {
  try {
    await catalog();
    await loadRecipes();
    await listProjects();
    render();
  } catch (error) { fail(error); }
})();
setInterval(() => catalog().catch(fail), 60000);
