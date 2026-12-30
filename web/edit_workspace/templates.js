/* Workshop templates, freeform Studio Spine toggle, and multi-model fan-out. */
let workshopTemplates = [];
let fanoutContext = null;

function materializeTemplateCards(template) {
  const cards = Array.isArray(template?.cards) ? template.cards : [];
  const keyToId = new Map();
  const ids = cards.map((card, index) => {
    const id = "recipe-" + crypto.randomUUID();
    if (card.key) keyToId.set(card.key, id);
    keyToId.set(String(index), id);
    return id;
  });

  const cardDefAt = (idx) => {
    const c = cards[idx];
    if (!c) return null;
    const t = c.type || c.recipe_id;
    return recipeDefinitions.find(r => r.id === t) || null;
  };

  const mapRef = (ref, fallback = "") => {
    if (ref === undefined || ref === null) return fallback;
    if (ref === "none" || ref === "") return "";
    if (ref === "source" || ref === "selected") return ref;
    const key = String(ref);
    if (keyToId.has(key)) return "recipe:" + keyToId.get(key);
    return key;
  };

  return cards.map((card, index) => {
    const recipeType = card.type || card.recipe_id;
    const def = recipeDefinitions.find(r => r.id === recipeType);
    const id = ids[index];
    const x = Number.isFinite(Number(card.x)) ? Number(card.x) : 464 + index * 432;
    const y = Number.isFinite(Number(card.y)) ? Number(card.y) : 48;
    const isOptional = !!(def?.optional_input || def?.image_optional || def?.text_only);
    const defaultInput = isOptional ? "" : "source";

    let inputValue = Array.isArray(card.inputs) ? "" : mapRef(card.input, defaultInput);
    let inputsValue = Array.isArray(card.inputs)
      ? card.inputs.map(ref => mapRef(ref, "source")).filter(Boolean)
      : undefined;
    let promptSourceValue = (card.prompt_source !== undefined && card.prompt_source !== null && card.prompt_source !== "")
      ? mapRef(card.prompt_source, card.prompt_source)
      : undefined;

    if (card.link_from !== undefined) {
      if (Array.isArray(card.link_from)) {
        inputsValue = card.link_from.map(ref => mapRef(ref, "source")).filter(Boolean);
        inputValue = "";
      } else if (card.link_from === null) {
        inputValue = "";
      } else if (typeof card.link_from === "number" || /^\d+$/.test(String(card.link_from))) {
        const srcIdx = Number(card.link_from);
        const srcDef = cardDefAt(srcIdx);
        const mapped = mapRef(srcIdx, "");
        if (srcDef?.operation === "llm_partner" || srcDef?.operation === "describe_image" || srcDef?.operation === "prompt_node") {
          promptSourceValue = mapped;
        } else {
          inputValue = mapped;
        }
      } else {
        inputValue = mapRef(card.link_from, defaultInput);
      }
    }

    const endpointValue = (def?.operation === "llm_partner" && ["ollama-local", "openai-compatible"].includes(card.endpoint))
      ? (def?.endpoint || "gemini-2.5-flash")
      : (card.endpoint || def?.endpoint);

    const item = {
      id,
      type: recipeType,
      input: inputValue,
      prompt: card.prompt ?? def?.prompt ?? "",
      endpoint: endpointValue,
      position: { x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) },
    };
    if (card.title) item.title = card.title;
    if (card.horizontal_angle !== undefined) item.horizontal_angle = card.horizontal_angle;
    if (card.vertical_angle !== undefined) item.vertical_angle = card.vertical_angle;
    if (card.zoom !== undefined) item.zoom = card.zoom;
    if (card.lighting_style) item.lighting_style = card.lighting_style;
    if (card.light_direction) item.light_direction = card.light_direction;
    if (card.aspect_ratio) item.aspect_ratio = card.aspect_ratio;
    if (card.collage_layout) item.collage_layout = card.collage_layout;
    if (inputsValue) item.inputs = inputsValue;
    if (promptSourceValue) item.prompt_source = promptSourceValue;
    if (card.provider || def?.operation === "llm_partner") {
      item.provider = "gemini";
    }
    if (card.system_role || def?.system_roles?.length) {
      item.system_role = card.system_role || def.system_roles[0];
    }
    return item;
  });
}

