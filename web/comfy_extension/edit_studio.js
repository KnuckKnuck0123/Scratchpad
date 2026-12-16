import { app } from "../../scripts/app.js";

let frame;
let fullscreen;
function expand() {
  if (fullscreen) return;
  const panel=document.createElement("div");
  Object.assign(panel.style,{position:"fixed",inset:"0",zIndex:"9999",background:"#000",display:"flex",flexDirection:"column"});
  const close=document.createElement("button");close.textContent="Return to ComfyUI canvas";
  Object.assign(close.style,{padding:"12px",background:"#111",color:"#fff",border:"1px solid #444",cursor:"pointer"});
  const parent=frame.parentElement;
  const restore=()=>{parent.append(frame);panel.remove();fullscreen=null;};
  close.onclick=restore;
  panel.append(close,frame);document.body.append(panel);fullscreen=panel;
  close.focus();
}
app.registerExtension({
  name:"GRW.EditStudio",
  async setup() {
    app.extensionManager.registerSidebarTab({
      id:"grw-edit-studio",icon:"icon-[lucide--image]",title:"Scratchpad",tooltip:"Scratchpad",type:"custom",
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
    window.addEventListener("message",event=>{
      if(event.origin===location.origin && event.source===frame?.contentWindow && event.data?.type==="edit-studio-expand")expand();
    });
  }
});
