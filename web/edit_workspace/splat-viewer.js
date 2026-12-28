/* Zero-dependency offline WebGL2 Gaussian Splat (.ply) viewer with Snapshot export. */

const SH_C0 = 0.28209479177387814;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function sigmoid(x) {
  return 1 / (1 + Math.exp(-clamp(x, -12, 12)));
}

function typeReader(typeName) {
  switch (typeName) {
    case "float":
    case "float32":
      return { size: 4, read: (dv, o) => dv.getFloat32(o, true) };
    case "double":
    case "float64":
      return { size: 8, read: (dv, o) => dv.getFloat64(o, true) };
    case "uchar":
    case "uint8":
      return { size: 1, read: (dv, o) => dv.getUint8(o) };
    case "char":
    case "int8":
      return { size: 1, read: (dv, o) => dv.getInt8(o) };
    case "ushort":
    case "uint16":
      return { size: 2, read: (dv, o) => dv.getUint16(o, true) };
    case "short":
    case "int16":
      return { size: 2, read: (dv, o) => dv.getInt16(o, true) };
    case "uint":
    case "uint32":
      return { size: 4, read: (dv, o) => dv.getUint32(o, true) };
    case "int":
    case "int32":
      return { size: 4, read: (dv, o) => dv.getInt32(o, true) };
    default:
      throw new Error(`Unsupported PLY property type: ${typeName}`);
  }
}

