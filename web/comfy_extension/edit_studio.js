import { app } from "../../scripts/app.js";

let frame;
let fullscreen;
let frameParent;
function restore() {
  if (!fullscreen) return;
  if (frameParent && frame) frameParent.append(frame);
  fullscreen.remove();
  fullscreen = null;
}
function expand() {
  if (fullscreen || !frame) return;
  const panel=document.createElement("div");
  Object.assign(panel.style,{position:"fixed",inset:"0",zIndex:"9999",background:"#000",display:"flex",flexDirection:"column"});
  const close=document.createElement("button");close.textContent="Return to ComfyUI canvas";
  Object.assign(close.style,{padding:"12px",background:"#111",color:"#fff",border:"1px solid #444",cursor:"pointer"});
  frameParent=frame.parentElement;
  close.onclick=restore;
  panel.append(close,frame);document.body.append(panel);fullscreen=panel;
  close.focus();
}
app.registerExtension({
  name:"Scratchpad.Canvas",
  async setup() {
    app.extensionManager.registerSidebarTab({
      id:"scratchpad",icon:"icon-[lucide--image]",title:"Scratchpad",tooltip:"Scratchpad",type:"custom",
      render(element) {
        if(!frame) {
          frame=document.createElement("iframe");frame.src="/edit-workspace/";frame.title="Scratchpad";
          Object.assign(frame.style,{width:"100%",height:"100%",minHeight:"700px",border:"none",flex:"1"});
        }
        Object.assign(element.style,{height:"100%",display:"flex",flexDirection:"column"});
        const open=document.createElement("button");open.textContent="Open Scratchpad";
        Object.assign(open.style,{padding:"16px",background:"#111",color:"#fff",border:"1px solid #333",cursor:"pointer"});
        open.onclick=expand;element.append(open,frame);
      }
    });
    window.addEventListener("message", async event => {
      if (event.origin !== location.origin || event.source !== frame?.contentWindow) return;
      if (event.data?.type === "edit-studio-expand") {
        expand();
      } else if (event.data?.type === "scratchpad-open-graph" && event.data.graph) {
        if (fullscreen) restore();
        try {
          await app.loadGraphData(
            event.data.graph,
            true,
            true,
            event.data.title || "Scratchpad Workflow"
          );
        } catch {
          await app.loadGraphData(event.data.graph);
        }
      }
    });
  }
});