async function launchTemplate(template, { asNewProject = false } = {}) {
  if (!template) return;
  $("error").hidden = true;

  if (asNewProject) {
    const hasInk = typeof scratchpadHasInk === "function" && scratchpadHasInk();
    const useSketch = hasInk && typeof scratchpadImageDataUrl === "function";
    const createPayload = { name: (template.title || "Workshop").slice(0, 100), draft: true };
    if (useSketch) createPayload.image = scratchpadImageDataUrl();
    else createPayload.start = "text";

    const saved = await api("create", createPayload);
    saved.canvas = {
      version: 1,
      options: {},
      view: { x: 40, y: 40, zoom: 0.75 },
      mode: template.mode || "freeform",
      hide_source: template.start_mode === "text",
      template_id: template.id,
      recipes: materializeTemplateCards(template),
    };
    await api("canvas", { id: saved.id, canvas: saved.canvas });
    await listProjects();
    await openProject(saved);
    $("templates-dialog").close();
    if (typeof tidyCanvas === "function") await tidyCanvas();
    else if (typeof fitCanvas === "function") fitCanvas({ readableClamp: true });
    if (template.id === "blank-prompt") {
      const first = saved.canvas?.recipes?.[0];
      if (first) {
        if (typeof selectCard === "function") selectCard(first.id);
        requestAnimationFrame(() => {
          const area = document.querySelector("#" + first.id + " textarea");
          if (area) area.focus();
        });
      }
    }
    return;
  }

  if (!project) {
    const board = await api("live-board");
    await openProject(board);
  }
  if (typeof recordCanvasUndo === "function") recordCanvasUndo();
  const hasInk = !$("scratchpad").hidden && typeof scratchpadHasInk === "function" && scratchpadHasInk();
  const cards = materializeTemplateCards(template);
  if (hasInk && template.start_mode === "sketch" && typeof scratchpadImageDataUrl === "function") {
    const imgDef = recipeDefinitions.find((r) => r.id === "image-node");
    if (imgDef) {
      const imgCard = {
        id: "recipe-" + crypto.randomUUID(),
        type: imgDef.id,
        title: window.activeStarterSketch?.name || "Sketch",
        input: "",
        prompt: "",
        position: { x: 48, y: 120 },
      };
      const res = await api("add-image", {
        id: project.id,
        image: scratchpadImageDataUrl(),
        name: (window.activeStarterSketch?.name || "Sketch") + ".png",
        recipe_id: imgCard.id,
      });
      if (typeof window.mergeServerProjectPreservingCanvas === "function") {
        window.mergeServerProjectPreservingCanvas(res.project);
      } else {
        project = res.project;
      }
      const ref = "recipe:" + imgCard.id;
      for (const c of cards) {
        if (c.input === "source") c.input = ref;
        if (Array.isArray(c.inputs)) c.inputs = c.inputs.map((v) => v === "source" ? ref : v);
      }
      cards.unshift(imgCard);
    }
  }
  project.canvas.mode = template.mode || "freeform";
  project.canvas.hide_source = template.start_mode === "text" || (hasInk && template.start_mode === "sketch");
  project.canvas.template_id = template.id;
  project.canvas.recipes = cards;
  $("templates-dialog").close();
  if (typeof showScratchpad === "function") showScratchpad(false);
  render();
  if (typeof tidyCanvas === "function") await tidyCanvas();
  else {
    if (typeof fitCanvas === "function") fitCanvas({ readableClamp: true });
    await saveCanvas();
  }
  if (template.id === "blank-prompt") {
    const first = project.canvas?.recipes?.[0];
    if (first) {
      if (typeof selectCard === "function") selectCard(first.id);
      requestAnimationFrame(() => {
        const area = document.querySelector("#" + first.id + " textarea");
        if (area) area.focus();
      });
    }
  }
}

function appendTemplateDiagram(container, templateId) {
  if (typeof templateDiagramSvg !== "function") return;
  const svg = templateDiagramSvg(templateId);
  if (!svg) return;
  const wrap = element("div", undefined, "template-diagram");
  if (typeof svg === "string") wrap.innerHTML = svg;
  else wrap.append(svg);
  container.append(wrap);
}

