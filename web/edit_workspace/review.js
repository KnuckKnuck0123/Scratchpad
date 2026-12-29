/* Paid actions wait for a preview tied to the graph that will be submitted. */
let confirmingRun = false;
window.activeJobMeta = null;
window.batchQueueState = null;
const ZERO_COST_OPERATIONS = new Set(["cutout", "export", "compare", "local_upscale", "local_canny", "local_crop", "local_collage", "local_last_frame", "local_video_join"]);
window.activeJobMetaByRecipe = new Map();
const submittingCards = new Set();
const SESSION_SPEND_STORAGE_KEY = "scratchpad_session_spend_usd";
const FAST_RUN_STORAGE_KEY = "scratchpad_fast_run_limit";

window.getFastRunLimit = function getFastRunLimit() {
  try {
    const raw = window.localStorage?.getItem(FAST_RUN_STORAGE_KEY);
    const val = Number.parseFloat(raw);
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
};

window.setFastRunLimit = function setFastRunLimit(val) {
  const num = Number.parseFloat(val);
  const clean = Number.isFinite(num) && num > 0 ? num : 0;
  try {
    if (clean > 0) window.localStorage?.setItem(FAST_RUN_STORAGE_KEY, clean.toFixed(2));
    else window.localStorage?.removeItem(FAST_RUN_STORAGE_KEY);
  } catch {}
  return clean;
};

const fastRunSelect = document.getElementById("fast-run-limit");
if (fastRunSelect) {
  const currentLimit = window.getFastRunLimit();
  const formatted = currentLimit > 0 ? currentLimit.toFixed(2) : "0";
  if ([...fastRunSelect.options].some(o => o.value === formatted)) {
    fastRunSelect.value = formatted;
  }
  fastRunSelect.onchange = () => {
    const next = window.setFastRunLimit(fastRunSelect.value);
    if (typeof showStatus === "function") {
      showStatus(next > 0 ? "Fast Run enabled (auto-run under $" + next.toFixed(2) + ")." : "Cost confirmation always on.");
    }
  };
}

window.getSessionSpend = function getSessionSpend() {
  try {
    const raw = window.sessionStorage?.getItem(SESSION_SPEND_STORAGE_KEY);
    const value = Number.parseFloat(raw);
    return Number.isFinite(value) && value >= 0 ? value : 0;
  } catch {
    return 0;
  }
};

window.updateSessionSpendUI = function updateSessionSpendUI() {
  const pill = typeof $ === "function" ? $("session-spend-pill") : document.getElementById("session-spend-pill");
  if (!pill) return;
  const spend = window.getSessionSpend();
  pill.hidden = !(spend > 0);
  if (spend > 0) {
    pill.textContent = "$" + spend.toFixed(2) + " spent";
    pill.title = "Estimated session Fal spend (click to reset)";
  }
};

window.recordSessionSpend = function recordSessionSpend(usd) {
  const amount = Number(usd);
  if (!Number.isFinite(amount) || amount <= 0) return window.getSessionSpend();
  const next = window.getSessionSpend() + amount;
  try {
    window.sessionStorage?.setItem(SESSION_SPEND_STORAGE_KEY, String(next));
  } catch {}
  window.updateSessionSpendUI();
  return next;
};

window.resetSessionSpend = function resetSessionSpend() {
  try {
    window.sessionStorage?.removeItem(SESSION_SPEND_STORAGE_KEY);
  } catch {}
  window.updateSessionSpendUI();
};

function isZeroCostOperation(request) {
  if (ZERO_COST_OPERATIONS.has(request.operation)) return true;
  if (request.operation === "llm_partner" && request.provider === "llm" && request.endpoint === "ollama-local") {
    return true;
  }
  return false;
}

function providerDisplayName(request) {
  if (request.operation === "gemini_render" || (request.operation === "llm_partner" && (request.provider || "gemini") === "gemini")) {
    return "Google Gemini";
  }
  if (request.operation === "llm_partner" && request.provider === "llm") {
    return "LLM API";
  }
  return "Fal";
}

async function submitRun(request) {
  const recipeKey = request.recipe_id || request.operation;
  if (confirmingRun || submittingCards.has(recipeKey)) return;
  if (typeof window.jobForRecipe === "function" && request.recipe_id && window.jobForRecipe(request.recipe_id)) return;
  confirmingRun = true;
  submittingCards.add(recipeKey);
  try {
    let quoteUsd = 0;
    if (!isZeroCostOperation(request)) {
      const fastLimit = window.getFastRunLimit();
      let token = null;
      if (fastLimit > 0) {
        try {
          const quote = await api("quote", request);
          if (quote && quote.credential_source !== "none" && quote.usd !== null && quote.usd !== undefined && Number(quote.usd) <= fastLimit && quote.token) {
            token = quote.token;
            quoteUsd = Number(quote.usd) || 0;
            if (typeof showStatus === "function") {
              const shortEp = (quote.endpoint || request.operation || "").split("/").at(-1);
              showStatus("Fast Run · " + shortEp + " (~$" + quoteUsd.toFixed(2) + ")…");
            }
          }
        } catch {}
      }
      if (!token) {
        token = await reviewCost(request);
        if (!token) return;
        quoteUsd = Number(request._quoteUsd) || 0;
        delete request._quoteUsd;
      }
      request.quote_token = token;
    }
    const meta = {
      recipeId: request.recipe_id || null,
      operation: request.operation,
      endpoint: request.endpoint || null,
      startedAt: Date.now(),
      batchIndex: null,
      batchTotal: null,
    };
    window.activeJobMeta = meta;
    if (meta.recipeId) window.activeJobMetaByRecipe.set(meta.recipeId, meta);
    const updated = await api("run", request);
    if (typeof window.mergeServerProjectPreservingCanvas === "function") {
      window.mergeServerProjectPreservingCanvas(updated);
    } else {
      project = updated;
    }
    const activeJobs = typeof window.activeJobsList === "function" ? window.activeJobsList() : (project?.job ? [project.job] : []);
    if (activeJobs.length) {
      if (quoteUsd > 0) window.recordSessionSpend(quoteUsd);
      controls();
      // Start polling in background without blocking other cards from firing!
      monitor().catch(fail);
    } else {
      if (project.error) fail(project.error);
      else if (request.operation === "local_crop" && typeof showStatus === "function") {
        showStatus("Cropped detail locally (free).");
      } else if (request.operation === "local_collage" && typeof showStatus === "function") {
        showStatus("Built collage locally (free).");
      } else if (request.operation === "local_last_frame" && typeof showStatus === "function") {
        showStatus("Extracted frame locally (free).");
      } else if (request.operation === "local_video_join" && typeof showStatus === "function") {
        showStatus("Joined video clips locally (free).");
      }
      render();
    }
  } finally {
    confirmingRun = false;
    submittingCards.delete(recipeKey);
    if (typeof window.activeJobsList === "function" && !window.activeJobsList().length) {
      window.activeJobMeta = null;
      window.activeJobMetaByRecipe.clear();
    }
  }
}

window.cancelBatchRun = function cancelBatchRun() {
  if (!window.batchQueueState?.active) return;
  window.batchQueueState.cancelRequested = true;
  if (typeof updateLiveRunningUI === "function") updateLiveRunningUI();
  if (typeof showStatus === "function") showStatus("Stopping batch after current job…", { sticky: true });
};

window.reviewBatchCost = async function reviewBatchCost(entries) {
  const paidEntries = (entries || []).filter(entry => !isZeroCostOperation(entry.request));
  if (!paidEntries.length) return { confirmed: true, entries };
  const dialog = $("cost-dialog");
  const submit = $("cost-run");
  submit.disabled = true;
  $("cost-title").textContent = "Review batch run (" + entries.length + " cards)";
  $("cost-amount").textContent = "Calculating estimate…";
  $("cost-basis").textContent = "";
  $("cost-model").textContent = "";
  $("cost-check").textContent = "";
  $("cost-source").hidden = true;
  dialog.returnValue = "";
  const closed = new Promise(resolve => dialog.addEventListener("close", resolve, { once: true }));
  dialog.showModal();
  try {
    const quotes = await Promise.all(paidEntries.map(entry => api("quote", entry.request)));
    const dollars = new Intl.NumberFormat("en-US", {
      style: "currency", currency: "USD", maximumFractionDigits: 4,
    });
    let knownTotal = 0;
    let unknownCount = 0;
    let totalUploads = 0;
    const modelLabels = [];
    quotes.forEach((quote, index) => {
      const entry = paidEntries[index];
      const req = entry.request;
      if (quote.usd === null || quote.usd === undefined) {
        unknownCount++;
        delete entry._quoteUsd;
      } else {
        const usd = Number(quote.usd) || 0;
        knownTotal += usd;
        entry._quoteUsd = usd;
      }
      totalUploads += quote.image_uploads || 0;
      const endpointId = quote.endpoint || req.endpoint;
      const label = endpointId
        ? (typeof modelDisplayName === "function"
          ? modelDisplayName(req.operation, endpointId)
          : ((modelChoices[req.operation] || []).find(model => model.id === endpointId)?.label || endpointId))
        : "";
      if (label) modelLabels.push(label);
      if (quote.token) req.quote_token = quote.token;
    });
    const hasMissingKey = quotes.some(quote => quote.credential_source === "none");
    $("cost-model").textContent = modelLabels.join(" · ");
    if (knownTotal > 0 && unknownCount === 0) {
      $("cost-amount").textContent = "Estimated total: " + dollars.format(knownTotal);
    } else if (knownTotal > 0) {
      $("cost-amount").textContent = "Estimated total: " + dollars.format(knownTotal) + " + " + unknownCount + " metered";
    } else {
      $("cost-amount").textContent = "Metered across " + paidEntries.length + " models (BYOK)";
    }
    $("cost-basis").textContent = "Combined batch quote · runs cards sequentially cleanly and stops on error.";
    $("cost-check").textContent = [
      entries.length + " jobs",
      totalUploads ? totalUploads + " image uploads" : "",
      hasMissingKey ? "Connect a Fal key in Settings" : "Billed per job as each completes",
    ].filter(Boolean).join(" · ");
    submit.textContent = "Run " + entries.length + " jobs";
    submit.disabled = hasMissingKey;
  } catch (error) {
    $("cost-amount").textContent = error.message;
  }
  await closed;
  return dialog.returnValue === "submit";
};

window.submitBatchRun = async function submitBatchRun(entries, options = {}) {
  if (confirmingRun || !entries?.length) return;
  confirmingRun = true;
  let launched = 0;
  try {
    const approved = await window.reviewBatchCost(entries);
    if (!approved) return;
    window.batchQueueState = {
      active: true,
      cancelRequested: false,
      total: entries.length,
      current: entries.length,
    };
    for (let i = 0; i < entries.length; i++) {
      if (window.batchQueueState.cancelRequested) break;
      const entry = entries[i];
      if (typeof window.jobForRecipe === "function" && entry.recipeId && window.jobForRecipe(entry.recipeId)) continue;
      const meta = {
        recipeId: entry.item?.id || entry.request.recipe_id || null,
        operation: entry.request.operation,
        endpoint: entry.request.endpoint || null,
        startedAt: Date.now(),
        batchIndex: i + 1,
        batchTotal: entries.length,
      };
      window.activeJobMeta = meta;
      if (meta.recipeId) window.activeJobMetaByRecipe.set(meta.recipeId, meta);
      try {
        const updated = await api("run", entry.request);
        if (typeof window.mergeServerProjectPreservingCanvas === "function") {
          window.mergeServerProjectPreservingCanvas(updated);
        } else {
          project = updated;
        }
        if (Number(entry._quoteUsd) > 0) window.recordSessionSpend(entry._quoteUsd);
        launched++;
      } catch (err) {
        fail(err);
      }
    }
    controls();
    await monitor();
    if (
      launched >= 2 &&
      options.autoCompareRecipeId &&
      !window.batchQueueState?.cancelRequested &&
      !project?.error &&
      !(typeof window.activeJobsList === "function" && window.activeJobsList().length)
    ) {
      const compareItem = project.canvas?.recipes?.find(recipe => recipe.id === options.autoCompareRecipeId);
      const compareDef = typeof recipeDefinitions !== "undefined"
        ? recipeDefinitions.find(def => def.id === compareItem?.type)
        : null;
      if (compareItem && compareDef && typeof buildRecipeRequest === "function") {
        const compareReq = buildRecipeRequest(compareItem, compareDef);
        if (compareReq.stages?.length >= 2) {
          try {
            const updated = await api("run", compareReq);
            if (typeof window.mergeServerProjectPreservingCanvas === "function") {
              window.mergeServerProjectPreservingCanvas(updated);
            } else {
              project = updated;
            }
            controls();
            await monitor();
          } catch (err) {
            fail(err);
          }
        }
      }
    }
  } finally {
    const costRunBtn = $("cost-run");
    if (costRunBtn) costRunBtn.textContent = "Generate";
    window.batchQueueState = null;
    window.activeJobMeta = null;
    window.activeJobMetaByRecipe.clear();
    confirmingRun = false;
    controls();
    render();
    if (!project?.error && launched > 0 && typeof showStatus === "function") {
      showStatus("Batch finished (" + launched + " cards rendered).");
    }
  }
};

const PIPELINE_SKIP_OPS = new Set([
  "image_node", "prompt_node", "sticky_note", "section_frame", "wipe_compare", "cutout", "segment", "fal_world",
]);

window.confirmWorldSession = async function confirmWorldSession(endpoint, modelLabel) {
  let keyStatus = { source: "none" };
  try {
    const res = await fetch("/edit-workspace/settings/fal", { cache: "no-store" });
    if (res.ok) keyStatus = await res.json();
  } catch {}

  const dialog = $("cost-dialog");
  const submit = $("cost-run");
  const costCheckEl = $("cost-check");
  $("cost-title").textContent = "Start Live Fal World (WebRTC GPU)";
  $("cost-model").textContent = modelLabel || endpoint || "Fal World";
  $("cost-amount").textContent = "Live per-minute GPU session (BYOK)";
  $("cost-basis").textContent = "Streams real-time interactive video over WebRTC using your Keychain Fal API key. Close or Stop anytime; auto-stop cap prevents runaway spend.";
  $("cost-source").hidden = true;

  const capWrap = document.createElement("div");
  capWrap.style.display = "flex";
  capWrap.style.alignItems = "center";
  capWrap.style.gap = "8px";
  capWrap.style.marginTop = "4px";
  const capLabel = document.createElement("label");
  capLabel.textContent = "Auto-stop safety cap: ";
  const capSelect = document.createElement("select");
  for (const [secs, txt] of [["60", "1 min"], ["120", "2 min (recommended)"], ["300", "5 min"]]) {
    capSelect.add(new Option(txt, secs));
  }
  capSelect.value = "120";
  capLabel.append(capSelect);
  capWrap.append(capLabel);
  costCheckEl.textContent = keyStatus.source === "none" ? "Connect a Fal API key in Settings first. " : "";
  costCheckEl.append(capWrap);

  submit.textContent = "Start Live World";
  submit.disabled = keyStatus.source === "none";
  dialog.returnValue = "";
  const closed = new Promise((resolve) => dialog.addEventListener("close", resolve, { once: true }));
  dialog.showModal();
  await closed;
  const maxSeconds = Number(capSelect.value) || 120;
  costCheckEl.replaceChildren();
  submit.textContent = "Generate";
  if (dialog.returnValue !== "submit") return null;
  return { approved: true, maxSeconds };
};

window.buildPipelineWaves = function buildPipelineWaves(targetRecipeId = null) {
  const recipes = project?.canvas?.recipes || [];
  if (!recipes.length) return [];
  const stages = project?.stages || [];
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const defFor = (item) => recipeDefinitions.find((d) => d.id === item.type);

  const depsOf = (item) => {
    const def = defFor(item);
    const refs = [];
    if (!def?.text_only) {
      for (const r of (typeof recipeInputs === "function" ? recipeInputs(item, def) : [])) refs.push(r);
    }
    if (item.reference_source) refs.push(item.reference_source);
    if (item.prompt_source) refs.push(item.prompt_source);
    const out = [];
    for (const r of refs) {
      if (typeof r === "string" && r.startsWith("recipe:")) {
        const upId = r.slice(7);
        if (byId.has(upId)) out.push(upId);
      }
    }
    return [...new Set(out)];
  };

  let scopeIds;
  if (targetRecipeId) {
    if (!byId.has(targetRecipeId)) return [];
    scopeIds = new Set();
    const walk = (id, stack = new Set()) => {
      if (stack.has(id)) throw new Error("Circular wire detected in pipeline.");
      if (scopeIds.has(id)) return;
      scopeIds.add(id);
      stack.add(id);
      for (const dep of depsOf(byId.get(id))) walk(dep, stack);
      stack.delete(id);
    };
    walk(targetRecipeId);
  } else {
    scopeIds = new Set(recipes.map((r) => r.id));
  }

  const hasCompleted = (id) => stages.some((s) => s.recipe_id === id);
  const candidateIds = new Set();
  for (const id of scopeIds) {
    const item = byId.get(id);
    const def = item && defFor(item);
    if (!def || PIPELINE_SKIP_OPS.has(def.operation)) continue;
    if (def.reference === true && !item.reference_file && !item.reference_source) continue;
    if (targetRecipeId) {
      if (id === targetRecipeId || !hasCompleted(id)) candidateIds.add(id);
    } else if (!hasCompleted(id)) {
      candidateIds.add(id);
    }
  }
  if (!targetRecipeId && !candidateIds.size) {
    for (const id of scopeIds) {
      const item = byId.get(id);
      const def = item && defFor(item);
      if (!def || PIPELINE_SKIP_OPS.has(def.operation)) continue;
      if (def.reference === true && !item.reference_file && !item.reference_source) continue;
      candidateIds.add(id);
    }
  }
  if (!candidateIds.size) return [];

  const pending = new Set(candidateIds);
  const waves = [];
  let guard = 0;
  while (pending.size && guard++ < recipes.length + 2) {
    const wave = [];
    for (const id of pending) {
      const item = byId.get(id);
      const wait = depsOf(item).some((dep) => pending.has(dep));
      if (!wait) wave.push(item);
    }
    if (!wave.length) throw new Error("Circular wire detected in pipeline.");
    wave.sort((a, b) => (a.position.x - b.position.x) || (a.position.y - b.position.y));
    waves.push(wave);
    for (const item of wave) pending.delete(item.id);
  }
  return waves;
};

window.reviewPipelinePlan = async function reviewPipelinePlan(waves) {
  const flat = waves.flat();
  if (!flat.length) return false;
  let paidCount = 0;
  let freeCount = 0;
  for (const item of flat) {
    const def = recipeDefinitions.find((d) => d.id === item.type);
    if (!def) continue;
    const pseudo = { operation: def.operation, provider: item.provider, endpoint: item.endpoint };
    if (isZeroCostOperation(pseudo)) freeCount++;
    else paidCount++;
  }
  if (!paidCount) return true;
  const dialog = $("cost-dialog");
  const submit = $("cost-run");
  submit.disabled = false;
  $("cost-title").textContent = `Run Pipeline (${waves.length} step${waves.length === 1 ? "" : "s"}, ${flat.length} cards)`;
  const waveDesc = waves.map((w, idx) =>
    `${idx + 1}. ` + w.map((it) => it.title || recipeDefinitions.find((d) => d.id === it.type)?.title || it.type).join(" + ")
  ).join(" → ");
  $("cost-model").textContent = waveDesc;
  $("cost-amount").textContent = `${paidCount} paid + ${freeCount} local cards (quoted wave-by-wave)`;
  $("cost-basis").textContent = "Runs each wave sequentially in topological order. Downstream cards quote fresh inputs as upstream results finish.";
  $("cost-check").textContent = "Stop anytime using the live status pill.";
  $("cost-source").hidden = true;
  dialog.returnValue = "";
  const closed = new Promise((resolve) => dialog.addEventListener("close", resolve, { once: true }));
  submit.textContent = `Run ${flat.length} cards in chain`;
  dialog.showModal();
  await closed;
  return dialog.returnValue === "submit";
};

window.runPipelineWaves = async function runPipelineWaves(waves) {
  if (confirmingRun || !waves?.length) return;
  const flat = waves.flat();
  if (!flat.length) return;
  confirmingRun = true;
  let completed = 0;
  try {
    const approved = await window.reviewPipelinePlan(waves);
    if (!approved) return;
    window.batchQueueState = {
      active: true,
      cancelRequested: false,
      total: flat.length,
      current: 0,
    };
    for (let wi = 0; wi < waves.length; wi++) {
      if (window.batchQueueState.cancelRequested) break;
      const wave = waves[wi];
      for (const item of wave) {
        const def = recipeDefinitions.find((d) => d.id === item.type);
        if (!def) continue;
        if (item.prompt_source && typeof item.prompt_source === "string" && item.prompt_source.startsWith("recipe:")) {
          const srcId = item.prompt_source.slice(7);
          const txtStage = (project?.stages || []).filter((s) => s.recipe_id === srcId && s.media_type === "text").at(-1);
          if (txtStage?.text) item.prompt = txtStage.text;
        }
        const req = buildRecipeRequest(item, def);
        if (!isZeroCostOperation(req)) {
          const quote = await api("quote", req);
          if (quote?.credential_source === "none") {
            throw new Error("Connect a Fal API key in Settings before running paid pipeline steps.");
          }
          if (quote?.token) req.quote_token = quote.token;
          if (quote?.usd) req._quoteUsd = Number(quote.usd) || 0;
        }
        const meta = {
          recipeId: item.id,
          operation: req.operation,
          endpoint: req.endpoint || null,
          startedAt: Date.now(),
          batchIndex: completed + 1,
          batchTotal: flat.length,
        };
        window.activeJobMeta = meta;
        window.activeJobMetaByRecipe.set(item.id, meta);
        window.batchQueueState.current = completed + 1;
        const updated = await api("run", req);
        if (typeof window.mergeServerProjectPreservingCanvas === "function") {
          window.mergeServerProjectPreservingCanvas(updated);
        } else {
          project = updated;
        }
        if (Number(req._quoteUsd) > 0) window.recordSessionSpend(req._quoteUsd);
        completed++;
      }
      controls();
      await monitor();
      if (project?.error || (project?.job_errors && Object.keys(project.job_errors).length)) {
        break;
      }
    }
  } catch (err) {
    fail(err);
  } finally {
    const costRunBtn = $("cost-run");
    if (costRunBtn) costRunBtn.textContent = "Generate";
    window.batchQueueState = null;
    window.activeJobMeta = null;
    window.activeJobMetaByRecipe.clear();
    confirmingRun = false;
    controls();
    render();
    if (!project?.error && completed > 0 && typeof showStatus === "function") {
      showStatus(`Pipeline finished (${completed} card${completed === 1 ? "" : "s"} executed).`);
    }
  }
};

window.runChainToCard = async function runChainToCard(recipeId) {
  const waves = window.buildPipelineWaves(recipeId);
  if (!waves.length) return;
  await window.runPipelineWaves(waves);
};

async function reviewCost(request) {
  const dialog = $("cost-dialog");
  const submit = $("cost-run");
  const providerName = providerDisplayName(request);
  submit.disabled = true;
  $("cost-title").textContent = "Review " + providerName + " cost";
  $("cost-amount").textContent = "Calculating estimate…";
  $("cost-basis").textContent = "";
  $("cost-model").textContent = "";
  $("cost-check").textContent = "";
  $("cost-source").hidden = true;
  dialog.returnValue = "";
  const closed = new Promise(resolve => dialog.addEventListener("close", resolve, {once:true}));
  dialog.showModal();
  let quote;
  try {
    quote = await api("quote", request);
    if (quote && quote.usd !== null && quote.usd !== undefined) {
      request._quoteUsd = quote.usd;
    } else {
      delete request._quoteUsd;
    }
    const dollars = new Intl.NumberFormat("en-US", {
      style: "currency", currency: "USD", maximumFractionDigits: 4,
    });
    const isByok = providerName !== "Fal";
    $("cost-amount").textContent = quote.usd === null || quote.usd === undefined
      ? (isByok ? "BYOK · Billed to your " + providerName + " account" : "Estimate unavailable")
      : "Estimated total: " + dollars.format(quote.usd);
    $("cost-basis").textContent = quote.basis || "";
    $("cost-model").textContent = (modelChoices[request.operation] || []).find(model => model.id === quote.endpoint)?.label || quote.endpoint || "";
    const funding = {
      scratchpad: "Your Scratchpad " + providerName + " key",
      comfy: "Existing ComfyUI " + providerName + " configuration",
      gemini: "Your Scratchpad Google Gemini key",
      llm: "Your configured LLM endpoint",
      env: "Configured environment API key",
      none: "Connect a " + providerName + " key in Settings",
    };
    const uploads = quote.image_uploads ? quote.image_uploads + (quote.image_uploads === 1 ? " image upload" : " image uploads") : "";
    $("cost-check").textContent = [
      "One " + providerName + " job",
      uploads,
      funding[quote.credential_source] || funding.none,
      quote.checked ? "Published rates checked " + quote.checked : "",
    ].filter(Boolean).join(" · ");
    if (quote.source) {
      $("cost-source").href = quote.source;
      $("cost-source").textContent = providerName + " pricing";
      $("cost-source").hidden = false;
    } else {
      $("cost-source").hidden = true;
    }
    submit.textContent = (quote.usd === null || quote.usd === undefined) && !isByok
      ? "Submit with unknown total"
      : "Submit one " + providerName + " job";
    submit.disabled = quote.credential_source === "none";
  } catch (error) {
    $("cost-amount").textContent = error.message;
  }
  await closed;
  return dialog.returnValue === "submit" ? quote?.token : null;
}

let meshViewer;
let meshViewRequest = 0;
async function openMesh(stage) {
  const request = ++meshViewRequest;
  const dialog = $("mesh-dialog");
  const download = $("mesh-download");
  const snapBtn = $("mesh-snapshot");
  const isSplat = stage.media_type === "gsplat" || String(stage.file || "").toLowerCase().endsWith(".ply");
  download.href = media(stage.file);
  download.download = stage.file || (isSplat ? "splat.ply" : "model.glb");
  download.textContent = isSplat ? "Download PLY" : "Download GLB";
  $("mesh-title").textContent = isSplat ? "3D Gaussian Splat Viewer" : "3D Model Viewer";
  $("mesh-reset").disabled = true;
  if (snapBtn) snapBtn.hidden = true;
  $("mesh-status").textContent = isSplat ? "Loading 3D Gaussian Splat…" : "Loading saved model…";
  dialog.showModal();
  try {
    const loader = isSplat
      ? (await import("./splat-viewer.js")).loadSplatViewer
      : (await import("./mesh-viewer.bundle.js")).loadMeshViewer;
    if (request !== meshViewRequest) return;
    const viewer = await loader($("mesh-viewport"), download.href);
    if (request !== meshViewRequest) { viewer.dispose(); return; }
    meshViewer = viewer;
    const countNote = isSplat && viewer.splatCount
      ? ` (${viewer.splatCount.toLocaleString()} splats)`
      : "";
    $("mesh-status").textContent = isSplat
      ? `Drag to orbit, Shift+drag to pan, scroll to zoom.${countNote}`
      : "Drag to orbit. Scroll to zoom. With the viewport focused, use arrow keys and + or −.";
    $("mesh-reset").disabled = false;
    if (snapBtn && isSplat && typeof viewer.snapshot === "function") {
      snapBtn.hidden = false;
      snapBtn.onclick = guarded(async () => {
        const dataUrl = viewer.snapshot();
        dialog.close();
        if (typeof window.spawnSnapshotImageCard === "function") {
          await window.spawnSnapshotImageCard(dataUrl, stage);
        }
      });
    }
  } catch (error) {
    if (request === meshViewRequest) {
      $("mesh-status").textContent = (isSplat ? "Could not preview this PLY splat. " : "Could not preview this GLB. ") + error.message;
    }
  }
}

$("mesh-dialog").addEventListener("close", () => {
  meshViewRequest++;
  if ($("mesh-snapshot")) $("mesh-snapshot").hidden = true;
  meshViewer?.dispose();
  meshViewer = null;
});
$("mesh-close").onclick = () => $("mesh-dialog").close();
$("mesh-reset").onclick = () => meshViewer?.reset();
window.updateSessionSpendUI();
