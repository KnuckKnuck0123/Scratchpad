/* Recipe definitions come from the installed package, independent of providers. */
let recipeDefinitions = [];
const recipeNodes = new Map();
let linkedStage = null;
const allowsLarge = (definition) => ["compare", "upscale", "video", "mesh"].includes(definition.operation);

function element(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function imageChoices(select, value, optional = false, includeLarge = false, followSelected = false) {
  select.replaceChildren();
  if (followSelected) select.add(new Option("Selected result · " + ($("selected-label").textContent || "source"), "selected"));
  if (optional) select.add(new Option("Skip", ""));
  select.add(new Option("Original source", "source"));
  for (const stage of project.stages) {
    if ((stage.media_type || "image") !== "image" || stage.operation === "segment" || (!includeLarge && (stage.width !== project.width || stage.height !== project.height))) continue;
    select.add(new Option(stageLabel(stage) + " · " + stage.id.slice(0, 6), stage.id));
  }
  select.value = [...select.options].some(o => o.value === value) ? value : optional ? "" : "source";
}

function recipeInputs(item) { return item.inputs || [item.input || project.active_base || "source"]; }

async function addRecipe(definition, inputStage = null) {
  if (!project || project.job) throw new Error("Open an image and wait for the active stage before adding a recipe.");
  project.canvas.recipes ||= [];
  const id = "recipe-" + crypto.randomUUID();
  const index = project.canvas.recipes.length;
  const item = { id, type: definition.id, input: inputStage?.id || (definition.media_type ? "selected" : project.active_base || "source"), prompt: definition.prompt || "", endpoint: definition.endpoint,
    position: { x: 2256 + Math.floor(index / 2) * 448, y: 48 + (index % 2) * 900 } };
  if (definition.operation === "compare") {
    const candidates = project.stages.filter(s => ["render_a", "render_b"].includes(s.operation));
    item.inputs = candidates.length >= 2 ? candidates.slice(-2).map(s => s.id) : ["source", project.active_base || "source"];
    if (inputStage) item.inputs = [inputStage.id, "source"];
  }
  project.canvas.recipes.push(item);
  $("recipes-dialog").close();
  render(); focusRecipe(item.id); await saveCanvas();
}

function openRecipeLibrary(stage = null) {
  linkedStage = stage;
  $("recipe-link").textContent = stage ? "Connect " + (stage.id === "source" ? "Original source" : stageLabel(stage)) + " as the image input." : "";
  $("recipe-link").hidden = !stage;
  $("recipe-search").value = "";
  $("recipe-group").value = "All";
  renderRecipeLibrary();
  $("recipes-dialog").showModal();
}

function latestBatch(item) {
  const saved = project.stages.filter(stage => stage.recipe_id === item.id);
  const batch = saved.at(-1)?.batch_id;
  return batch ? saved.filter(stage => stage.batch_id === batch) : [];
}

function renderVariations(container, variants) {
  const key = variants.map(stage => stage.id).join(" ");
  if (container.dataset.batch !== key) {
    container.dataset.batch = key;
    container.replaceChildren();
    for (const stage of variants) {
      const tile = element("div", undefined, "variation");
      const image = element("img");
      image.alt = stageLabel(stage); image.src = media(stage.file);
      image.onload = arrange;
      const choose = element("button", stage.variation && variants.length > 1 ? "Pick " + stage.variation : "Pick image");
      choose.dataset.pick = stage.id;
      choose.onclick = guarded(() => pick(stage.id));
      const send = element("button", "Send to…");
      send.setAttribute("aria-label", "Send " + stageLabel(stage) + " to recipe");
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
  view.zoom = Math.min(1, (viewport.clientHeight - 48) / card.offsetHeight);
  view.x = viewport.clientWidth / 2 - (card.offsetLeft + card.offsetWidth / 2) * view.zoom;
  view.y = 24 - card.offsetTop * view.zoom;
  arrange(); saveSoon();
}

function makeRecipeCard(item, definition) {
  const card = element("section", undefined, "node recipe-node");
  card.id = item.id; card.dataset.node = item.id;
  const heading = element("h2", undefined, "node-title");
  if (!definition.text_only) heading.append(element("span", undefined, "port in"));
  heading.append(element("span", definition.title), element("span", undefined, "port out"));
  const hide = element("button", "×", "remove-recipe");
  hide.title = "Remove card; saved stages remain";
  hide.setAttribute("aria-label", "Remove " + definition.title + " card");
  hide.onpointerdown = event => event.stopPropagation();
  hide.onclick = guarded(async () => {
    if (project.job) throw new Error("Wait for the active run before removing a card.");
    project.canvas.recipes = project.canvas.recipes.filter(r => r.id !== item.id);
    recipeNodes.delete(item.id); card.remove(); render(); await saveCanvas();
  });
  heading.append(hide); card.append(heading);
  const image = element("img", undefined, "preview"); image.alt = definition.title + " result"; image.hidden = true; image.onload = arrange;
  const sketchComparison = definition.operation === "sketch_render" ? element("div", undefined, "sketch-comparison") : null;
  let sketch, renderedSketch;
  if (sketchComparison) {
    const addImage = (label) => {
      const figure = element("figure");
      const image = element("img", undefined, "preview");
      image.alt = label; image.onload = arrange;
      figure.append(image, element("figcaption", label));
      sketchComparison.append(figure);
      return image;
    };
    sketch = addImage("Sketch");
    renderedSketch = addImage("Render");
  }
  const video = element("video", undefined, "preview"); video.controls = true; video.preload = "none"; video.hidden = true;
  video.setAttribute("aria-label", definition.title + " video result");
  const body = element("div", undefined, "node-body");
  const description = element("p", definition.description); body.append(description);
  if (definition.note) body.append(element("p", definition.note));
  const setup = element("p"); setup.setAttribute("role", "status");
  const fields = [];
  const count = definition.text_only ? 0 : definition.operation === "compare" ? 4 : 1;
  for (let index = 0; index < count; index++) {
    const label = element("label", count > 1 ? "Image " + (index + 1) : "Input image");
    const select = element("select"); select.setAttribute("aria-label", definition.title + " input " + (index + 1));
    label.append(select); body.append(label); fields.push(select);
    select.onchange = () => {
      if (count > 1) item.inputs = fields.map(field => field.value);
      else item.input = select.value;
      if (sketch && renderedSketch.closest("figure").hidden) {
        const source = project.stages.find(saved => saved.id === item.input);
        sketch.src = media(source?.file || "source.png");
      }
      setup.textContent = ""; saveSoon(); arrange();
    };
  }
  let reference, upload, referencePreview;
  if (definition.reference) {
    const label = element("label", definition.reference === "optional" ? "Style reference (optional)" : "Style reference");
    reference = element("select");
    label.append(reference); body.append(label);
    reference.onchange = () => {
      item.reference_file = reference.value;
      if (referencePreview) previewStyleReference(referencePreview, item.reference_file);
      setup.textContent = ""; saveSoon();
    };
    const uploadLabel = element("label", "Add reference image", "button");
    upload = element("input"); upload.type = "file"; upload.accept = "image/*"; upload.hidden = true;
    uploadLabel.append(upload); body.append(uploadLabel);
    if (definition.reference === "optional") {
      referencePreview = element("img", undefined, "style-reference-preview");
      referencePreview.alt = "Selected style reference";
      referencePreview.hidden = true;
      referencePreview.onload = arrange;
      body.append(referencePreview);
    }
    upload.onchange = guarded(async () => {
      const file = upload.files[0]; if (!file) return;
      const id = project.id;
      await saveCanvas();
      const saved = await api("reference", {id, image:await fileData(file), name:file.name});
      if (project?.id !== id) return;
      project = saved;
      const savedItem = project.canvas.recipes.find(r => r.id === item.id);
      savedItem.reference_file = project.references.at(-1).file;
      render(); await saveCanvas();
    });
  }
  let prompt;
  if (definition.prompt || definition.text_only) {
    const label = element("label", definition.text_only ? "Prompt" : definition.operation === "segment" ? "Find" : "Direction");
    prompt = element("textarea"); prompt.rows = 3; prompt.value = item.prompt;
    prompt.setAttribute("aria-label", definition.title + (definition.text_only ? " prompt" : " direction"));
    prompt.oninput = () => { item.prompt = prompt.value; setup.textContent = ""; saveSoon(); };
    label.append(prompt); body.append(label);
  }
  let maskButton;
  if (definition.mask || definition.operation === "segment" || definition.operation === "background") {
    maskButton = element("button", "Review selection");
    maskButton.onclick = guarded(async () => { await pick(item.input === "source" ? null : item.input); await openMask(); });
    body.append(maskButton);
  }
  let model;
  if (definition.endpoint) {
    const label = element("label", "Model");
    model = element("select");
    model.setAttribute("aria-label", definition.title + " model");
    model.onchange = () => {
      item.endpoint = model.value;
      setup.textContent = "";
      recipeControls();
      saveSoon();
    };
    label.append(model);
    body.append(label, modelBrowseButton(definition.operation, model));
  }
  const request = () => {
    const selected = definition.text_only ? [] : recipeInputs(item).filter(Boolean);
    return {id:project.id, operation:definition.operation, recipe_id:item.id,
      input_stage:selected[0], stage:selected[0], stages:selected, endpoint:item.endpoint,
      prompt:item.prompt, reference_file:item.reference_file,
      seed:definition.text_only ? crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff : 421};
  };
  let checkButton;
  if (definition.media_type || definition.setup_check) {
    checkButton = element("button", "Check setup · local");
    checkButton.onclick = guarded(async () => {
      $("error").hidden = true;
      await saveCanvas();
      const checked = await api("prepare", request());
      const count = checked.planned_image_uploads;
      setup.textContent = "Ready · " + count + (count === 1 ? " image upload" : " image uploads") +
        " / 1 Fal job when generated. Input: " + checked.input_file + ". Review cost before submitting.";
    });
    body.append(checkButton, setup);
  }
  const runButton = element("button", model ? "Review cost" : "Run · " + definition.cost);
  runButton.onclick = guarded(async () => {
    if (project.job) return;
    $("error").hidden = true;
    await saveMask(); await saveCanvas();
    if (definition.reference === true && !item.reference_file) throw new Error("Add a style reference before running this recipe.");
    await submitRun(request());
  });
  body.append(runButton);
  const use = element("button", "Use result for next edit");
  use.onclick = guarded(async () => {
    const stage = project.stages.filter(s => s.recipe_id === item.id).at(-1);
    if (stage) { await pick(stage.id); $("fit").click(); }
  });
  const send = element("button", "Send result to…");
  send.onclick = () => openRecipeLibrary(project.stages.filter(stage => stage.recipe_id === item.id).at(-1));
  const variants = element("div", undefined, "variations");
  const download = element("a", definition.media_type === "video" ? "Download MP4" : definition.media_type === "mesh" ? "Download GLB" : "Download PNG", "button"); download.download = "";
  const status = element("p"); body.append(variants, use, send, download, status);
  const inspectMesh = element("button", "Inspect 3D model");
  inspectMesh.hidden = true;
  inspectMesh.onclick = guarded(async () => {
    const saved = project.stages.filter(stage => stage.recipe_id === item.id).at(-1);
    if (saved?.media_type === "mesh") await openMesh(saved);
  });
  body.insertBefore(inspectMesh, download);
  if (sketchComparison) card.append(sketchComparison);
  card.append(image, video, body); $("board").append(card);
  recipeNodes.set(item.id, {item, definition, model, card, fields, image, video, setup, checkButton, runButton, use, send, variants, download, status, maskButton, reference, upload, referencePreview, sketch, renderedSketch, prompt, inspectMesh});
  return recipeNodes.get(item.id);
}

function previewStyleReference(preview, file) {
  preview.hidden = !file;
  if (file) preview.src = media(file);
}

function updateRecipeModel(parts) {
  if (!parts.model) return;
  fillModelSelect(parts.model, parts.definition.operation, parts.item.endpoint || parts.definition.endpoint);
}

function renderRecipeCards() {
  const items = project?.canvas.recipes || [];
  const ids = new Set(items.map(item => item.id));
  for (const [id, parts] of recipeNodes) if (!ids.has(id)) { parts.card.remove(); recipeNodes.delete(id); }
  for (const item of items) {
    const definition = recipeDefinitions.find(recipe => recipe.id === item.type);
    if (!definition) continue;
    let parts = recipeNodes.get(item.id);
    if (parts && parts.item !== item) { parts.card.remove(); recipeNodes.delete(item.id); parts = null; }
    parts ||= makeRecipeCard(item, definition);
    updateRecipeModel(parts);
    const selected = recipeInputs(item);
    parts.fields.forEach((field, index) => imageChoices(field, selected[index] || "", index >= 2, allowsLarge(definition), !!definition.media_type));
    if (parts.prompt && document.activeElement !== parts.prompt) parts.prompt.value = item.prompt;
    if (parts.reference) {
      parts.reference.replaceChildren(new Option(definition.reference === "optional" ? "No style reference" : "Choose a reference", ""));
      for (const reference of project.references || []) parts.reference.add(new Option(reference.name, reference.file));
      parts.reference.value = item.reference_file || "";
      if (parts.referencePreview) previewStyleReference(parts.referencePreview, parts.reference.value);
    }
    const stage = project.stages.filter(stage => stage.recipe_id === item.id).at(-1);
    parts.inspectMesh.hidden = stage?.media_type !== "mesh";
    parts.setup.textContent = "";
    parts.image.hidden = definition.text_only || !!parts.sketch || (!stage && !definition.media_type);
    if (parts.sketch) {
      const sourceId = stage ? stage.base_stage : selected[0];
      const source = project.stages.find(saved => saved.id === sourceId);
      parts.sketch.src = media(source?.file || "source.png");
      parts.renderedSketch.closest("figure").hidden = !stage;
      if (stage) parts.renderedSketch.src = media(stage.file);
    }
    if (definition.text_only) renderVariations(parts.variants, latestBatch(item));
    if (!stage && definition.media_type) {
      const input = selected[0] === "selected" ? project.active_base || "source" : selected[0];
      const inputStage = project.stages.find(saved => saved.id === input);
      parts.image.width = inputStage?.width || project.width;
      parts.image.height = inputStage?.height || project.height;
      parts.image.src = media(inputStage?.file || "source.png");
      parts.image.alt = definition.title + " input image";
    }
    if (stage && !definition.text_only && !parts.sketch) parts.image.src = media(["video", "mesh"].includes(stage.media_type) ? stage.preview_file || "source.png" : stage.file);
    if (stage?.media_type === "mesh") parts.image.alt = "Source image for the 3D model";
    parts.video.hidden = stage?.media_type !== "video";
    if (stage?.media_type === "video") {
      const url = new URL(media(stage.file), location.href).href;
      if (parts.video.src !== url) parts.video.src = url;
      parts.video.poster = media(stage.preview_file || "source.png");
      parts.image.hidden = true;
    }
    parts.download.hidden = definition.text_only || !stage;
    if (stage) parts.download.href = media(stage.file);
    parts.send.hidden = definition.text_only || !stage || (stage.media_type || "image") !== "image" || stage.operation === "segment";
    parts.use.hidden = parts.send.hidden || stage.width !== project.width || stage.height !== project.height;
    parts.status.textContent = stage ? ["video", "mesh"].includes(stage.media_type)
      ? stage.media_type.toUpperCase() + " · " + (stage.bytes / 1048576).toFixed(1) + " MB · " + (stage.media_type === "mesh" ? "Inspect shape and scale" : "Review playback")
      : stage.width + " × " + stage.height : definition.evidence || "";
    if (stage?.media_type === "video" && stage.observed?.duration_seconds) {
      const facts = stage.observed;
      parts.status.textContent = facts.duration_seconds.toFixed(2) + " s · " + facts.width + " × " + facts.height +
        " · " + (facts.has_audio ? "Audio present" : "No audio") + " · Review playback";
    }
    parts.card.style.left = item.position.x + "px"; parts.card.style.top = item.position.y + "px";
  }
  recipeControls();
  const jump = $("jump-to"), previous = jump.value;
  jump.replaceChildren(new Option("Focus a card…", ""));
  for (const [key,id] of Object.entries(nodeIds)) jump.add(new Option({source:"Source",a:"Render A",b:"Render B",selected:"Selected result",edit:"Masked edit",export:"Export"}[key], id));
  for (const item of items) jump.add(new Option(recipeDefinitions.find(r => r.id === item.type)?.title || item.type, item.id));
  jump.value = previous;
}

function recipeControls() {
  $("recipes-open").disabled = !project || !!project.job;
  for (const parts of recipeNodes.values()) {
    for (const control of [parts.runButton, parts.checkButton, parts.maskButton, parts.use, parts.send,
      parts.model, parts.reference, parts.upload, ...parts.fields, ...parts.variants.querySelectorAll("button")]) {
      if (control) control.disabled = !!project?.job;
    }
    if (parts.model && !selectedModelAvailable(parts.model)) {
      parts.runButton.disabled = true;
      if (parts.checkButton) parts.checkButton.disabled = true;
    }
  }
}

function recipeConnections() {
  for (const item of project?.canvas.recipes || []) {
    if (recipeDefinitions.find(recipe => recipe.id === item.type)?.text_only) continue;
    const to = document.getElementById(item.id);
    for (const chosen of recipeInputs(item).filter(Boolean)) {
      const input = chosen === "selected" ? project.active_base || "source" : chosen;
      const stage = project.stages.find(stage => stage.id === input);
      let from = stage?.recipe_id ? document.getElementById(stage.recipe_id) : input === "source" ? $("source-card")
        : stage?.operation === "render_a" ? $("render-a-card") : stage?.operation === "render_b" ? $("render-b-card") : $("edit-card");
      if (!from || from === to) continue;
      const x1=from.offsetLeft+from.offsetWidth,y1=from.offsetTop+28,x2=to.offsetLeft,y2=to.offsetTop+28;
      const path=document.createElementNS("http://www.w3.org/2000/svg","path");
      path.setAttribute("d",`M ${x1} ${y1} C ${(x1+x2)/2} ${y1}, ${(x1+x2)/2} ${y2}, ${x2} ${y2}`);
      path.classList.add("active"); $("connections").append(path);
    }
  }
}

function renderRecipeLibrary() {
  const search = $("recipe-search").value.toLowerCase(), group = $("recipe-group").value;
  $("recipe-library").replaceChildren();
  for (const definition of recipeDefinitions) {
    if (linkedStage && (definition.text_only || (!allowsLarge(definition) &&
      (linkedStage.width !== project.width || linkedStage.height !== project.height)))) continue;
    if (group !== "All" && group !== definition.group) continue;
    if (!(definition.title + " " + definition.description).toLowerCase().includes(search)) continue;
    const entry = element("article", undefined, "recipe-entry");
    const add = element("button", linkedStage ? "Connect to " + definition.title : "Add to canvas");
    add.onclick = guarded(() => addRecipe(definition, linkedStage));
    entry.append(element("span", definition.group + " · " + definition.cost, "recipe-meta"), element("h3", definition.title),
      element("p", definition.description));
    if (definition.evidence) entry.append(element("p", definition.evidence, "recipe-evidence"));
    entry.append(add);
    $("recipe-library").append(entry);
  }
}

async function loadRecipes() {
  recipeDefinitions = (await api("recipes")).recipes;
  renderRecipeLibrary();
  $("text-start").disabled = false;
}