function renderScratchpadTemplates() {
  const host = $("workshop-templates");
  if (!host) return;
  const visibleTemplates = workshopTemplates.filter(tpl => !tpl.advanced);
  if (!visibleTemplates.length) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  host.hidden = false;
  const header = element("div", undefined, "workshop-templates-header");
  const title = element("span", "Starter templates · 1-click freeform canvas (uses your sketch if drawn)");
  const allBtn = element("button", "All templates");
  allBtn.type = "button";
  allBtn.onclick = () => {
    renderTemplatesDialog();
    $("templates-dialog").showModal();
  };
  header.append(title, allBtn);

  const row = element("div", undefined, "workshop-templates-row");
  for (const tpl of visibleTemplates.slice(0, 4)) {
    const chip = element("button", undefined, "template-chip");
    chip.type = "button";
    const meta = [tpl.group, tpl.start_mode === "text" ? "Text start" : "Sketch start", (tpl.cards?.length || 0) + " cards"]
      .filter(Boolean).join(" · ");
    appendTemplateDiagram(chip, tpl.id);
    chip.append(
      element("strong", tpl.title || tpl.id),
      element("span", meta),
    );
    chip.title = tpl.description || "";
    chip.onclick = guarded(() => launchTemplate(tpl, { asNewProject: false }));
    row.append(chip);
  }
  host.replaceChildren(header, row);
}

function serializeCanvasRecipesForTemplate(recipes) {
  const idToIndex = new Map();
  recipes.forEach((item, index) => {
    if (item?.id) idToIndex.set(item.id, index);
  });

  const mapRef = (ref, missingFallback = "") => {
    if (ref === undefined || ref === null) return null;
    if (ref === "") return "";
    if (ref === "source") return "source";
    if (typeof ref === "string" && ref.startsWith("recipe:")) {
      const targetId = ref.slice("recipe:".length);
      return idToIndex.has(targetId) ? idToIndex.get(targetId) : missingFallback;
    }
    return ref;
  };

  return recipes.map((item, index) => {
    const def = typeof recipeDefinitions !== "undefined"
      ? recipeDefinitions.find(r => r.id === item.type)
      : null;
    const isOptional = !!(def?.optional_input || def?.image_optional || def?.text_only);
    const x = Number.isFinite(Number(item?.position?.x)) ? Math.round(Number(item.position.x)) : 464 + index * 432;
    const y = Number.isFinite(Number(item?.position?.y)) ? Math.round(Number(item.position.y)) : 48;

    const card = {
      recipe_id: item.type,
      endpoint: item.endpoint || null,
      prompt: item.prompt || "",
      input: mapRef(item.input, isOptional ? "" : "source"),
      x,
      y,
    };

    if (Array.isArray(item.inputs) && item.inputs.length) {
      const mappedInputs = item.inputs
        .map(ref => mapRef(ref, ""))
        .filter(val => val !== null && val !== "");
      if (mappedInputs.length) card.inputs = mappedInputs;
    }

    if (item.prompt_source !== undefined && item.prompt_source !== null && item.prompt_source !== "") {
      const mappedPromptSource = mapRef(item.prompt_source, "");
      if (mappedPromptSource !== null && mappedPromptSource !== "") {
        card.prompt_source = mappedPromptSource;
      }
    }

    if (item.provider) card.provider = item.provider;
    if (item.system_role) card.system_role = item.system_role;
    return card;
  });
}

