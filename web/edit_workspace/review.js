/* Paid actions wait for a preview tied to the graph that will be submitted. */
let confirmingRun = false;
async function submitRun(request) {
  if (confirmingRun || project?.job) return;
  confirmingRun = true;
  try {
    if (!["cutout", "export", "compare"].includes(request.operation)) {
      const token = await reviewCost(request);
      if (!token) return;
      request.quote_token = token;
    }
    project = await api("run", request);
    controls(); monitor();
  } finally {
    confirmingRun = false;
  }
}

async function reviewCost(request) {
  const dialog = $("cost-dialog");
  const submit = $("cost-run");
  submit.disabled = true;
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
    const dollars = new Intl.NumberFormat("en-US", {
      style: "currency", currency: "USD", maximumFractionDigits: 4,
    });
    $("cost-amount").textContent = quote.usd === null ? "Estimate unavailable" :
      "Estimated total: " + dollars.format(quote.usd);
    $("cost-basis").textContent = quote.basis;
    $("cost-model").textContent = (modelChoices[request.operation] || []).find(model => model.id === quote.endpoint)?.label || quote.endpoint;
    const funding = { scratchpad: "Your Scratchpad Fal key", comfy: "Existing ComfyUI Fal configuration",
      none: "Connect a Fal key in Settings" };
    const uploads = quote.image_uploads ? quote.image_uploads + (quote.image_uploads === 1 ? " image upload" : " image uploads") : "";
    $("cost-check").textContent = ["One Fal job", uploads, funding[quote.credential_source],
      "Published rates checked " + quote.checked].filter(Boolean).join(" · ");
    $("cost-source").href = quote.source;
    $("cost-source").hidden = false;
    submit.textContent = quote.usd === null ? "Submit with unknown total" : "Submit one Fal job";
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
  download.href = media(stage.file);
  $("mesh-reset").disabled = true;
  $("mesh-status").textContent = "Loading saved model…";
  dialog.showModal();
  try {
    const {loadMeshViewer} = await import("./mesh-viewer.bundle.js");
    if (request !== meshViewRequest) return;
    const viewer = await loadMeshViewer($("mesh-viewport"), download.href);
    if (request !== meshViewRequest) { viewer.dispose(); return; }
    meshViewer = viewer;
    $("mesh-status").textContent = "Drag to orbit. Scroll to zoom. With the viewport focused, use arrow keys and + or −.";
    $("mesh-reset").disabled = false;
  } catch (error) {
    if (request === meshViewRequest) $("mesh-status").textContent = "Could not preview this GLB. " + error.message;
  }
}

$("mesh-dialog").addEventListener("close", () => {
  meshViewRequest++;
  meshViewer?.dispose();
  meshViewer = null;
});
$("mesh-close").onclick = () => $("mesh-dialog").close();
$("mesh-reset").onclick = () => meshViewer?.reset();
