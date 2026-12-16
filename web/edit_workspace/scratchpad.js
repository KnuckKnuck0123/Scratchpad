(() => {
  const canvas = $("scratch-canvas");
  const brush = canvas.getContext("2d");
  const surface = $("scratch-surface");
  const status = $("scratch-status");
  let database;
  let ready = false;
  let changing = false;
  let stroke;
  let ink = false;
  let erased = false;
  let cleared = null;
  let eraser = false;
  let pending = Promise.resolve();
  let revision = 0;

  function update() {
    $("scratch-empty").hidden = ink;
    $("scratch-clear").disabled = !ink || changing;
    $("scratch-restore").disabled = !cleared || changing;
    $("scratch-save").disabled = !ink || changing;
    $("scratch-render").disabled = !ink || changing;
    $("scratch-import").disabled = !ready || changing;
  }

  function png() {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not capture the sketch.")), "image/png");
    });
  }

  function openDraft() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("studio-canvas-scratchpad", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("drafts");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function readDraft() {
    return new Promise((resolve, reject) => {
      const request = database.transaction("drafts").objectStore("drafts").get("scratchpad");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function storeDraft(draft) {
    return new Promise((resolve, reject) => {
      const transaction = database.transaction("drafts", "readwrite");
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore("drafts").put(draft, "scratchpad");
    });
  }

  function persist() {
    update();
    if (!database) return;
    const version = ++revision;
    const image = ink ? png() : Promise.resolve(null);
    const recovery = cleared;
    pending = pending.then(async () => {
      await storeDraft({ image: await image, cleared: recovery });
      if (version === revision) status.textContent = "Draft kept in this Desktop profile.";
    }).catch(() => {
      if (version === revision) status.textContent = "Draft storage is unavailable. Save as Project to keep your work.";
    });
  }

  function resetPaper(width = 1024, height = 768) {
    canvas.width = width;
    canvas.height = height;
    $("scratch-sheet").style.setProperty("--paper-ratio", width / height);
  }

  async function place(blob, fit = false) {
    const image = await createImageBitmap(blob);
    try {
      const scale = fit ? Math.min(1, 1536 / Math.max(image.width, image.height)) : 1;
      resetPaper(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
      brush.drawImage(image, 0, 0, canvas.width, canvas.height);
      ink = true;
    } finally {
      image.close();
    }
  }

  function point(event) {
    const bounds = canvas.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) * canvas.width / bounds.width,
      y: (event.clientY - bounds.top) * canvas.height / bounds.height };
  }

  function paint(from, to) {
    brush.globalCompositeOperation = eraser ? "destination-out" : "source-over";
    brush.lineCap = "round";
    brush.strokeStyle = $("scratch-color").value;
    brush.lineWidth = Number($("scratch-size").value);
    brush.beginPath();
    brush.moveTo(from.x, from.y);
    brush.lineTo(to.x, to.y);
    brush.stroke();
    if (eraser) erased = true;
    else ink = true;
  }

  canvas.onpointerdown = (event) => {
    if (!ready || changing || stroke || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    const at = point(event);
    stroke = { id: event.pointerId, at };
    paint(at, { x: at.x + 0.01, y: at.y });
    update();
  };
  canvas.onpointermove = (event) => {
    if (stroke?.id !== event.pointerId) return;
    const at = point(event);
    paint(stroke.at, at);
    stroke.at = at;
  };
  function finishStroke(event) {
    if (stroke?.id !== event.pointerId) return;
    stroke = null;
    if (erased) {
      const pixels = brush.getImageData(0, 0, canvas.width, canvas.height).data;
      ink = pixels.some((value, index) => index % 4 === 3 && value !== 0);
      erased = false;
    }
    persist();
  }
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = finishStroke;

  for (const id of ["scratch-pen", "scratch-eraser"]) {
    $(id).onclick = () => {
      eraser = id === "scratch-eraser";
      $("scratch-pen").setAttribute("aria-pressed", String(!eraser));
      $("scratch-eraser").setAttribute("aria-pressed", String(eraser));
    };
  }

  const change = (action) => guarded(async (...args) => {
    if (!ready || changing || stroke) return;
    changing = true;
    $("error").hidden = true;
    update();
    try { await action(...args); }
    finally { changing = false; update(); }
  });
  const importImage = change(async (file) => {
    if (!file) return;
    if (file.size > 24 * 1024 * 1024) throw new Error("Choose an image under 24 MB.");
    const previous = ink ? await png() : null;
    await place(file, true);
    if (previous) cleared = previous;
    persist();
  });
  $("scratch-import").onclick = () => $("scratch-file").click();
  $("scratch-file").onchange = async () => {
    const file = $("scratch-file").files[0];
    $("scratch-file").value = "";
    await importImage(file);
  };
  $("scratchpad").ondragover = (event) => {
    event.preventDefault();
    surface.classList.add("drop-ready");
  };
  $("scratchpad").ondragleave = (event) => {
    if (!$("scratchpad").contains(event.relatedTarget)) surface.classList.remove("drop-ready");
  };
  $("scratchpad").ondrop = (event) => {
    event.preventDefault();
    surface.classList.remove("drop-ready");
    if (event.dataTransfer.files.length !== 1) {
      fail(new Error("Drop one local image at a time."));
      return;
    }
    importImage(event.dataTransfer.files[0]);
  };
  $("scratch-clear").onclick = change(async () => {
    cleared = await png();
    resetPaper();
    ink = false;
    persist();
  });
  $("scratch-restore").onclick = change(async () => {
    const previous = ink ? await png() : null;
    await place(cleared);
    cleared = previous;
    persist();
  });

  const saveDialog = $("scratch-save-dialog");
  let startMode = "";
  function openSave(mode = "") {
    startMode = mode;
    $("scratch-name").value = "";
    $("scratch-name").setCustomValidity("");
    $("scratch-save-title").textContent = mode === "sketch" ? "Save sketch for rendering" : "Save as Project";
    $("text-choice").hidden = mode !== "text";
    saveDialog.showModal();
  }
  $("scratch-save").onclick = () => openSave();
  $("scratch-render").onclick = () => openSave("sketch");
  $("text-start").onclick = () => openSave("text");
  $("scratch-cancel").onclick = () => saveDialog.close();
  $("scratch-name").oninput = () => $("scratch-name").setCustomValidity("");
  $("scratch-save-form").onsubmit = (event) => {
    event.preventDefault();
    saveSketch();
  };
  const saveSketch = change(async () => {
    const input = $("scratch-name");
    if (!input.value.trim()) {
      input.setCustomValidity("Enter a project name.");
      input.reportValidity();
      return;
    }
    $("scratch-create").disabled = $("scratch-cancel").disabled = true;
    const preventClose = (event) => event.preventDefault();
    saveDialog.addEventListener("cancel", preventClose);
    try {
      const textOnly = startMode === "text";
      const recipeId = textOnly ? $("text-recipe").value : startMode === "sketch" ? "sketch-render" : "";
      const definition = recipeDefinitions.find((item) => item.id === recipeId);
      if (recipeId && !definition) throw new Error("The recipe is still loading. Try again in a moment.");
      const request = { name: input.value.trim() };
      if (textOnly) request.start = "text";
      else {
        const background = document.createElement("canvas");
        background.width = canvas.width;
        background.height = canvas.height;
        const output = background.getContext("2d");
        output.fillStyle = "#fff";
        output.fillRect(0, 0, background.width, background.height);
        output.drawImage(canvas, 0, 0);
        request.image = background.toDataURL("image/png");
      }
      const saved = await api("create", request);
      saveDialog.close();
      await listProjects();
      await openProject(saved);
      if (definition) await addRecipe(definition);
    } catch (error) {
      saveDialog.close();
      throw error;
    } finally {
      $("scratch-create").disabled = $("scratch-cancel").disabled = false;
      saveDialog.removeEventListener("cancel", preventClose);
    }
  });

  const trash = $("trash-dialog");
  async function renderTrash() {
    const items = await api("trash");
    const list = $("trash-list");
    list.replaceChildren();
    $("trash-empty").hidden = items.length > 0;
    for (const item of items) {
      const row = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = item.name;
      const restore = document.createElement("button");
      restore.textContent = "Restore";
      restore.setAttribute("aria-label", "Restore " + item.name);
      restore.onclick = guarded(async () => {
        await api("restore", { id: item.id });
        await listProjects();
        await renderTrash();
        $("trash-close").focus();
      });
      row.append(name, restore);
      list.append(row);
    }
  }
  $("trash-open").onclick = guarded(async () => {
    await renderTrash();
    trash.showModal();
  });
  $("trash-close").onclick = () => trash.close();
  const confirmation = $("trash-confirm");
  $("trash-project").onclick = () => {
    $("trash-confirm-description").textContent = project.name + " can be restored with its saved stages from Trash.";
    confirmation.returnValue = "";
    confirmation.showModal();
  };
  confirmation.onclose = guarded(async () => {
    if (confirmation.returnValue !== "move") return;
    opening = true;
    controls();
    try {
      await saveMask();
      await saveCanvas();
      await api("trash", { id: project.id });
      project = null;
      showScratchpad(true);
      status.textContent = "Project moved to Trash.";
      await listProjects();
      $("trash-open").focus();
    } finally {
      opening = false;
      controls();
    }
  });

  (async () => {
    try {
      database = await openDraft();
      const draft = await readDraft();
      cleared = draft?.cleared || null;
      if (draft?.image) await place(draft.image);
    } catch {
      status.textContent = "Draft storage is unavailable. Save as Project to keep your work.";
    } finally {
      ready = true;
      update();
    }
  })();
})();