window.saveCurrentCanvasAsTemplate = async function saveCurrentCanvasAsTemplate() {
  if (!project?.canvas?.recipes?.length) {
    throw new Error("Add at least one card to save a template.");
  }

  const cards = serializeCanvasRecipesForTemplate(project.canvas.recipes);
  const defaultTitle = project.name || "Custom Workflow";
  let title = "";
  let description = "";

  const dialog = $("save-template-dialog");
  if (dialog) {
    const titleInput = $("save-template-title-input") || $("save-template-title");
    const descInput = $("save-template-desc") || $("save-template-description");
    if (titleInput) titleInput.value = defaultTitle;
    if (descInput) descInput.value = "";
    dialog.returnValue = "";

    const form = dialog.querySelector("form");
    const cancelBtn = $("save-template-cancel") || dialog.querySelector("[value='cancel']");
    const closeBtn = $("save-template-close");
    const submitBtn = $("save-template-save") || $("save-template-confirm") || $("save-template-submit");

    const confirmed = await new Promise((resolve) => {
      let settled = false;
      const cleanup = () => {
        form?.removeEventListener("submit", onFormSubmit);
        cancelBtn?.removeEventListener("click", onCancelClick);
        closeBtn?.removeEventListener("click", onCancelClick);
        if (submitBtn && submitBtn.type === "button") {
          submitBtn.removeEventListener("click", onButtonSubmit);
        }
        dialog.removeEventListener("close", onDialogClose);
      };
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (dialog.open) dialog.close(ok ? "submit" : "cancel");
        resolve(ok);
      };
      const onFormSubmit = (event) => {
        const submitterVal = event.submitter?.value;
        if (submitterVal === "cancel" || event.submitter === cancelBtn || event.submitter === closeBtn) {
          if (form && form.getAttribute("method") !== "dialog") event.preventDefault();
          finish(false);
          return;
        }
        if (form && form.getAttribute("method") !== "dialog") event.preventDefault();
        finish(true);
      };
      const onButtonSubmit = () => finish(true);
      const onCancelClick = () => finish(false);
      const onDialogClose = () => {
        const val = dialog.returnValue;
        finish(val === "submit" || val === "save" || val === "ok");
      };

      form?.addEventListener("submit", onFormSubmit);
      cancelBtn?.addEventListener("click", onCancelClick);
      closeBtn?.addEventListener("click", onCancelClick);
      if (submitBtn && submitBtn.type === "button") {
        submitBtn.addEventListener("click", onButtonSubmit);
      }
      dialog.addEventListener("close", onDialogClose);
      dialog.showModal();
      titleInput?.focus();
      titleInput?.select?.();
    });

    if (!confirmed) return null;
    title = (titleInput?.value || "").trim();
    description = (descInput?.value || "").trim();
  } else {
    const entered = window.prompt("Template name:", defaultTitle);
    if (entered === null) return null;
    title = entered.trim();
  }

  if (!title) throw new Error("Enter a template name.");
  if (!description) {
    description = "Custom workflow with " + cards.length + (cards.length === 1 ? " card." : " cards.");
  }

  const startMode = project.canvas.recipes.some(c => c.input === "source") ? "sketch" : "text";
  const saved = await api("save-template", {
    title,
    group: "Custom",
    start_mode: startMode,
    mode: "freeform",
    description,
    cards,
  });
  await loadTemplates();
  const savedTitle = saved?.title || saved?.template?.title || title;
  if (typeof showStatus === "function") {
    showStatus('Saved template "' + savedTitle + '".');
  }
  return saved;
};

