(() => {
  const settings = $("settings-dialog");
  const key = $("fal-key");
  const falStatus = $("fal-status");
  const share = $("bundle-dialog");
  let saving = false;
  let currentStatus = {};

  async function falSettings(data) {
    const options = data === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    };
    const result = await fetch("settings/fal", options);
    const status = await result.json();
    if (!result.ok) throw new Error(status.error);
    return status;
  }

  function showStatus(status) {
    currentStatus = status;
    falStatus.textContent = {
      scratchpad: "Connected with your Fal key saved on this device.",
      comfy: "Using the existing ComfyUI Fal configuration.",
      none: "Fal is disconnected. Sketching, project sharing, and saved media are available.",
    }[status.source];
    $("fal-form").hidden = !status.supported;
    $("fal-disconnect").hidden = status.source === "none";
  }

  $("settings-open").onclick = guarded(async () => {
    showStatus(await falSettings());
    key.value = "";
    settings.showModal();
  });
  $("settings-close").onclick = () => settings.close();
  settings.addEventListener("close", () => { key.value = ""; });

  async function changeFal(data) {
    if (saving) return;
    saving = true;
    $("fal-connect").disabled = $("fal-disconnect").disabled = true;
    try {
      falStatus.textContent = data.disconnect ? "Disconnecting…" : "Checking with Fal…";
      showStatus(await falSettings(data));
    } catch (error) {
      showStatus(currentStatus);
      falStatus.textContent += " " + error.message;
    } finally {
      saving = false;
      $("fal-connect").disabled = $("fal-disconnect").disabled = false;
    }
  }

  $("fal-form").onsubmit = (event) => {
    event.preventDefault();
    const value = key.value.trim();
    key.value = "";
    changeFal({ key: value });
  };
  $("fal-disconnect").onclick = () => changeFal({ disconnect: true });

  $("bundle-export").onclick = () => share.showModal();
  $("bundle-close").onclick = () => share.close();
  $("bundle-download").onclick = guarded(async () => {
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

  $("bundle-import").onclick = () => $("bundle-file").click();
  $("bundle-file").onchange = guarded(async () => {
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
