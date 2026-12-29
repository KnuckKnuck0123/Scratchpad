/* Zero-CDN live WebRTC Fal Worlds controller backed by bundled @fal-ai/client WMA runtime. */
import { createFalClient, wma } from "./fal-worlds.bundle.js";

export const WORLD_PROFILES = {
  "robbyant/lingbot-world-2": {
    mode: "walkable",
    receive: ["video"],
    supportsImage: true,
    label: "Lingbot World 2",
  },
  "alibaba/abot-world-0": {
    mode: "walkable",
    receive: ["video"],
    supportsImage: true,
    label: "Abot World 0",
  },
  "minimax/h3-max/director": {
    mode: "director",
    receive: ["video", "audio"],
    supportsImage: false,
    label: "H3 Max Director",
  },
  "minimax/h3-max/reference-director": {
    mode: "director",
    receive: ["video", "audio"],
    supportsImage: true,
    label: "H3 Max Ref Director",
  },
};

export function worldProfileFor(endpoint) {
  if (WORLD_PROFILES[endpoint]) return WORLD_PROFILES[endpoint];
  const lower = String(endpoint || "").toLowerCase();
  if (lower.includes("director")) {
    return {
      mode: "director",
      receive: ["video", "audio"],
      supportsImage: lower.includes("reference"),
      label: endpoint || "Live Director",
    };
  }
  return {
    mode: "walkable",
    receive: ["video"],
    supportsImage: true,
    label: endpoint || "Live World",
  };
}

export function mapKeyToWorldAction(key) {
  switch (String(key || "").toLowerCase()) {
    case "w": return "forward";
    case "s": return "back";
    case "a": return "left";
    case "d": return "right";
    case "arrowleft": return "turn_left";
    case "arrowright": return "turn_right";
    case "arrowup": return "look_up";
    case "arrowdown": return "look_down";
    case " ": return "jump";
    default: return null;
  }
}