function renderTemplatesDialog() {
  const saveCurrentBtn = $("templates-save-current");
  if (saveCurrentBtn) {
    const canSave = !!(project && project.canvas?.recipes?.length > 0);
    saveCurrentBtn.hidden = !canSave;
    saveCurrentBtn.onclick = guarded(async () => {
      if ($("save-template-dialog")) $("templates-dialog")?.close();
      await window.saveCurrentCanvasAsTemplate();
    });
  }

  const list = $("templates-list");
  if (!list) return;
  list.replaceChildren();
  const showAdvanced = !!$("templates-show-advanced")?.checked;
  const visible = workshopTemplates.filter(tpl => !tpl.advanced || showAdvanced);
  if (!visible.length) {
    list.append(element("p", "No starter templates are available yet."));
    return;
  }
  for (const tpl of visible) {
    const card = element("article", undefined, "template-card");
    const meta = [tpl.group, tpl.start_mode === "text" ? "Text start" : "Sketch start", (tpl.cards?.length || 0) + " cards"]
      .filter(Boolean).join(" · ");
    appendTemplateDiagram(card, tpl.id);
    const metaEl = element("span", meta, "recipe-meta");
    if (tpl.custom === true) {
      const metaRow = element("div", undefined, "template-meta-row");
      metaRow.style.display = "flex";
      metaRow.style.alignItems = "center";
      metaRow.style.justifyContent = "space-between";
      metaRow.style.gap = "6px";
      metaRow.append(metaEl, element("span", "Custom", "model-badge template-custom-badge"));
      card.append(metaRow);
    } else {
      card.append(metaEl);
    }
    card.append(
      element("h3", tpl.title || tpl.id),
      element("p", tpl.description || ""),
    );
    const actions = element("div", undefined, "row");
    if (project) {
      const applyBtn = element("button", "Use on board", "primary-btn");
      applyBtn.type = "button";
      applyBtn.onclick = guarded(() => launchTemplate(tpl, { asNewProject: false }));
      const newBtn = element("button", "New saved board");
      newBtn.type = "button";
      newBtn.onclick = guarded(() => launchTemplate(tpl, { asNewProject: true }));
      actions.append(applyBtn, newBtn);
    } else {
      const launchBtn = element("button", "Use on board", "primary-btn");
      launchBtn.type = "button";
      launchBtn.onclick = guarded(() => launchTemplate(tpl, { asNewProject: false }));
      actions.append(launchBtn);
    }
    if (tpl.custom === true) {
      const deleteBtn = element("button", "Delete", "template-delete-btn");
      deleteBtn.type = "button";
      deleteBtn.onclick = guarded(async () => {
        await api("delete-template", { id: tpl.id });
        await loadTemplates();
        if (typeof showStatus === "function") showStatus("Deleted custom template.");
      });
      actions.append(deleteBtn);
    }
    card.append(actions);
    list.append(card);
  }
}

async function loadTemplates() {
  try {
    const data = await api("templates");
    workshopTemplates = Array.isArray(data?.templates) ? data.templates : [];
  } catch {
    workshopTemplates = [];
  }
  renderScratchpadTemplates();
  renderTemplatesDialog();
}

async function toggleFreeformMode() {
  if (!project) return;
  if (typeof closeMoreMenu === "function") closeMoreMenu();
  if (typeof recordCanvasUndo === "function") recordCanvasUndo();
  project.canvas.mode = isFreeform() ? "studio" : "freeform";
  render();
  if (typeof fitCanvas === "function") fitCanvas({ readableClamp: true });
  await saveCanvas();
}

function updateFanoutValidity() {
  const checked = [...$("fanout-models").querySelectorAll("input:checked")];
  const count = checked.length;
  $("fanout-count").textContent = count + " selected";
  const hasPrompt = $("fanout-prompt").value.trim().length > 0;
  $("fanout-create").disabled = count < 2 || count > 4 || !hasPrompt;
}

function renderFanoutModels() {
  const op = $("fanout-operation").value;
  const models = modelChoices[op] || [];
  const container = $("fanout-models");
  container.replaceChildren();
  if (!models.length) {
    container.append(element("p", "No models loaded for this operation."));
    updateFanoutValidity();
    return;
  }
  const defaultChecked = Math.min(3, models.length);
  models.forEach((model, index) => {
    const label = element("label", undefined, "fanout-model-option");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = model.id;
    box.checked = index < defaultChecked;
    box.onchange = () => {
      const checked = container.querySelectorAll("input:checked");
      if (checked.length > 4) box.checked = false;
      updateFanoutValidity();
    };
    label.append(box, document.createTextNode(model.label + " (" + model.id + ")"));
    container.append(label);
  });
  updateFanoutValidity();
}

function renderFanoutPresets() {
  const host = $("fanout-presets");
  if (!host) return;
  host.replaceChildren();
  const presets = window.PROMPT_PRESETS || [];
  for (const preset of presets) {
    const chip = element("button", preset.label, "preset-chip");
    chip.type = "button";
    chip.classList.toggle("active", $("fanout-prompt").value.trim() === preset.prompt.trim());
    chip.onclick = () => {
      $("fanout-prompt").value = preset.prompt;
      renderFanoutPresets();
      updateFanoutValidity();
    };
    host.append(chip);
  }
}

