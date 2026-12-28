(() => {
  const SVG_NS = "http://www.w3.org/2000/svg";

  const ICONS = {
    pen: [
      { tag: "path", d: "M12 20h9" },
      { tag: "path", d: "M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" },
    ],
    eraser: [
      { tag: "path", d: "M7 21h10" },
      { tag: "path", d: "M5.5 13.5 14 5a2.12 2.12 0 0 1 3 3l-8.5 8.5a2 2 0 0 1-2.8 0l-1.2-1.2a2 2 0 0 1 0-2.8Z" },
      { tag: "path", d: "M11 8l5 5" },
    ],
    undo: [
      { tag: "path", d: "M9 14 4 9l5-5" },
      { tag: "path", d: "M4 9h10.5a5.5 5.5 0 0 1 0 11H11" },
    ],
    redo: [
      { tag: "path", d: "M15 14l5-5-5-5" },
      { tag: "path", d: "M20 9H9.5a5.5 5.5 0 0 0 0 11H13" },
    ],
    grid: [
      { tag: "rect", x: 3, y: 3, width: 18, height: 18, rx: 2 },
      { tag: "path", d: "M3 9h18" },
      { tag: "path", d: "M3 15h18" },
      { tag: "path", d: "M9 3v18" },
      { tag: "path", d: "M15 3v18" },
    ],
    image: [
      { tag: "rect", x: 3, y: 3, width: 18, height: 18, rx: 2 },
      { tag: "circle", cx: 8.5, cy: 8.5, r: 1.5 },
      { tag: "path", d: "m21 15-5-5L5 21" },
    ],
    sparkles: [
      { tag: "path", d: "M12 3l1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7Z" },
      { tag: "path", d: "M19 15l.85 2.15L22 18l-2.15.85L19 21l-.85-2.15L16 18l2.15-.85Z" },
      { tag: "path", d: "M5 17l.6 1.4L7 19l-1.4.6L5 21l-.6-1.4L3 19l1.4-.6Z" },
    ],
    plus: [
      { tag: "path", d: "M12 5v14" },
      { tag: "path", d: "M5 12h14" },
    ],
    layers: [
      { tag: "path", d: "m12 3 9 4.5-9 4.5-9-4.5L12 3Z" },
      { tag: "path", d: "m3 12 9 4.5 9-4.5" },
      { tag: "path", d: "m3 16.5 9 4.5 9-4.5" },
    ],
    settings: [
      { tag: "circle", cx: 12, cy: 12, r: 3 },
      { tag: "path", d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" },
    ],
    more: [
      { tag: "circle", cx: 5, cy: 12, r: 1.25, fill: "currentColor" },
      { tag: "circle", cx: 12, cy: 12, r: 1.25, fill: "currentColor" },
      { tag: "circle", cx: 19, cy: 12, r: 1.25, fill: "currentColor" },
    ],
    fit: [
      { tag: "path", d: "M4 8V5a1 1 0 0 1 1-1h3" },
      { tag: "path", d: "M16 4h3a1 1 0 0 1 1 1v3" },
      { tag: "path", d: "M20 16v3a1 1 0 0 1-1 1h-3" },
      { tag: "path", d: "M8 20H5a1 1 0 0 1-1-1v-3" },
      { tag: "rect", x: 8, y: 8, width: 8, height: 8, rx: 1 },
    ],
    minus: [
      { tag: "path", d: "M5 12h14" },
    ],
    tidy: [
      { tag: "rect", x: 3, y: 4, width: 6, height: 6, rx: 1 },
      { tag: "rect", x: 15, y: 4, width: 6, height: 5, rx: 1 },
      { tag: "rect", x: 15, y: 14, width: 6, height: 6, rx: 1 },
      { tag: "path", d: "M9 7h6" },
      { tag: "path", d: "M12 7v10h3" },
    ],
    columns: [
      { tag: "rect", x: 3, y: 4, width: 18, height: 16, rx: 2 },
      { tag: "path", d: "M12 4v16" },
    ],
    sliders: [
      { tag: "path", d: "M4 6h3" },
      { tag: "path", d: "M11 6h9" },
      { tag: "circle", cx: 9, cy: 6, r: 2 },
      { tag: "path", d: "M4 12h9" },
      { tag: "path", d: "M17 12h3" },
      { tag: "circle", cx: 15, cy: 12, r: 2 },
      { tag: "path", d: "M4 18h4" },
      { tag: "path", d: "M12 18h8" },
      { tag: "circle", cx: 10, cy: 18, r: 2 },
    ],
    mask: [
      { tag: "rect", x: 3, y: 3, width: 18, height: 18, rx: 2 },
      { tag: "circle", cx: 12, cy: 12, r: 4.5, "stroke-dasharray": "2.5 2" },
    ],
    send: [
      { tag: "path", d: "M22 2 11 13" },
      { tag: "path", d: "M22 2 15 22l-4-9-9-4Z" },
    ],
    copy: [
      { tag: "rect", x: 9, y: 9, width: 11, height: 11, rx: 2 },
      { tag: "path", d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" },
    ],
    clipboard: [
      { tag: "rect", x: 8, y: 2, width: 8, height: 4, rx: 1 },
      { tag: "path", d: "M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" },
    ],
    trash: [
      { tag: "path", d: "M3 6h18" },
      { tag: "path", d: "M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" },
      { tag: "path", d: "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" },
      { tag: "path", d: "M10 11v6" },
      { tag: "path", d: "M14 11v6" },
    ],
    download: [
      { tag: "path", d: "M12 3v12" },
      { tag: "path", d: "m7 10 5 5 5-5" },
      { tag: "path", d: "M4 19h16" },
    ],
    expand: [
      { tag: "path", d: "M15 3h6v6" },
      { tag: "path", d: "M9 21H3v-6" },
      { tag: "path", d: "M21 3l-7 7" },
      { tag: "path", d: "M3 21l7-7" },
    ],
    box: [
      { tag: "path", d: "M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" },
      { tag: "path", d: "m3.3 7 8.7 5 8.7-5" },
      { tag: "path", d: "M12 22V12" },
    ],
    video: [
      { tag: "rect", x: 2, y: 6, width: 14, height: 12, rx: 2 },
      { tag: "path", d: "m22 8-6 4 6 4V8Z" },
    ],
    comfy: [
      { tag: "circle", cx: 6, cy: 12, r: 2.5 },
      { tag: "circle", cx: 18, cy: 7, r: 2.5 },
      { tag: "circle", cx: 18, cy: 17, r: 2.5 },
      { tag: "path", d: "M8.3 10.9 15.7 7.9" },
      { tag: "path", d: "M8.3 13.1 15.7 16.1" },
    ],
    close: [
      { tag: "path", d: "M18 6 6 18" },
      { tag: "path", d: "M6 6l12 12" },
    ],
    chevron: [
      { tag: "path", d: "m6 9 6 6 6-6" },
    ],
    search: [
      { tag: "circle", cx: 11, cy: 11, r: 7 },
      { tag: "path", d: "m21 21-4.35-4.35" },
    ],
    check: [
      { tag: "path", d: "m5 12 5 5L20 7" },
    ],
    edit: [
      { tag: "path", d: "M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" },
      { tag: "path", d: "M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4Z" },
    ],
    "zoom-in": [
      { tag: "circle", cx: 11, cy: 11, r: 7 },
      { tag: "path", d: "m21 21-4.35-4.35" },
      { tag: "path", d: "M11 8v6" },
      { tag: "path", d: "M8 11h6" },
    ],
    "arrow-right": [
      { tag: "path", d: "M5 12h14" },
      { tag: "path", d: "m13 6 6 6-6 6" },
    ],
    refresh: [
      { tag: "path", d: "M21 12a9 9 0 1 1-2.64-6.36" },
      { tag: "path", d: "M21 3v6h-6" },
    ],
    dice: [
      { tag: "rect", x: 3, y: 3, width: 18, height: 18, rx: 2 },
      { tag: "circle", cx: 8.5, cy: 8.5, r: 0.85, fill: "currentColor" },
      { tag: "circle", cx: 15.5, cy: 8.5, r: 0.85, fill: "currentColor" },
      { tag: "circle", cx: 12, cy: 12, r: 0.85, fill: "currentColor" },
      { tag: "circle", cx: 8.5, cy: 15.5, r: 0.85, fill: "currentColor" },
      { tag: "circle", cx: 15.5, cy: 15.5, r: 0.85, fill: "currentColor" },
    ],
    bookmark: [
      { tag: "path", d: "m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16Z" },
    ],
    upload: [
      { tag: "path", d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" },
      { tag: "path", d: "m17 8-5-5-5 5" },
      { tag: "path", d: "M12 3v12" },
    ],
    play: [
      { tag: "polygon", points: "6 4 20 12 6 20 6 4", fill: "currentColor", stroke: "currentColor" },
    ],
    pause: [
      { tag: "rect", x: 6, y: 4, width: 4, height: 16, rx: 1, fill: "currentColor" },
      { tag: "rect", x: 14, y: 4, width: 4, height: 16, rx: 1, fill: "currentColor" },
    ],
    volume: [
      { tag: "polygon", points: "11 5 6 9 2 9 2 15 6 15 11 19 11 5" },
      { tag: "path", d: "M15.54 8.46a5 5 0 0 1 0 7.07" },
      { tag: "path", d: "M19.07 4.93a10 10 0 0 1 0 14.14" },
    ],
    mute: [
      { tag: "polygon", points: "11 5 6 9 2 9 2 15 6 15 11 19 11 5" },
      { tag: "line", x1: 22, y1: 9, x2: 16, y2: 15 },
      { tag: "line", x1: 16, y1: 9, x2: 22, y2: 15 },
    ],
    eye: [
      { tag: "path", d: "M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z" },
      { tag: "circle", cx: 12, cy: 12, r: 3 },
    ],
    sun: [
      { tag: "circle", cx: 12, cy: 12, r: 4 },
      { tag: "path", d: "M12 2v2" },
      { tag: "path", d: "M12 20v2" },
      { tag: "path", d: "m4.93 4.93 1.41 1.41" },
      { tag: "path", d: "m17.66 17.66 1.41 1.41" },
      { tag: "path", d: "M2 12h2" },
      { tag: "path", d: "M20 12h2" },
      { tag: "path", d: "m6.34 17.66-1.41 1.41" },
      { tag: "path", d: "m19.07 4.93-1.41 1.41" },
    ],
    moon: [
      { tag: "path", d: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" },
    ],
    crop: [
      { tag: "path", d: "M6 2v14a2 2 0 0 0 2 2h14" },
      { tag: "path", d: "M18 22V8a2 2 0 0 0-2-2H2" },
    ],
    sticky: [
      { tag: "path", d: "M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z" },
      { tag: "path", d: "M15 3v6h6" },
    ],
    frame: [
      { tag: "rect", x: 3, y: 3, width: 18, height: 18, rx: 2, "stroke-dasharray": "4 3" },
      { tag: "path", d: "M7 7h5" },
    ],
    pointer: [
      { tag: "path", d: "m4 4 7 16 2.5-6.5L20 11 4 4Z" },
    ],
    hand: [
      { tag: "path", d: "M18 11V6a2 2 0 0 0-4 0v4" },
      { tag: "path", d: "M14 10V4a2 2 0 0 0-4 0v6" },
      { tag: "path", d: "M10 10.5V6a2 2 0 0 0-4 0v8" },
      { tag: "path", d: "M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" },
    ],
    maximize2: [
      { tag: "path", d: "M15 3h6v6" },
      { tag: "path", d: "M9 21H3v-6" },
      { tag: "path", d: "m21 3-7 7" },
      { tag: "path", d: "m3 21 7-7" },
    ],
    minimize2: [
      { tag: "path", d: "M4 14h6v6" },
      { tag: "path", d: "M20 10h-6V4" },
      { tag: "path", d: "m14 10 7-7" },
      { tag: "path", d: "m3 21 7-7" },
    ],
    wipe: [
      { tag: "rect", x: 3, y: 4, width: 18, height: 16, rx: 2 },
      { tag: "path", d: "M12 2v20" },
      { tag: "path", d: "m9 12-2 2 2 2" },
      { tag: "path", d: "m15 12 2 2-2 2" },
    ],
  };

  function uiIcon(name, size = 14) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.75");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "ui-icon");

    const shapes = ICONS[name] || ICONS.sparkles;
    for (const shape of shapes) {
      const node = document.createElementNS(SVG_NS, shape.tag);
      for (const [attr, value] of Object.entries(shape)) {
        if (attr !== "tag") node.setAttribute(attr, String(value));
      }
      svg.appendChild(node);
    }
    return svg;
  }

  function uiIconHtml(name, size = 14) {
    return uiIcon(name, size).outerHTML;
  }

  function templateDiagramSvg(templateId) {
    const head = '<svg class="template-diagram" viewBox="0 0 120 26" width="120" height="26" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
    const tail = "</svg>";

    if (templateId === "sketch-multimodel") {
      return head +
        '<path d="M22 13 C34 13, 34 5, 48 5" opacity="0.65"/>' +
        '<path d="M22 13 L48 13" opacity="0.65"/>' +
        '<path d="M22 13 C34 13, 34 21, 48 21" opacity="0.65"/>' +
        '<path d="M68 5 C82 5, 82 13, 96 13" opacity="0.65"/>' +
        '<path d="M68 13 L96 13" opacity="0.65"/>' +
        '<path d="M68 21 C82 21, 82 13, 96 13" opacity="0.65"/>' +
        '<rect x="4" y="8" width="18" height="10" rx="2"/>' +
        '<rect x="48" y="2" width="20" height="6" rx="1.5"/>' +
        '<rect x="48" y="10" width="20" height="6" rx="1.5"/>' +
        '<rect x="48" y="18" width="20" height="6" rx="1.5"/>' +
        '<rect x="96" y="8" width="20" height="10" rx="2"/>' +
        tail;
    }

    if (templateId === "concept-to-3d-video") {
      return head +
        '<path d="M22 13 C35 13, 35 7, 48 7" opacity="0.65"/>' +
        '<path d="M22 13 C35 13, 35 19, 48 19" opacity="0.65"/>' +
        '<path d="M70 7 C83 7, 83 13, 96 13" opacity="0.65"/>' +
        '<path d="M70 19 C83 19, 83 13, 96 13" opacity="0.65"/>' +
        '<rect x="4" y="8" width="18" height="10" rx="2"/>' +
        '<rect x="48" y="3" width="22" height="8" rx="1.8"/>' +
        '<rect x="48" y="15" width="22" height="8" rx="1.8"/>' +
        '<rect x="96" y="8" width="20" height="10" rx="2"/>' +
        tail;
    }

    if (templateId === "material-study") {
      return head +
        '<path d="M26 13 L48 13" opacity="0.65"/>' +
        '<path d="M72 13 L94 13" opacity="0.65"/>' +
        '<rect x="4" y="7" width="22" height="12" rx="2"/>' +
        '<rect x="48" y="7" width="24" height="12" rx="2"/>' +
        '<rect x="94" y="7" width="22" height="12" rx="2"/>' +
        tail;
    }

    if (templateId === "generate-from-scratch") {
      return head +
        '<path d="M24 13 C35 13, 35 5, 48 5" opacity="0.65"/>' +
        '<path d="M24 13 L48 13" opacity="0.65"/>' +
        '<path d="M24 13 C35 13, 35 21, 48 21" opacity="0.65"/>' +
        '<path d="M68 5 C82 5, 82 13, 96 13" opacity="0.65"/>' +
        '<path d="M68 13 L96 13" opacity="0.65"/>' +
        '<path d="M68 21 C82 21, 82 13, 96 13" opacity="0.65"/>' +
        '<rect x="4" y="7" width="20" height="12" rx="2"/>' +
        '<path d="M8 11h12" opacity="0.6"/>' +
        '<path d="M8 15h8" opacity="0.6"/>' +
        '<rect x="48" y="2" width="20" height="6" rx="1.5"/>' +
        '<rect x="48" y="10" width="20" height="6" rx="1.5"/>' +
        '<rect x="48" y="18" width="20" height="6" rx="1.5"/>' +
        '<rect x="96" y="7" width="20" height="12" rx="2"/>' +
        '<path d="M106 7v12" opacity="0.55"/>' +
        tail;
    }

    if (templateId === "photo-image-edit") {
      return head +
        '<path d="M22 13 C35 13, 35 7, 48 7" opacity="0.65"/>' +
        '<path d="M22 13 C35 13, 35 19, 48 19" opacity="0.65"/>' +
        '<path d="M70 7 C83 7, 83 13, 96 13" opacity="0.65"/>' +
        '<path d="M70 19 C83 19, 83 13, 96 13" opacity="0.65"/>' +
        '<rect x="4" y="7" width="18" height="12" rx="2"/>' +
        '<circle cx="9" cy="11" r="1.1" opacity="0.65"/>' +
        '<path d="M6.5 17l3.5-3.5 2.5 2 2-1.5 5 3" opacity="0.55"/>' +
        '<rect x="48" y="3" width="22" height="8" rx="1.8"/>' +
        '<rect x="48" y="15" width="22" height="8" rx="1.8"/>' +
        '<rect x="96" y="7" width="20" height="12" rx="2"/>' +
        '<path d="M106 7v12" opacity="0.55"/>' +
        tail;
    }

    if (templateId === "day-dusk-night") {
      return head +
        '<path d="M22 13 C34 13, 34 5, 48 5" opacity="0.65"/>' +
        '<path d="M22 13 L48 13" opacity="0.65"/>' +
        '<path d="M22 13 C34 13, 34 21, 48 21" opacity="0.65"/>' +
        '<path d="M68 5 C82 5, 82 13, 96 13" opacity="0.65"/>' +
        '<path d="M68 13 L96 13" opacity="0.65"/>' +
        '<path d="M68 21 C82 21, 82 13, 96 13" opacity="0.65"/>' +
        '<rect x="4" y="8" width="18" height="10" rx="2"/>' +
        '<rect x="48" y="2" width="20" height="6" rx="1.5"/>' +
        '<circle cx="53" cy="5" r="0.9" fill="currentColor" opacity="0.7"/>' +
        '<rect x="48" y="10" width="20" height="6" rx="1.5"/>' +
        '<path d="M51 13h14" opacity="0.5"/>' +
        '<rect x="48" y="18" width="20" height="6" rx="1.5"/>' +
        '<circle cx="63" cy="21" r="0.9" opacity="0.7"/>' +
        '<rect x="96" y="8" width="20" height="10" rx="2"/>' +
        '<path d="M102.5 8v10M109.5 8v10" opacity="0.45"/>' +
        tail;
    }

    if (templateId === "moodboard-style-transfer") {
      return head +
        '<path d="M24 7 C36 7, 36 13, 48 13" opacity="0.65"/>' +
        '<path d="M24 19 C36 19, 36 13, 48 13" opacity="0.65"/>' +
        '<path d="M72 13 L94 13" opacity="0.65"/>' +
        '<rect x="4" y="3" width="20" height="8" rx="1.8"/>' +
        '<rect x="4" y="15" width="20" height="8" rx="1.8"/>' +
        '<rect x="48" y="7" width="24" height="12" rx="2"/>' +
        '<rect x="94" y="5" width="22" height="16" rx="2"/>' +
        '<path d="M108 9h4v4M112 9l-5 5" opacity="0.6"/>' +
        tail;
    }

    if (templateId === "render-passes-pack") {
      return head +
        '<path d="M22 13 C34 13, 34 5, 48 5" opacity="0.65"/>' +
        '<path d="M22 13 L48 13" opacity="0.65"/>' +
        '<path d="M22 13 C34 13, 34 21, 48 21" opacity="0.65"/>' +
        '<path d="M68 5 C82 5, 82 13, 96 13" opacity="0.65"/>' +
        '<path d="M68 13 L96 13" opacity="0.65"/>' +
        '<path d="M68 21 C82 21, 82 13, 96 13" opacity="0.65"/>' +
        '<rect x="4" y="8" width="18" height="10" rx="2"/>' +
        '<rect x="48" y="2" width="20" height="6" rx="1.5"/>' +
        '<path d="M52 5h12" opacity="0.55"/>' +
        '<rect x="48" y="10" width="20" height="6" rx="1.5"/>' +
        '<circle cx="58" cy="13" r="1.1" opacity="0.6"/>' +
        '<rect x="48" y="18" width="20" height="6" rx="1.5"/>' +
        '<rect x="52" y="19.5" width="4" height="3" rx="0.5" opacity="0.55"/>' +
        '<rect x="58" y="19.5" width="6" height="3" rx="0.5" opacity="0.55"/>' +
        '<rect x="96" y="7" width="20" height="12" rx="2"/>' +
        '<path d="M102.5 7v12M109.5 7v12" opacity="0.45"/>' +
        tail;
    }

    if (templateId === "pbr-material-studio") {
      return head +
        '<path d="M30 6.5 L86 6.5" opacity="0.65"/>' +
        '<path d="M30 19.5 L86 19.5" opacity="0.65"/>' +
        '<rect x="6" y="2" width="24" height="9" rx="1.8"/>' +
        '<circle cx="11" cy="5.2" r="0.9" opacity="0.65"/>' +
        '<path d="M9 9.5l3.5-2.8 2.5 1.7 2-1.2 4 2.3" opacity="0.55"/>' +
        '<rect x="6" y="15" width="24" height="9" rx="1.8"/>' +
        '<path d="M10 18.2h16M10 20.8h11" opacity="0.6"/>' +
        '<rect x="86" y="2" width="28" height="9" rx="1.8"/>' +
        '<path d="M100 2v9M86 6.5h28" opacity="0.55"/>' +
        '<rect x="86" y="15" width="28" height="9" rx="1.8"/>' +
        '<path d="M100 15v9M86 19.5h28" opacity="0.55"/>' +
        tail;
    }

    if (templateId === "blank-prompt") {
      return head +
        '<rect x="14" y="5" width="44" height="16" rx="2.5"/>' +
        '<path d="M21 10.5h22M21 15h14" opacity="0.72"/>' +
        '<path d="M58 13 H86" stroke-dasharray="3 3" opacity="0.65"/>' +
        '<circle cx="94" cy="13" r="6" opacity="0.72"/>' +
        '<path d="M94 10v6M91 13h6" opacity="0.85"/>' +
        tail;
    }

    if (templateId === "blank-freeform") {
      return head +
        '<rect x="10" y="7" width="24" height="12" rx="2"/>' +
        '<circle cx="37" cy="13" r="2" fill="currentColor"/>' +
        '<path d="M39 13 H78" stroke-dasharray="3 3" opacity="0.65"/>' +
        tail;
    }

    return head +
      '<path d="M32 13 L86 13" opacity="0.65"/>' +
      '<rect x="8" y="7" width="24" height="12" rx="2"/>' +
      '<rect x="86" y="7" width="26" height="12" rx="2"/>' +
      tail;
  }

  window.uiIcon = uiIcon;
  window.uiIconHtml = uiIconHtml;
  window.templateDiagramSvg = templateDiagramSvg;
})();
