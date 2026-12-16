import {
  AmbientLight, Box3, Color, DirectionalLight, LoadingManager, PerspectiveCamera,
  Scene, Spherical, Vector3, WebGLRenderer,
} from "three";
import {GLTFLoader} from "three/addons/loaders/GLTFLoader.js";
import {OrbitControls} from "three/addons/controls/OrbitControls.js";

export async function loadMeshViewer(host, url) {
  const asset = new URL(url, location.href);
  if (asset.origin !== location.origin) throw new Error("Choose a model saved in Studio Canvas.");
  const response = await fetch(asset, {redirect:"error"});
  if (!response.ok) throw new Error("The saved model could not be read.");
  const loader = new GLTFLoader(new LoadingManager().setURLModifier(resource => {
    if (/^(blob:|data:)/.test(resource)) return resource;
    throw new Error("This GLB references a file outside the saved model.");
  }));
  const {scene: model} = await loader.parseAsync(await response.arrayBuffer(), "");
  const bounds = new Box3().setFromObject(model);
  const size = bounds.getSize(new Vector3()).length();
  if (!Number.isFinite(size) || size <= 0) throw new Error("The file has no visible geometry.");

  const scene = new Scene();
  scene.background = new Color(0x202226);
  scene.add(model, new AmbientLight(0xffffff, 1.5));
  const key = new DirectionalLight(0xffffff, 2.6);
  key.position.set(4, 7, 5);
  const fill = new DirectionalLight(0xc9ddff, 1.3);
  fill.position.set(-5, 2, -4);
  scene.add(key, fill);

  const camera = new PerspectiveCamera(38, 1, size / 1000, size * 100);
  const renderer = new WebGLRenderer({antialias:true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "Interactive 3D model");
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = size * 0.35;
  controls.maxDistance = size * 12;
  const draw = () => renderer.render(scene, camera);
  controls.addEventListener("change", draw);
  const resize = () => {
    const width = Math.max(host.clientWidth, 1);
    const height = Math.max(host.clientHeight, 1);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    draw();
  };
  const reset = () => {
    bounds.getCenter(controls.target);
    const halfFov = Math.atan(Math.tan(camera.fov * Math.PI / 360) * Math.min(1, camera.aspect));
    const distance = size * 0.58 / Math.sin(halfFov);
    camera.position.copy(controls.target).addScaledVector(new Vector3(1, 0.7, 1).normalize(), distance);
    controls.update();
    draw();
  };
  canvas.addEventListener("keydown", event => {
    const orbit = new Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    switch (event.key) {
      case "ArrowLeft": orbit.theta -= 0.2; break;
      case "ArrowRight": orbit.theta += 0.2; break;
      case "ArrowUp": orbit.phi -= 0.15; break;
      case "ArrowDown": orbit.phi += 0.15; break;
      case "=": case "+": orbit.radius /= 1.2; break;
      case "-": orbit.radius *= 1.2; break;
      default: return;
    }
    event.preventDefault();
    camera.position.setFromSpherical(orbit.makeSafe()).add(controls.target);
    controls.update();
  });
  host.append(canvas);
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  reset();
  return {reset, dispose() {
    observer.disconnect();
    controls.dispose();
    const resources = new Set();
    model.traverse(object => {
      if (object.geometry) resources.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (!material) continue;
        resources.add(material);
        for (const value of Object.values(material)) if (value?.isTexture) resources.add(value);
      }
    });
    for (const resource of resources) resource.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  }};
}