export function parseSplatPly(buffer) {
  const bytes = new Uint8Array(buffer);
  const probeLen = Math.min(bytes.length, 65536);
  const headText = new TextDecoder("ascii").decode(bytes.subarray(0, probeLen));
  const endMarker = "end_header";
  const markerIdx = headText.indexOf(endMarker);
  if (markerIdx < 0) throw new Error("Missing PLY end_header.");
  let dataStart = markerIdx + endMarker.length;
  if (bytes[dataStart] === 13 && bytes[dataStart + 1] === 10) dataStart += 2;
  else if (bytes[dataStart] === 10 || bytes[dataStart] === 13) dataStart += 1;

  const lines = headText.slice(0, markerIdx).split(/\r?\n/);
  if (!lines.length || lines[0].trim() !== "ply") throw new Error("Not a valid PLY file.");

  let format = "";
  let vertexCount = 0;
  let inVertex = false;
  const props = [];
  let stride = 0;

  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].trim().split(/\s+/);
    if (!parts.length || parts[0] === "comment") continue;
    if (parts[0] === "format") {
      format = parts[1];
    } else if (parts[0] === "element") {
      inVertex = parts[1] === "vertex";
      if (inVertex) vertexCount = parseInt(parts[2], 10) || 0;
    } else if (parts[0] === "property" && inVertex) {
      if (parts[1] === "list") throw new Error("Unsupported list property on vertex element.");
      const reader = typeReader(parts[1]);
      props.push({ name: parts[2], offset: stride, reader });
      stride += reader.size;
    }
  }

  if (vertexCount <= 0) throw new Error("PLY file contains no Gaussian splats.");
  if (format !== "binary_little_endian" && format !== "ascii") {
    throw new Error(`Unsupported PLY format: ${format}`);
  }

  const propByName = new Map(props.map((p, idx) => [p.name, { ...p, index: idx }]));
  const px = propByName.get("x"), py = propByName.get("y"), pz = propByName.get("z");
  if (!px || !py || !pz) throw new Error("PLY vertices lack x/y/z coordinates.");

  const fdc0 = propByName.get("f_dc_0"), fdc1 = propByName.get("f_dc_1"), fdc2 = propByName.get("f_dc_2");
  const cr = propByName.get("red"), cg = propByName.get("green"), cb = propByName.get("blue");
  const op = propByName.get("opacity");
  const s0 = propByName.get("scale_0"), s1 = propByName.get("scale_1"), s2 = propByName.get("scale_2");

  const maxSplats = 300000;
  const step = vertexCount > maxSplats ? Math.ceil(vertexCount / maxSplats) : 1;
  const count = Math.ceil(vertexCount / step);

  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 4);
  const scales = new Float32Array(count);

  const xs = new Float32Array(Math.min(count, 16384));
  const ys = new Float32Array(xs.length);
  const zs = new Float32Array(xs.length);
  const statStride = Math.max(1, Math.floor(count / xs.length));
  let statIdx = 0;

  if (format === "binary_little_endian") {
    if (dataStart + vertexCount * stride > bytes.byteLength) {
      throw new Error("Truncated binary PLY payload.");
    }
    const dv = new DataView(buffer, dataStart);
    for (let out = 0, src = 0; out < count; out++, src += step) {
      const base = src * stride;
      const x = px.reader.read(dv, base + px.offset);
      const y = -py.reader.read(dv, base + py.offset);
      const z = -pz.reader.read(dv, base + pz.offset);
      positions[out * 3] = x;
      positions[out * 3 + 1] = y;
      positions[out * 3 + 2] = z;

      if (out % statStride === 0 && statIdx < xs.length && Number.isFinite(x + y + z)) {
        xs[statIdx] = x; ys[statIdx] = y; zs[statIdx] = z;
        statIdx++;
      }

      if (fdc0 && fdc1 && fdc2) {
        colors[out * 4] = clamp(0.5 + SH_C0 * fdc0.reader.read(dv, base + fdc0.offset), 0, 1);
        colors[out * 4 + 1] = clamp(0.5 + SH_C0 * fdc1.reader.read(dv, base + fdc1.offset), 0, 1);
        colors[out * 4 + 2] = clamp(0.5 + SH_C0 * fdc2.reader.read(dv, base + fdc2.offset), 0, 1);
      } else if (cr && cg && cb) {
        const div = cr.size === 1 ? 255 : 1;
        colors[out * 4] = clamp(cr.reader.read(dv, base + cr.offset) / div, 0, 1);
        colors[out * 4 + 1] = clamp(cg.reader.read(dv, base + cg.offset) / div, 0, 1);
        colors[out * 4 + 2] = clamp(cb.reader.read(dv, base + cb.offset) / div, 0, 1);
      } else {
        colors[out * 4] = 0.85; colors[out * 4 + 1] = 0.86; colors[out * 4 + 2] = 0.88;
      }
      colors[out * 4 + 3] = op ? sigmoid(op.reader.read(dv, base + op.offset)) : 0.9;

      if (s0 && s1 && s2) {
        const a = Math.exp(clamp(s0.reader.read(dv, base + s0.offset), -12, 4));
        const b = Math.exp(clamp(s1.reader.read(dv, base + s1.offset), -12, 4));
        const c = Math.exp(clamp(s2.reader.read(dv, base + s2.offset), -12, 4));
        scales[out] = clamp((a + b + c) / 3, 0.001, 1.5);
      } else {
        scales[out] = 0.012;
      }
    }
  } else {
    const bodyText = new TextDecoder("ascii").decode(bytes.subarray(dataStart));
    const rows = bodyText.trim().split(/\r?\n/);
    for (let out = 0, src = 0; out < count && src < rows.length; out++, src += step) {
      const vals = rows[src].trim().split(/\s+/).map(Number);
      const x = vals[px.index] || 0;
      const y = -(vals[py.index] || 0);
      const z = -(vals[pz.index] || 0);
      positions[out * 3] = x;
      positions[out * 3 + 1] = y;
      positions[out * 3 + 2] = z;

      if (out % statStride === 0 && statIdx < xs.length && Number.isFinite(x + y + z)) {
        xs[statIdx] = x; ys[statIdx] = y; zs[statIdx] = z;
        statIdx++;
      }

      if (fdc0 && fdc1 && fdc2) {
        colors[out * 4] = clamp(0.5 + SH_C0 * (vals[fdc0.index] || 0), 0, 1);
        colors[out * 4 + 1] = clamp(0.5 + SH_C0 * (vals[fdc1.index] || 0), 0, 1);
        colors[out * 4 + 2] = clamp(0.5 + SH_C0 * (vals[fdc2.index] || 0), 0, 1);
      } else if (cr && cg && cb) {
        const div = cr.size === 1 ? 255 : 1;
        colors[out * 4] = clamp((vals[cr.index] || 0) / div, 0, 1);
        colors[out * 4 + 1] = clamp((vals[cg.index] || 0) / div, 0, 1);
        colors[out * 4 + 2] = clamp((vals[cb.index] || 0) / div, 0, 1);
      } else {
        colors[out * 4] = 0.85; colors[out * 4 + 1] = 0.86; colors[out * 4 + 2] = 0.88;
      }
      colors[out * 4 + 3] = op ? sigmoid(vals[op.index] || 0) : 0.9;
      if (s0 && s1 && s2) {
        const a = Math.exp(clamp(vals[s0.index] || -5, -12, 4));
        const b = Math.exp(clamp(vals[s1.index] || -5, -12, 4));
        const c = Math.exp(clamp(vals[s2.index] || -5, -12, 4));
        scales[out] = clamp((a + b + c) / 3, 0.001, 1.5);
      } else {
        scales[out] = 0.012;
      }
    }
  }

  const used = Math.max(1, statIdx);
  const sX = xs.subarray(0, used).slice().sort();
  const sY = ys.subarray(0, used).slice().sort();
  const sZ = zs.subarray(0, used).slice().sort();
  const loIdx = Math.floor(used * 0.05);
  const hiIdx = Math.min(used - 1, Math.floor(used * 0.95));
  const minX = sX[loIdx], maxX = sX[hiIdx];
  const minY = sY[loIdx], maxY = sY[hiIdx];
  const minZ = sZ[loIdx], maxZ = sZ[hiIdx];
  const center = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5];
  const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
  const radius = Number.isFinite(diag) && diag > 1e-4 ? diag * 0.5 : 1.0;

  return { count, positions, colors, scales, center, radius };
}

