(() => {
  const canvas = $("scratch-canvas");
  const brush = canvas.getContext("2d");
  const surface = $("scratch-surface");
  const status = $("scratch-status");
  const MAX_STROKE_HISTORY = 20;
  let database;
  let ready = false;
  let changing = false;
  let stroke;
  let ink = false;
  let erased = false;
  let cleared = null;
  let eraser = false;
  let strokeHistory = [];
  let pending = Promise.resolve();
  let revision = 0;

  function update() {
    $("scratch-empty").hidden = ink;
    $("scratch-clear").disabled = !ink || changing;
    $("scratch-restore").disabled = !cleared || changing;
    $("scratch-save").disabled = !ink || changing;
    $("scratch-render").disabled = !ink || changing;
    $("scratch-import").disabled = !ready || changing;
    if ($("scratch-undo")) $("scratch-undo").disabled = !ready || changing || strokeHistory.length === 0;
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

  function pushStrokeHistory() {
    const snapshot = {
      width: canvas.width,
      height: canvas.height,
      ink,
      imageData: ink ? brush.getImageData(0, 0, canvas.width, canvas.height) : null,
    };
    strokeHistory.push(snapshot);
    if (strokeHistory.length > MAX_STROKE_HISTORY) strokeHistory.shift();
  }

  function undoStroke() {
    if (!ready || changing || stroke || strokeHistory.length === 0) return;
    const prev = strokeHistory.pop();
    resetPaper(prev.width, prev.height);
    brush.clearRect(0, 0, canvas.width, canvas.height);
    if (prev.imageData) {
      brush.putImageData(prev.imageData, 0, 0);
      ink = true;
    } else {
      ink = false;
    }
    persist();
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
    return {
      x: (event.clientX - bounds.left) * canvas.width / bounds.width,
      y: (event.clientY - bounds.top) * canvas.height / bounds.height,
    };
  }

  function configureBrush() {
    brush.globalCompositeOperation = eraser ? "destination-out" : "source-over";
    brush.lineCap = "round";
    brush.lineJoin = "round";
    brush.strokeStyle = $("scratch-color").value;
    brush.lineWidth = Number($("scratch-size").value);
  }

  function paintDot(at) {
    configureBrush();
    brush.beginPath();
    brush.moveTo(at.x, at.y);
    brush.lineTo(at.x + 0.01, at.y);
    brush.stroke();
    if (eraser) erased = true;
    else ink = true;
  }

  function paintCurve(from, control, to) {
    configureBrush();
    brush.beginPath();
    brush.moveTo(from.x, from.y);
    brush.quadraticCurveTo(control.x, control.y, to.x, to.y);
    brush.stroke();
    if (eraser) erased = true;
    else ink = true;
  }

  canvas.onpointerdown = (event) => {
    if (!ready || changing || stroke || event.button !== 0) return;
    pushStrokeHistory();
    canvas.setPointerCapture(event.pointerId);
    const at = point(event);
    stroke = { id: event.pointerId, at, lastMid: at, moved: false };
    paintDot(at);
    update();
  };

  canvas.onpointermove = (event) => {
    if (stroke?.id !== event.pointerId) return;
    const at = point(event);
    const midX = (stroke.at.x + at.x) / 2;
    const midY = (stroke.at.y + at.y) / 2;
    paintCurve(stroke.lastMid, stroke.at, { x: midX, y: midY });
    stroke.at = at;
    stroke.lastMid = { x: midX, y: midY };
    stroke.moved = true;
  };

  function finishStroke(event) {
    if (stroke?.id !== event.pointerId) return;
    if (stroke.moved) {
      configureBrush();
      brush.beginPath();
      brush.moveTo(stroke.lastMid.x, stroke.lastMid.y);
      brush.lineTo(stroke.at.x, stroke.at.y);
      brush.stroke();
    }
    stroke = null;
    if (erased) {
      const pixels = brush.getImageData(0, 0, canvas.width, canvas.height).data;
      ink = pixels.some((value, index) => index % 4 === 3 && value !== 0);
      erased = false;
    }
    persist();
  }
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = finishStroke;

  function setTool(useEraser) {
    eraser = !!useEraser;
    $("scratch-pen").setAttribute("aria-pressed", String(!eraser));
    $("scratch-eraser").setAttribute("aria-pressed", String(eraser));
  }

  function adjustBrushSize(delta) {
    const slider = $("scratch-size");
    if (!slider) return;
    const min = Number(slider.min || 2);
    const max = Number(slider.max || 64);
    const current = Number(slider.value || 8);
    const next = Math.max(min, Math.min(max, current + delta));
    slider.value = String(next);
  }

  for (const id of ["scratch-pen", "scratch-eraser"]) {
    $(id).onclick = () => setTool(id === "scratch-eraser");
  }

  if ($("scratch-undo")) {
    $("scratch-undo").onclick = undoStroke;
  }

  if ($("scratch-grid")) {
    $("scratch-grid").onclick = () => {
      const sheet = $("scratch-sheet");
      const active = sheet.classList.toggle("drafting-grid");
      $("scratch-grid").setAttribute("aria-pressed", String(active));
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
    window.activeStarterSketch = null;
    if (file.size > 24 * 1024 * 1024) throw new Error("Choose an image under 24 MB.");
    pushStrokeHistory();
    const previous = ink ? await png() : null;
    await place(file, true);
    if (previous) cleared = previous;
    persist();
  });

  $("scratch-import").onclick = () => $("scratch-file").click();
  $("scratch-file").onchange = async () => {
    const file = $("scratch-file").files[0];
    $("scratch-file").value = "";
    window.activeStarterSketch = null;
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
  window.addEventListener("paste", (event) => {
    if ($("scratchpad").hidden || document.querySelector("dialog[open]")) return;
    const active = document.activeElement;
    if (active && (active.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName))) return;
    const items = event.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          status.textContent = "Pasted image onto scratchpad.";
          importImage(file);
        }
        break;
      }
    }
  });
  $("scratch-clear").onclick = change(async () => {
    pushStrokeHistory();
    cleared = await png();
    window.activeStarterSketch = null;
    resetPaper();
    ink = false;
    persist();
  });
  $("scratch-restore").onclick = change(async () => {
    pushStrokeHistory();
    const previous = ink ? await png() : null;
    await place(cleared);
    cleared = previous;
    persist();
  });

  window.addEventListener("keydown", (event) => {
    if ($("scratchpad").hidden || document.querySelector("dialog[open]")) return;
    const active = document.activeElement;
    const isTyping = active && (
      active.isContentEditable ||
      active.tagName === "TEXTAREA" ||
      active.tagName === "SELECT" ||
      (active.tagName === "INPUT" && !["range", "color", "checkbox", "radio", "button", "submit"].includes(active.type))
    );
    if (isTyping) return;

    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && key === "z") {
      event.preventDefault();
      undoStroke();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    if (key === "b") {
      event.preventDefault();
      setTool(false);
    } else if (key === "e") {
      event.preventDefault();
      setTool(true);
    } else if (event.key === "[" || event.key === "]") {
      event.preventDefault();
      adjustBrushSize(event.key === "]" ? 4 : -4);
    }
  });

  function exportWhiteBackedPng() {
    const background = document.createElement("canvas");
    background.width = canvas.width;
    background.height = canvas.height;
    const output = background.getContext("2d");
    output.fillStyle = "#fff";
    output.fillRect(0, 0, background.width, background.height);
    output.drawImage(canvas, 0, 0);
    return background.toDataURL("image/png");
  }
  window.scratchpadHasInk = () => ink;
  window.scratchpadImageDataUrl = exportWhiteBackedPng;

  window.loadPavilionSketchOnCanvas = change(async () => {
    pushStrokeHistory();
    const previous = ink ? await png() : null;
    resetPaper(1024, 768);
    brush.clearRect(0, 0, canvas.width, canvas.height);
    brush.globalCompositeOperation = "source-over";
    brush.lineCap = "round";
    brush.lineJoin = "round";

    const line = (x1, y1, x2, y2, color = "#1a1a1a", width = 2.5) => {
      brush.strokeStyle = color;
      brush.lineWidth = width;
      brush.beginPath();
      brush.moveTo(x1, y1);
      brush.lineTo(x2, y2);
      brush.stroke();
    };
    const poly = (pts, color = "#1a1a1a", width = 2.5) => {
      brush.strokeStyle = color;
      brush.lineWidth = width;
      brush.beginPath();
      brush.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) brush.lineTo(pts[i][0], pts[i][1]);
      brush.closePath();
      brush.stroke();
    };

    // Subtle light architectural construction extensions & horizon ticks
    line(24, 535, 1000, 526, "#cfcfcf", 0.9);
    line(82, 269, 938, 221, "#d4d4d4", 0.85);
    line(92, 297, 942, 252, "#d8d8d8", 0.8);
    line(225, 240, 225, 588, "#dcdcdc", 0.8);
    line(822, 206, 822, 578, "#dcdcdc", 0.8);

    // Distant terrain contour
    brush.strokeStyle = "#b5b5b5";
    brush.lineWidth = 1.1;
    brush.beginPath();
    brush.moveTo(32, 534);
    brush.quadraticCurveTo(180, 514, 310, 530);
    brush.moveTo(790, 525);
    brush.quadraticCurveTo(895, 505, 992, 522);
    brush.stroke();

    // Reflecting pool basin & perspective edges
    poly([[102, 560], [898, 558], [978, 720], [34, 720]], "#7a7a7a", 1.8);
    line(118, 566, 886, 564, "#b2b2b2", 1);

    // Water reflection silhouettes (inverted pavilion echo) + ripples
    for (const x of [225, 308, 524, 628, 730, 822]) {
      line(x, 576, x, 648, "#d4d4d4", 1.1);
    }
    line(150, 668, 868, 676, "#cfcfcf", 1.4);
    const ripples = [
      [140, 588, 320], [410, 590, 650], [720, 586, 875],
      [98, 614, 260], [340, 616, 570], [640, 612, 895],
      [170, 642, 430], [500, 644, 770],
      [120, 674, 390], [460, 676, 845],
      [205, 702, 515], [585, 700, 810],
    ];
    for (const [x1, y, x2] of ripples) {
      line(x1, y, x2, y, "#adadad", 1.15);
    }

    // Stepped terrace plinth
    poly([[192, 524], [802, 516], [834, 560], [160, 560]], "#1e1e1e", 2.2);
    line(174, 542, 818, 536, "#666", 1.25);

    // Core enclosed stone/concrete volume + fine architectural hatching
    poly([[278, 298], [472, 290], [472, 536], [278, 538]], "#181818", 2.75);
    line(336, 296, 336, 537, "#5e5e5e", 1.3);
    line(414, 293, 414, 536, "#5e5e5e", 1.3);
    for (let y = 312; y <= 524; y += 14) {
      line(284, y, 330, y - 6, "#bdbdbd", 0.85);
    }

    // Upper cantilevered flat roof slab with soffit thickness
    poly([[134, 266], [882, 224], [898, 254], [138, 294]], "#141414", 3.4);
    line(146, 286, 888, 246, "#555", 1.15);

    // Mid-level floating terrace canopy / mezzanine band
    poly([[170, 434], [836, 424], [842, 448], [170, 458]], "#1a1a1a", 2.5);
    line(176, 450, 836, 441, "#6d6d6d", 1.1);

    // Slender structural steel columns & glazing mullions
    for (const x of [225, 308, 524, 628, 730, 822]) {
      const topY = Math.round(288 - (x - 138) * 0.052);
      const botY = Math.round(528 - (x - 160) * 0.014);
      line(x, topY, x, botY, "#1a1a1a", 2.1);
    }
    for (const x of [576, 680, 776]) {
      const topY = Math.round(288 - (x - 138) * 0.052);
      const midY = Math.round(446 - (x - 170) * 0.014);
      line(x, topY, x, midY, "#8d8d8d", 1.05);
    }
    // Subtle glazing sheen diagonal strokes
    line(540, 326, 565, 301, "#b9b9b9", 0.95);
    line(548, 336, 578, 306, "#c6c6c6", 0.85);
    line(648, 316, 672, 292, "#b9b9b9", 0.95);

    // Minimalist architectural scale figure silhouette on terrace
    const fx = 584;
    const fy = 524;
    brush.fillStyle = "#1e1e1e";
    brush.beginPath();
    brush.ellipse(fx, fy - 52, 4, 4.8, 0, 0, Math.PI * 2);
    brush.fill();
    brush.beginPath();
    brush.moveTo(fx - 5, fy - 45);
    brush.lineTo(fx + 5, fy - 45);
    brush.lineTo(fx + 4, fy - 24);
    brush.lineTo(fx + 2.5, fy);
    brush.lineTo(fx + 0.5, fy);
    brush.lineTo(fx, fy - 21);
    brush.lineTo(fx - 1, fy);
    brush.lineTo(fx - 3.2, fy);
    brush.lineTo(fx - 4.5, fy - 24);
    brush.closePath();
    brush.fill();
    line(fx - 14, fy + 1, fx + 18, fy + 1, "#8f8f8f", 1.15);

    // Architectural foliage contours (left & right)
    brush.strokeStyle = "#626262";
    brush.lineWidth = 1.65;
    brush.beginPath();
    brush.ellipse(116, 352, 58, 64, -0.1, 0, Math.PI * 2);
    brush.stroke();
    brush.strokeStyle = "#9e9e9e";
    brush.lineWidth = 1.1;
    brush.beginPath();
    brush.arc(106, 344, 34, 0.4, Math.PI * 1.4);
    brush.stroke();
    line(116, 416, 116, 558, "#222", 2);
    line(116, 456, 94, 428, "#555", 1.2);
    line(116, 472, 138, 444, "#555", 1.2);

    brush.strokeStyle = "#626262";
    brush.lineWidth = 1.6;
    brush.beginPath();
    brush.ellipse(904, 396, 48, 52, 0.08, 0, Math.PI * 2);
    brush.stroke();
    line(904, 448, 904, 556, "#222", 2);
    line(904, 486, 886, 460, "#555", 1.2);

    ink = true;
    if (previous) cleared = previous;
    window.activeStarterSketch = {
      id: "pavilion",
      name: "Pavilion Sketch",
      prompt: "Architectural daylight render with natural timber, board-formed concrete, and soft reflections over a calm pool",
    };
    persist();
    status.textContent = "Pavilion sketch loaded. Draw edits, click Sketch to Render →, or pick a Starter template below.";
  });

  window.loadCrabDispenserSketchOnCanvas = change(async () => {
    pushStrokeHistory();
    const previous = ink ? await png() : null;
    resetPaper(1024, 768);
    brush.clearRect(0, 0, canvas.width, canvas.height);
    brush.globalCompositeOperation = "source-over";
    brush.lineCap = "round";
    brush.lineJoin = "round";

    // Subtle ruled notebook lines
    brush.strokeStyle = "#ededed";
    brush.lineWidth = 1;
    for (let y = 96; y <= 696; y += 36) {
      brush.beginPath();
      brush.moveTo(48, y);
      brush.lineTo(976, y);
      brush.stroke();
    }

    // Ground table shadow ticks
    brush.strokeStyle = "#b8b8b8";
    brush.lineWidth = 1.6;
    brush.beginPath();
    brush.moveTo(240, 622);
    brush.lineTo(790, 622);
    brush.stroke();

    // Main curved crab-shell tape dispenser body
    brush.strokeStyle = "#181818";
    brush.lineWidth = 3.2;
    brush.beginPath();
    brush.moveTo(286, 444);
    brush.quadraticCurveTo(320, 310, 492, 294);
    brush.quadraticCurveTo(548, 224, 594, 174);
    brush.quadraticCurveTo(612, 250, 588, 306);
    brush.quadraticCurveTo(712, 330, 742, 412);
    brush.quadraticCurveTo(754, 456, 704, 474);
    brush.quadraticCurveTo(682, 514, 608, 536);
    brush.lineTo(352, 536);
    brush.quadraticCurveTo(288, 520, 286, 444);
    brush.stroke();

    // Concentric tape roll hub & metallic core
    for (const [r, w, c] of [[86, 2.8, "#1c1c1c"], [68, 1.8, "#4a4a4a"], [44, 2.2, "#1c1c1c"], [20, 1.6, "#666666"]]) {
      brush.strokeStyle = c;
      brush.lineWidth = w;
      brush.beginPath();
      brush.arc(466, 424, r, 0, Math.PI * 2);
      brush.stroke();
    }

    // Snippy pincer nose & stainless serrated cutter teeth
    brush.strokeStyle = "#181818";
    brush.lineWidth = 2.6;
    brush.beginPath();
    brush.moveTo(646, 378);
    brush.quadraticCurveTo(748, 366, 768, 412);
    brush.lineTo(664, 420);
    brush.stroke();
    brush.beginPath();
    for (let x = 672; x <= 748; x += 12) {
      brush.moveTo(x, 418);
      brush.lineTo(x + 6, 434);
      brush.lineTo(x + 12, 418);
    }
    brush.stroke();

    // Tape strip peeling toward cutter
    brush.strokeStyle = "#555555";
    brush.lineWidth = 1.6;
    brush.beginPath();
    brush.moveTo(540, 382);
    brush.lineTo(694, 416);
    brush.stroke();

    // Three stubby crab feet
    brush.strokeStyle = "#181818";
    brush.lineWidth = 2.8;
    for (const fx of [366, 476, 594]) {
      brush.beginPath();
      brush.moveTo(fx, 536);
      brush.lineTo(fx - 12, 608);
      brush.lineTo(fx + 28, 608);
      brush.lineTo(fx + 36, 536);
      brush.stroke();
    }

    // Contour highlights
    brush.strokeStyle = "#888888";
    brush.lineWidth = 1.4;
    brush.beginPath();
    brush.moveTo(352, 344);
    brush.quadraticCurveTo(444, 308, 520, 316);
    brush.stroke();

    ink = true;
    if (previous) cleared = previous;
    window.activeStarterSketch = {
      id: "crab-dispenser",
      name: "Crab Tape Dispenser",
      prompt: "Industrial design studio product photograph of a playful desktop tape dispenser shaped like a crab, glossy teal anodized metal body, brushed brass tape hub, stainless serrated cutter, soft cyclorama lighting, crisp reflections",
    };
    persist();
    status.textContent = "Crab Tape Dispenser sketch loaded. Draw edits or click Sketch to Render →";
  });

  window.loadRobotToySketchOnCanvas = change(async () => {
    pushStrokeHistory();
    const previous = ink ? await png() : null;
    resetPaper(1024, 768);
    brush.clearRect(0, 0, canvas.width, canvas.height);
    brush.globalCompositeOperation = "source-over";
    brush.lineCap = "round";
    brush.lineJoin = "round";

    const roundRect = (x, y, w, h, r, color = "#181818", width = 3) => {
      brush.strokeStyle = color;
      brush.lineWidth = width;
      brush.beginPath();
      brush.roundRect(x, y, w, h, r);
      brush.stroke();
    };

    // Soft studio horizon & pedestal shadow
    brush.strokeStyle = "#d0d0d0";
    brush.lineWidth = 1.2;
    brush.beginPath();
    brush.moveTo(140, 616);
    brush.lineTo(884, 616);
    brush.stroke();
    brush.strokeStyle = "#9c9c9c";
    brush.lineWidth = 1.6;
    brush.beginPath();
    brush.ellipse(512, 634, 152, 18, 0, 0, Math.PI * 2);
    brush.stroke();

    // Antenna
    brush.strokeStyle = "#181818";
    brush.lineWidth = 2.8;
    brush.beginPath();
    brush.moveTo(512, 196);
    brush.quadraticCurveTo(512, 148, 534, 134);
    brush.stroke();
    brush.beginPath();
    brush.arc(542, 128, 12, 0, Math.PI * 2);
    brush.stroke();

    // Rounded CRT head + visor
    roundRect(392, 196, 240, 156, 36, "#181818", 3.2);
    roundRect(418, 224, 188, 96, 22, "#242424", 2.4);
    // Friendly visor eyes + smile arc
    for (const ex of [468, 556]) {
      brush.beginPath();
      brush.arc(ex, 266, 13, 0, Math.PI * 2);
      brush.stroke();
    }
    brush.beginPath();
    brush.arc(512, 286, 22, 0.25, Math.PI - 0.25);
    brush.stroke();
    // Ear bolts
    roundRect(368, 250, 24, 48, 8, "#181818", 2.6);
    roundRect(632, 250, 24, 48, 8, "#181818", 2.6);

    // Neck collar & torso
    roundRect(474, 352, 76, 22, 6, "#444444", 2.2);
    roundRect(408, 374, 208, 154, 28, "#181818", 3.2);
    // Chest control dial + badge
    roundRect(442, 408, 140, 74, 14, "#555555", 2);
    brush.strokeStyle = "#181818";
    brush.lineWidth = 2.2;
    brush.beginPath();
    brush.arc(482, 445, 18, 0, Math.PI * 2);
    brush.moveTo(520, 434);
    brush.lineTo(562, 434);
    brush.moveTo(520, 456);
    brush.lineTo(552, 456);
    brush.stroke();

    // Articulated arms & pinch hands
    roundRect(334, 396, 54, 108, 22, "#181818", 2.8);
    roundRect(636, 396, 54, 108, 22, "#181818", 2.8);
    brush.beginPath();
    brush.arc(361, 518, 16, 0.4, Math.PI * 2 - 0.4);
    brush.stroke();
    brush.beginPath();
    brush.arc(663, 518, 16, 0.4, Math.PI * 2 - 0.4);
    brush.stroke();

    // Chunky legs & boots
    roundRect(436, 528, 52, 60, 10, "#181818", 2.8);
    roundRect(536, 528, 52, 60, 10, "#181818", 2.8);
    roundRect(422, 584, 76, 44, 16, "#181818", 3.2);
    roundRect(526, 584, 76, 44, 16, "#181818", 3.2);

    ink = true;
    if (previous) cleared = previous;
    window.activeStarterSketch = {
      id: "robot-toy",
      name: "Retro Robot Toy",
      prompt: "Collectible designer vinyl desktop robot toy on a clean studio cyclorama, matte warm cream and coral accent finish, glossy dark visor, subtle chamfered seams, soft three-point product lighting, 3D-ready centered subject",
    };
    persist();
    status.textContent = "Retro Robot Toy sketch loaded. Draw edits or click Sketch to Render →";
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
  $("scratch-render").onclick = guarded(async () => {
    if (!ready || changing || !ink) return;
    const def = recipeDefinitions.find((item) => item.id === "sketch-render");
    const imgDef = recipeDefinitions.find((item) => item.id === "image-node");
    if (!def) throw new Error("The recipe is still loading. Try again in a moment.");
    changing = true;
    update();
    try {
      const starter = window.activeStarterSketch;
      const board = await api("live-board");
      await openProject(board);
      const imageUrl = exportWhiteBackedPng();
      const baseX = Math.max(48, Math.round((project.canvas?.recipes?.length || 0) * 32));
      const baseY = 120;
      let sketchInputRef = "source";
      if (imgDef) {
        const imgCard = {
          id: "recipe-" + crypto.randomUUID(),
          type: imgDef.id,
          title: starter?.name || "Sketch",
          input: "",
          prompt: "",
          position: { x: baseX, y: baseY },
        };
        project.canvas.recipes ||= [];
        project.canvas.recipes.push(imgCard);
        const res = await api("add-image", {
          id: project.id,
          image: imageUrl,
          name: (starter?.name || "Sketch") + ".png",
          recipe_id: imgCard.id,
        });
        if (typeof window.mergeServerProjectPreservingCanvas === "function") {
          window.mergeServerProjectPreservingCanvas(res.project);
        } else {
          project = res.project;
        }
        sketchInputRef = "recipe:" + imgCard.id;
      }
      const created = await addRecipe(def, null, { x: baseX + 390, y: baseY });
      if (created) {
        created.input = sketchInputRef;
        if (starter?.prompt) created.prompt = starter.prompt;
        project.canvas.hide_source = true;
        render();
        await saveCanvas();
        if (typeof fitCanvas === "function") fitCanvas({ readableClamp: false });
      }
    } finally {
      changing = false;
      update();
    }
  });
  $("text-start").onclick = guarded(async () => {
    if (typeof window.openLiveBoard === "function") {
      await window.openLiveBoard({ ensureCard: true });
      return;
    }
    const blankTpl = Array.isArray(workshopTemplates)
      ? workshopTemplates.find((tpl) => tpl.id === "blank-prompt")
      : null;
    if (blankTpl && typeof launchTemplate === "function") {
      await launchTemplate(blankTpl, { asNewProject: false });
      return;
    }
    openSave("text");
  });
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
      else request.image = exportWhiteBackedPng();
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
    if (typeof closeMoreMenu === "function") closeMoreMenu();
    if (typeof openProjectHub === "function") {
      await openProjectHub("trash");
      return;
    }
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