export function openWorldSession({
  endpoint,
  videoEl,
  imageUrl = "",
  prompt = "",
  maxSeconds = 120,
  onState,
  onTimer,
  onMessage,
  onError,
  onEnded,
}) {
  const profile = worldProfileFor(endpoint);
  const fal = createFalClient({ proxyUrl: "/edit-workspace/fal-proxy" });

  let stopped = false;
  let promptVersion = 1;
  let startTime = null;
  let timerId = null;
  let controlInterval = null;
  let recorder = null;
  let recordedChunks = [];
  let recordStopResolve = null;

  const heldActions = new Set();
  const pendingActivated = [];
  let sentZeroAfterRelease = true;

  const sendConfigure = (initial = false) => {
    if (stopped) return;
    if (profile.mode === "director") {
      const cleanPrompt = String(prompt || "").trim()
        || "A continuous cinematic camera journey through a sunlit architectural space.";
      session.send({
        type: "configure",
        protocol_version: 1,
        prompt_version: promptVersion,
        resolution: "768p",
        aspect_ratio: "16:9",
        memory: 3,
        ...(initial && imageUrl && profile.supportsImage ? { image_url: imageUrl } : {}),
        prompt: cleanPrompt,
      });
    } else {
      const cleanDesc = String(prompt || "").trim();
      session.send({
        type: "configure",
        protocol_version: 1,
        prompt_version: promptVersion,
        ...(imageUrl && profile.supportsImage ? { image_url: imageUrl } : {}),
        ...(cleanDesc ? { world_description: cleanDesc } : {}),
      });
    }
  };

  const session = fal.realtime.open(wma(endpoint), {
    receive: profile.receive,
    onMedia: (stream) => {
      if (stopped || !videoEl) return;
      videoEl.srcObject = stream;
      videoEl.play().catch(() => {});
    },
    onData: (raw) => {
      if (stopped) return;
      let parsed = raw;
      if (typeof raw === "string") {
        try { parsed = JSON.parse(raw); } catch {}
      }
      onMessage?.(parsed);
    },
    onState: (state) => {
      if (state === "live" && startTime === null) {
        startTime = Date.now();
        timerId = setInterval(() => {
          if (stopped || startTime === null) return;
          const elapsed = Math.max(0, Math.floor((Date.now() - startTime) / 1000));
          onTimer?.(elapsed, maxSeconds);
          if (maxSeconds > 0 && elapsed >= maxSeconds) {
            stop(`Auto-stopped at ${Math.round(maxSeconds / 60)}m safety limit`);
          }
        }, 500);
      }
      onState?.(state);
      if ((state === "closed" || state === "failed") && !stopped) {
        stop(state === "failed" ? "World stream ended with an error" : "World session closed");
      }
    },
    onError: (err) => {
      if (stopped) return;
      onError?.(err);
      stop(err?.message || "World session error");
    },
  });

  // Queue initial configure message immediately so @fal-ai/client flushes it as soon as channel opens.
  sendConfigure(true);

  if (profile.mode === "walkable") {
    controlInterval = setInterval(() => {
      if (stopped) return;
      const active = [...heldActions];
      const activated = pendingActivated.splice(0);
      if (!active.length && !activated.length) {
        if (sentZeroAfterRelease) return;
        sentZeroAfterRelease = true;
      } else {
        sentZeroAfterRelease = false;
      }
      session.send({
        type: "commands",
        active,
        activated,
      });
    }, 50);
  }

  function setKey(action, pressed) {
    if (stopped || !action || profile.mode !== "walkable") return;
    if (pressed) {
      if (!heldActions.has(action)) {
        heldActions.add(action);
        pendingActivated.push(action);
      }
    } else {
      heldActions.delete(action);
    }
  }

  function tapAction(action) {
    if (stopped || !action || profile.mode !== "walkable") return;
    pendingActivated.push(action);
  }

  function steer(nextPrompt) {
    if (stopped) return;
    const text = String(nextPrompt || "").trim();
    if (!text) return;
    prompt = text;
    promptVersion += 1;
    sendConfigure(false);
  }

  function snapshot() {
    if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) {
      throw new Error("Wait for the live video frame before taking a snapshot.");
    }
    const canvas = document.createElement("canvas");
    canvas.width = videoEl.videoWidth;
    canvas.height = videoEl.videoHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  }

  function startRecording() {
    if (stopped || !videoEl?.srcObject || typeof MediaRecorder === "undefined") {
      throw new Error("Live recording is not supported in this browser or stream.");
    }
    if (recorder && recorder.state !== "inactive") return;
    const mime = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
      .find((m) => MediaRecorder.isTypeSupported?.(m)) || "";
    recordedChunks = [];
    recorder = mime ? new MediaRecorder(videoEl.srcObject, { mimeType: mime }) : new MediaRecorder(videoEl.srcObject);
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: mime || "video/webm" });
      recordedChunks = [];
      const resolve = recordStopResolve;
      recordStopResolve = null;
      resolve?.(blob);
    };
    recorder.start(250);
  }

  function stopRecording() {
    if (!recorder || recorder.state === "inactive") return Promise.resolve(null);
    return new Promise((resolve) => {
      recordStopResolve = resolve;
      recorder.stop();
    });
  }

  async function stop(reason = "") {
    if (stopped) return;
    stopped = true;
    heldActions.clear();
    pendingActivated.length = 0;
    if (timerId !== null) { clearInterval(timerId); timerId = null; }
    if (controlInterval !== null) { clearInterval(controlInterval); controlInterval = null; }
    if (recorder && recorder.state !== "inactive") {
      try { recorder.stop(); } catch {}
    }
    try { await session.close(); } catch {}
    if (videoEl) {
      try { videoEl.pause(); } catch {}
      videoEl.srcObject = null;
    }
    onEnded?.(reason);
  }

  return {
    profile,
    ready: session.ready,
    setKey,
    tapAction,
    steer,
    snapshot,
    startRecording,
    stopRecording,
    isRecording: () => !!(recorder && recorder.state === "recording"),
    stop,
  };
}
