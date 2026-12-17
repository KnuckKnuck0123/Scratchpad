var providerSettingsCache = null;

(() => {
  const settings = $("settings-dialog");
  const key = $("fal-key");
  const falStatus = $("fal-status");
  const geminiKey = $("gemini-key");
  const geminiStatus = $("gemini-status");
  const llmBaseUrl = $("llm-base-url");
  const llmModel = $("llm-model");
  const llmKey = $("llm-key");
  const llmStatus = $("llm-status");
  const share = $("bundle-dialog");
  let saving = false;
  let currentStatus = {};
  let providersEndpointSupported = true;

  function normalizeFalFallback(status) {
    return {
      supported: !!status.supported,
      fal: { source: status.source || "none", configured: status.source !== "none" },
      gemini: { source: "none", configured: false },
      llm: { source: "none", configured: false, base_url: "", model: "" },
    };
  }

  async function providerSettings(data) {
    const options = data === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    };
    const response = await fetch("settings/providers", options);
    if (response.status === 404) {
      providersEndpointSupported = false;
      if (!data || data.provider === "fal") {
        const falOptions = data === undefined ? {} : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data.disconnect ? { disconnect: true } : { key: data.key }),
        };
        const falResult = await fetch("settings/fal", falOptions);
        const falJson = await falResult.json();
        if (!falResult.ok) throw new Error(falJson.error);
        return normalizeFalFallback(falJson);
      }
      throw new Error("Multi-provider settings endpoint is not available yet.");
    }
    providersEndpointSupported = true;
    const status = await response.json();
    if (!response.ok) throw new Error(status.error || response.statusText);
    return status;
  }

  function selectSettingsTab(tabName) {
    document.querySelectorAll(".advanced-providers [data-settings-tab]").forEach((tab) => {
      tab.setAttribute("aria-selected", String(tab.dataset.settingsTab === tabName));
    });
    document.querySelectorAll(".advanced-providers [data-settings-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.settingsPanel !== tabName;
    });
  }

  document.querySelectorAll(".advanced-providers [data-settings-tab]").forEach((tab) => {
    tab.onclick = () => selectSettingsTab(tab.dataset.settingsTab);
  });

  function showStatus(status) {
    currentStatus = status;
    providerSettingsCache = status;
    const fal = status.fal || { source: status.source || "none" };
    const falSource = fal.source || "none";
    const falConnected = falSource !== "none";
    if (typeof window.updateSettingsKeyIndicator === "function") {
      window.updateSettingsKeyIndicator(status);
    }
    falStatus.textContent = {
      scratchpad: "Connected — using your personal Fal API key saved in this device's keychain.",
      comfy: "Connected via existing ComfyUI Fal config. Paste a key below to override with your own personal Fal key.",
      none: "Not connected. Paste your Fal API key below to generate images, edits, videos, and 3D models.",
    }[falSource] || "Not connected. Paste your Fal API key below to generate images, edits, videos, and 3D models.";
    $("fal-form").hidden = !status.supported;
    $("fal-disconnect").hidden = !falConnected;
    if ($("fal-connect")) {
      $("fal-connect").textContent = falConnected ? "Update Fal Key" : "Verify & Save Fal Key";
    }
    const falBadge = $("fal-badge");
    if (falBadge) {
      falBadge.textContent = falConnected ? "Connected" : "Key needed";
      falBadge.classList.toggle("verified", falConnected);
    }

    const gemini = status.gemini || { source: "none", configured: false };
    geminiStatus.textContent = gemini.configured
      ? "Connected with your Google Gemini key (" + (gemini.source || "saved") + ")."
      : providersEndpointSupported
        ? "Google Gemini is disconnected. Add a key to use Gemini Render and Gemini Thinking Partner."
        : "Gemini settings require the updated backend provider endpoint.";
    $("gemini-form").hidden = !status.supported;
    $("gemini-disconnect").hidden = !gemini.configured;

    const llm = status.llm || { source: "none", configured: false, base_url: "", model: "" };
    llmStatus.textContent = llm.configured
      ? "Configured: " + (llm.base_url || "http://127.0.0.1:11434/v1") + (llm.model ? " · " + llm.model : "")
      : providersEndpointSupported
        ? "Not configured. Point to local Ollama (e.g. http://127.0.0.1:11434/v1) or an OpenAI-compatible API."
        : "LLM settings require the updated backend provider endpoint.";
    if (llm.base_url && document.activeElement !== llmBaseUrl) llmBaseUrl.value = llm.base_url;
    if (llm.model && document.activeElement !== llmModel) llmModel.value = llm.model;
    $("llm-form").hidden = !status.supported;
    $("llm-disconnect").hidden = !llm.configured;

    if (typeof renderRecipeCards === "function" && project) renderRecipeCards();
  }

  window.updateSettingsKeyIndicator = (status) => {
    const btn = $("settings-open");
    if (!btn) return;
    let dot = btn.querySelector(".key-dot");
    if (!dot) {
      dot = document.createElement("span");
      dot.className = "key-dot";
      dot.setAttribute("aria-hidden", "true");
      btn.append(dot);
    }
    const falSource = status?.fal?.source ?? status?.source ?? "none";
    const connected = !!(falSource && falSource !== "none");
    dot.classList.toggle("connected", connected);
    dot.classList.toggle("disconnected", !connected);
    btn.title = connected
      ? "Fal API key connected (" + falSource + ")"
      : "Connect your Fal API key in Settings";
  };

  window.loadProviderSettings = async () => {
    try {
      providerSettingsCache = await providerSettings();
      window.updateSettingsKeyIndicator(providerSettingsCache);
    } catch {
      providerSettingsCache = null;
      window.updateSettingsKeyIndicator(null);
    }
  };

  $("settings-open").onclick = guarded(async () => {
    if (typeof closeMoreMenu === "function") closeMoreMenu();
    showStatus(await providerSettings());
    key.value = "";
    geminiKey.value = "";
    llmKey.value = "";
    const advancedProviders = settings?.querySelector(".advanced-providers");
    if (advancedProviders) advancedProviders.open = false;
    selectSettingsTab("gemini");
    settings.showModal();
  });
  $("settings-close").onclick = () => settings.close();
  settings.addEventListener("close", () => {
    key.value = "";
    geminiKey.value = "";
    llmKey.value = "";
  });

  function setBusy(busy) {
    for (const id of ["fal-connect", "fal-disconnect", "gemini-connect", "gemini-disconnect", "llm-connect", "llm-disconnect"]) {
      if ($(id)) $(id).disabled = busy;
    }
  }

  async function changeProvider(provider, data, statusEl, pendingText) {
    if (saving) return;
    saving = true;
    setBusy(true);
    try {
      statusEl.textContent = pendingText;
      showStatus(await providerSettings({ provider, ...data }));
    } catch (error) {
      showStatus(currentStatus);
      statusEl.textContent += " " + error.message;
    } finally {
      saving = false;
      setBusy(false);
    }
  }

  $("fal-form").onsubmit = (event) => {
    event.preventDefault();
    const value = key.value.trim();
    key.value = "";
    changeProvider("fal", { key: value }, falStatus, "Checking with Fal…");
  };
  $("fal-disconnect").onclick = () => changeProvider("fal", { disconnect: true }, falStatus, "Disconnecting…");

  $("gemini-form").onsubmit = (event) => {
    event.preventDefault();
    const value = geminiKey.value.trim();
    geminiKey.value = "";
    changeProvider("gemini", { key: value }, geminiStatus, "Saving Google Gemini key…");
  };
  $("gemini-disconnect").onclick = () => changeProvider("gemini", { disconnect: true }, geminiStatus, "Disconnecting…");

  $("llm-form").onsubmit = (event) => {
    event.preventDefault();
    const payload = {
      base_url: llmBaseUrl.value.trim() || "http://127.0.0.1:11434/v1",
      model: llmModel.value.trim(),
    };
    const k = llmKey.value.trim();
    llmKey.value = "";
    if (k) payload.key = k;
    changeProvider("llm", payload, llmStatus, "Saving LLM settings…");
  };
  $("llm-disconnect").onclick = () => changeProvider("llm", { disconnect: true }, llmStatus, "Disconnecting…");

  $("bundle-export").onclick = () => { if (typeof closeMoreMenu === "function") closeMoreMenu(); share.showModal(); };
  $("bundle-close").onclick = () => share.close();
  $("bundle-download").onclick = guarded(async () => {
    if (typeof closeMoreMenu === "function") closeMoreMenu();
    const button = $("bundle-download");
    button.disabled = true;
    try {
      await saveMask();
      await saveCanvas();
      const download = document.createElement("a");
      download.href = "bundle/export?id=" + encodeURIComponent(project.id);
      download.target = "_blank";
      download.rel = "noopener";
      download.download = "";
      download.click();
      share.close();
    } catch (error) {
      share.close();
      throw error;
    } finally {
      button.disabled = false;
    }
  });

  $("bundle-import").onclick = () => { if (typeof closeMoreMenu === "function") closeMoreMenu(); $("bundle-file").click(); };
  $("bundle-file").onchange = guarded(async () => {
    if (typeof closeMoreMenu === "function") closeMoreMenu();
    const file = $("bundle-file").files[0];
    $("bundle-file").value = "";
    if (!file || opening || project?.job) return;
    opening = true;
    controls();
    $("error").hidden = true;
    try {
      await saveMask();
      await saveCanvas();
      const response = await fetch("bundle/import", {
        method: "POST", headers: { "Content-Type": "application/zip" }, body: file,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      await listProjects();
      await openProject(result);
    } finally {
      opening = false;
      controls();
    }
  });
})();