function perspectiveMatrix(fovRad, aspect, near, far) {
  const f = 1 / Math.tan(fovRad * 0.5);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function lookAtMatrix(eye, target) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;
  // up = (0, 1, 0)
  let xx = zz, xy = 0, xz = -zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xz /= len;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const msg = gl.getShaderInfoLog(sh) || "Shader compile error";
    gl.deleteShader(sh);
    throw new Error(msg);
  }
  return sh;
}

export async function loadSplatViewer(host, url) {
  const asset = new URL(url, location.href);
  if (asset.origin !== location.origin) throw new Error("Choose a splat saved in Scratchpad.");
  const response = await fetch(asset, { redirect: "error" });
  if (!response.ok) throw new Error("The saved Gaussian splat could not be read.");
  const data = parseSplatPly(await response.arrayBuffer());

  const canvas = document.createElement("canvas");
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "Interactive 3D Gaussian Splat viewer");
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.display = "block";

  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error("WebGL2 is required for 3D Gaussian Splat rendering.");

  const vsSrc = `#version 300 es
  in vec2 aQuad;
  in int aIndex;
  uniform sampler2D uPosTex;
  uniform sampler2D uColTex;
  uniform int uTexWidth;
  uniform mat4 uView;
  uniform mat4 uProj;
  uniform vec2 uViewport;
  uniform float uFocal;
  uniform float uBaseScale;
  out vec2 vUv;
  out vec4 vColor;

  void main() {
    ivec2 coord = ivec2(aIndex % uTexWidth, aIndex / uTexWidth);
    vec4 posScale = texelFetch(uPosTex, coord, 0);
    vec4 col = texelFetch(uColTex, coord, 0);
    vec4 viewPos = uView * vec4(posScale.xyz, 1.0);
    if (viewPos.z >= -0.02 || col.a <= 0.01) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vColor = vec4(0.0);
      vUv = vec2(0.0);
      return;
    }
    vec4 clip = uProj * viewPos;
    float radiusPx = clamp((posScale.w * uBaseScale * uFocal) / max(-viewPos.z, 0.05), 1.6, 44.0);
    vec2 ndcOffset = (aQuad * radiusPx * 2.0) / uViewport;
    gl_Position = vec4(clip.xy / clip.w + ndcOffset, clip.z / clip.w, 1.0);
    vUv = aQuad;
    vColor = col;
  }`;

  const fsSrc = `#version 300 es
  precision mediump float;
  in vec2 vUv;
  in vec4 vColor;
  out vec4 fragColor;

  void main() {
    float d = dot(vUv, vUv);
    if (d > 1.0) discard;
    float alpha = exp(-4.0 * d) * vColor.a;
    if (alpha < 0.01) discard;
    fragColor = vec4(vColor.rgb, alpha);
  }`;

  const prog = gl.createProgram();
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog) || "Program link failed");
  }

  const texWidth = 2048;
  const texHeight = Math.ceil(data.count / texWidth);
  const posRGBA = new Float32Array(texWidth * texHeight * 4);
  const colRGBA = new Float32Array(texWidth * texHeight * 4);
  for (let i = 0; i < data.count; i++) {
    posRGBA[i * 4] = data.positions[i * 3];
    posRGBA[i * 4 + 1] = data.positions[i * 3 + 1];
    posRGBA[i * 4 + 2] = data.positions[i * 3 + 2];
    posRGBA[i * 4 + 3] = data.scales[i];
    colRGBA[i * 4] = data.colors[i * 4];
    colRGBA[i * 4 + 1] = data.colors[i * 4 + 1];
    colRGBA[i * 4 + 2] = data.colors[i * 4 + 2];
    colRGBA[i * 4 + 3] = data.colors[i * 4 + 3];
  }

  const floatExt = gl.getExtension("EXT_color_buffer_float");
  const makeTex = (buf) => {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, texWidth, texHeight, 0, gl.RGBA, gl.FLOAT, buf);
    return tex;
  };
  void floatExt;
  const posTex = makeTex(posRGBA);
  const colTex = makeTex(colRGBA);

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const quadBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
    -1, -1, 1, -1, -1, 1,
    -1, 1, 1, -1, 1, 1,
  ]), gl.STATIC_DRAW);
  const aQuad = gl.getAttribLocation(prog, "aQuad");
  gl.enableVertexAttribArray(aQuad);
  gl.vertexAttribPointer(aQuad, 2, gl.FLOAT, false, 0, 0);

  const order = new Int32Array(data.count);
  for (let i = 0; i < data.count; i++) order[i] = i;
  const indexBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, indexBuf);
  gl.bufferData(gl.ARRAY_BUFFER, order, gl.DYNAMIC_DRAW);
  const aIndex = gl.getAttribLocation(prog, "aIndex");
  gl.enableVertexAttribArray(aIndex);
  gl.vertexAttribIPointer(aIndex, 1, gl.INT, 0, 0);
  gl.vertexAttribDivisor(aIndex, 1);

  const uPosTex = gl.getUniformLocation(prog, "uPosTex");
  const uColTex = gl.getUniformLocation(prog, "uColTex");
  const uTexWidth = gl.getUniformLocation(prog, "uTexWidth");
  const uView = gl.getUniformLocation(prog, "uView");
  const uProj = gl.getUniformLocation(prog, "uProj");
  const uViewport = gl.getUniformLocation(prog, "uViewport");
  const uFocal = gl.getUniformLocation(prog, "uFocal");
  const uBaseScale = gl.getUniformLocation(prog, "uBaseScale");

  const depths = new Float32Array(data.count);
  const BUCKETS = 65536;
  const counts = new Int32Array(BUCKETS);
  const sortedTmp = new Int32Array(data.count);

  let target = [...data.center];
  let yaw = 0.65;
  let pitch = 0.28;
  let distance = data.radius * 2.35;
  let lastSortYaw = 999;
  let lastSortPitch = 999;

  const getEye = () => {
    const cp = Math.cos(pitch);
    return [
      target[0] + distance * cp * Math.sin(yaw),
      target[1] + distance * Math.sin(pitch),
      target[2] + distance * cp * Math.cos(yaw),
    ];
  };

  const sortSplats = () => {
    const eye = getEye();
    let dx = target[0] - eye[0], dy = target[1] - eye[1], dz = target[2] - eye[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len; dy /= len; dz /= len;
    let minD = Infinity, maxD = -Infinity;
    const pos = data.positions;
    for (let i = 0; i < data.count; i++) {
      const d = pos[i * 3] * dx + pos[i * 3 + 1] * dy + pos[i * 3 + 2] * dz;
      depths[i] = d;
      if (d < minD) minD = d;
      if (d > maxD) maxD = d;
    }
    const span = maxD - minD;
    if (span > 1e-6) {
      counts.fill(0);
      const scale = (BUCKETS - 1) / span;
      for (let i = 0; i < data.count; i++) {
        // Back-to-front: largest depth first -> invert bin index
        const b = clamp((maxD - depths[i]) * scale | 0, 0, BUCKETS - 1);
        counts[b]++;
      }
      let sum = 0;
      for (let b = 0; b < BUCKETS; b++) {
        const c = counts[b];
        counts[b] = sum;
        sum += c;
      }
      for (let i = 0; i < data.count; i++) {
        const b = clamp((maxD - depths[i]) * scale | 0, 0, BUCKETS - 1);
        sortedTmp[counts[b]++] = i;
      }
      order.set(sortedTmp);
      gl.bindBuffer(gl.ARRAY_BUFFER, indexBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, order);
    }
    lastSortYaw = yaw;
    lastSortPitch = pitch;
  };

  let width = 300;
  let height = 220;
  let rafId = 0;

  const draw = () => {
    rafId = 0;
    if (Math.abs(yaw - lastSortYaw) > 0.06 || Math.abs(pitch - lastSortPitch) > 0.06) {
      sortSplats();
    }
    const fov = (42 * Math.PI) / 180;
    const aspect = width / Math.max(1, height);
    const proj = perspectiveMatrix(fov, aspect, Math.max(0.01, data.radius * 0.02), data.radius * 40);
    const view = lookAtMatrix(getEye(), target);
    const focal = height / (2 * Math.tan(fov * 0.5));

    gl.viewport(0, 0, width, height);
    gl.clearColor(0.08, 0.085, 0.1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    gl.useProgram(prog);
    gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, posTex);
    gl.uniform1i(uPosTex, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, colTex);
    gl.uniform1i(uColTex, 1);
    gl.uniform1i(uTexWidth, texWidth);
    gl.uniformMatrix4fv(uView, false, view);
    gl.uniformMatrix4fv(uProj, false, proj);
    gl.uniform2f(uViewport, width, height);
    gl.uniform1f(uFocal, focal);
    gl.uniform1f(uBaseScale, 1.4);

    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, data.count);
  };

  const requestDraw = () => {
    if (!rafId) rafId = requestAnimationFrame(draw);
  };

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, Math.round((host.clientWidth || 300) * dpr));
    height = Math.max(1, Math.round((host.clientHeight || 220) * dpr));
    canvas.width = width;
    canvas.height = height;
    draw();
  };

  const reset = () => {
    target = [...data.center];
    yaw = 0.65;
    pitch = 0.28;
    distance = data.radius * 2.35;
    sortSplats();
    draw();
  };

  let drag = null;
  const onPointerDown = (e) => {
    e.stopPropagation();
    drag = {
      x: e.clientX,
      y: e.clientY,
      yaw,
      pitch,
      target: [...target],
      pan: e.shiftKey || e.button === 2,
    };
    canvas.setPointerCapture(e.pointerId);
    canvas.focus();
  };
  const onPointerMove = (e) => {
    if (!drag) return;
    e.stopPropagation();
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (drag.pan) {
      const panScale = (distance * 0.0022);
      const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
      target[0] = drag.target[0] - dx * panScale * rightX;
      target[2] = drag.target[2] - dx * panScale * rightZ;
      target[1] = drag.target[1] + dy * panScale;
    } else {
      yaw = drag.yaw - dx * 0.008;
      pitch = clamp(drag.pitch + dy * 0.008, -1.45, 1.45);
    }
    requestDraw();
  };
  const onPointerUp = () => {
    if (drag) {
      drag = null;
      sortSplats();
      draw();
    }
  };
  const onWheel = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const factor = e.deltaY > 0 ? 1.1 : 0.9;
    distance = clamp(distance * factor, data.radius * 0.25, data.radius * 10);
    requestDraw();
  };
  const onKeyDown = (e) => {
    switch (e.key) {
      case "ArrowLeft": yaw -= 0.15; break;
      case "ArrowRight": yaw += 0.15; break;
      case "ArrowUp": pitch = clamp(pitch + 0.12, -1.45, 1.45); break;
      case "ArrowDown": pitch = clamp(pitch - 0.12, -1.45, 1.45); break;
      case "+": case "=": distance = clamp(distance * 0.85, data.radius * 0.25, data.radius * 10); break;
      case "-": distance = clamp(distance * 1.18, data.radius * 0.25, data.radius * 10); break;
      default: return;
    }
    e.preventDefault();
    requestDraw();
  };

  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("keydown", onKeyDown);

  host.append(canvas);
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  sortSplats();
  resize();

  return {
    reset,
    splatCount: data.count,
    snapshot() {
      sortSplats();
      draw();
      return canvas.toDataURL("image/png");
    },
    dispose() {
      if (rafId) cancelAnimationFrame(rafId);
      observer.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("keydown", onKeyDown);
      gl.deleteTexture(posTex);
      gl.deleteTexture(colTex);
      gl.deleteBuffer(quadBuf);
      gl.deleteBuffer(indexBuf);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
    },
  };
}