function openFanoutDialog(context) {
  if (!project) return;
  fanoutContext = context || { operation: "text_image", prompt: "", inputStage: "source", label: "Canvas" };
  $("fanout-source-info").textContent = "Source: " + (fanoutContext.label || "Canvas") +
    (fanoutContext.promptSource ? " · wired prompt" : "");
  const op = ["text_image", "sketch_render", "render"].includes(fanoutContext.operation)
    ? fanoutContext.operation : "text_image";
  $("fanout-operation").value = op;
  $("fanout-prompt").value = fanoutContext.prompt || "";
  $("fanout-compare").checked = true;
  renderFanoutPresets();
  renderFanoutModels();
  $("fanout-dialog").showModal();
}

async function createFanoutCards() {
  if (!project) return;
  const op = $("fanout-operation").value;
  const promptText = $("fanout-prompt").value.trim();
  const selectedModels = [...$("fanout-models").querySelectorAll("input:checked")].map(el => el.value);
  if (selectedModels.length < 2 || selectedModels.length > 4) {
    throw new Error("Choose between 2 and 4 models.");
  }
  if (!promptText) throw new Error("Enter a prompt for the fan-out.");

  const recipeIdByOp = { text_image: "text-image", sketch_render: "sketch-render", render: "reference" };
  const def = recipeDefinitions.find(r => r.id === recipeIdByOp[op]) ||
    recipeDefinitions.find(r => r.operation === op);
  if (!def) throw new Error("Recipe definition for " + op + " is unavailable.");

  if (typeof recordCanvasUndo === "function") recordCanvasUndo();
  project.canvas.recipes ||= [];

  const sourceEl = document.getElementById(fanoutContext?.sourceCardId || "source-card") || $("source-card");
  const colX = sourceEl ? sourceEl.offsetLeft + sourceEl.offsetWidth + 96 : 464;
  const startY = Math.max(48, sourceEl ? sourceEl.offsetTop - 80 : 48);
  const spawnedIds = [];

  selectedModels.forEach((endpoint, index) => {
    const id = "recipe-" + crypto.randomUUID();
    const item = {
      id,
      type: def.id,
      input: op === "text_image" ? "" : (fanoutContext?.inputStage || "source"),
      prompt: promptText,
      endpoint,
      position: { x: Math.round(colX), y: Math.round(startY + index * 380) },
    };
    if (fanoutContext?.promptSource) item.prompt_source = fanoutContext.promptSource;
    project.canvas.recipes.push(item);
    spawnedIds.push(id);
  });

  if ($("fanout-compare").checked) {
    const compareDef = recipeDefinitions.find(r => r.id === "compare" || r.operation === "compare");
    if (compareDef) {
      project.canvas.recipes.push({
        id: "recipe-" + crypto.randomUUID(),
        type: compareDef.id,
        input: "",
        inputs: spawnedIds.map(id => "recipe:" + id),
        prompt: "",
        position: { x: Math.round(colX + 360), y: Math.round(startY + 140) },
      });
    }
  }

  $("fanout-dialog").close();
  render();
  if (typeof tidyCanvas === "function") await tidyCanvas();
  else if (typeof fitCanvas === "function") { fitCanvas({ readableClamp: true }); await saveCanvas(); }
}

if ($("templates-open")) {
  $("templates-open").onclick = () => {
    if (typeof closeMoreMenu === "function") closeMoreMenu();
    renderTemplatesDialog();
    $("templates-dialog").showModal();
  };
}
if ($("templates-show-advanced")) $("templates-show-advanced").onchange = renderTemplatesDialog;
if ($("templates-close")) $("templates-close").onclick = () => $("templates-dialog").close();
if ($("freeform-toggle")) $("freeform-toggle").onclick = guarded(toggleFreeformMode);
if ($("fanout-close")) $("fanout-close").onclick = () => $("fanout-dialog").close();
if ($("fanout-cancel")) $("fanout-cancel").onclick = () => $("fanout-dialog").close();
if ($("fanout-operation")) $("fanout-operation").onchange = renderFanoutModels;
if ($("fanout-prompt")) $("fanout-prompt").oninput = updateFanoutValidity;
if ($("fanout-create")) $("fanout-create").onclick = guarded(createFanoutCards);
