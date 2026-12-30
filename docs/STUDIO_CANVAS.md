# Scratchpad for ComfyUI Desktop

Open **Scratchpad** in the ComfyUI Desktop sidebar, then **Open Scratchpad**. Draw with the pen, drop a local image, use **Open image**, or launch one of the six **Workshop templates** directly from the start screen or **Templates** header button. The Desktop profile keeps one draft and one recoverable previous sketch. **Clear sketch** starts a blank sheet. **Restore cleared sketch** brings the previous one back. **Save as Project** asks for a name and uses the sketch as the project's source.

Open a saved project from the **Project** picker. **Move to Trash** hides the project and **Trash → Restore** brings back its source, masks, layout, and stages. Projects start in **Studio Spine** mode (`Source → Render A / Render B → Selected result → Masked edit → Export`) or **Freeform** mode (`Source` + drag-wired recipe cards; switch anytime with the **Studio Spine / Freeform** toolbar toggle).

## Freeform wiring, Fan-Out, and Glass Box ("Open in ComfyUI")

- **Drag-to-wire:** Drag from any card's right output dot (`.port.out`) onto another card's input dot to connect images (or connect **LLM Design Partner** text outputs into downstream prompts). Drop onto empty canvas to add and auto-position a new card at the drop coordinates. Click a wire and press `Delete`/`Backspace` (or double-click it) to disconnect.
- **Undo / Redo & Tidy canvas:** Use toolbar **Undo** / **Redo** (`Ctrl+Z` / `Ctrl+Y`) and **Tidy canvas** for topological auto-layout.
- **Fan out models…:** Click **Fan out models…** on **Source** (or **Fan out prompt…** on an **LLM Design Partner** card) to spawn 2–4 models side-by-side with an optional auto-wired **Comparison board**.
- **Open in ComfyUI (Glass Box):** Click **Open in ComfyUI** on any card or saved stage to convert its underlying pipeline into a left-to-right ComfyUI workflow graph and load it directly onto the native ComfyUI canvas (or download `.comfyui.json` when running standalone).

## Providers and zero-cost local tools

- Open **Settings** to manage **Fal** and optional **Google Gemini (AI Studio)** keys. Keys are saved in Windows Credential Manager or macOS Keychain and excluded from `.scratchpad.zip` bundles.
- **Local · Free** recipes (`Local Canny Edges`, `Local Lanczos Upscale`, `Crop / Detail`, `Collage / Moodboard`, `Cut out selection`, `Comparison board`, `Extract Last Frame`, and `Join Video Clips`) execute locally without provider fees or cost confirmation prompts.

## Add and connect recipes

Use **Start with text** to name a prompt-based project and open the one-image or four-variation recipe. In any saved project, both recipes are also on the **Generate** shelf. The four-image card shows the latest batch as a 2×2 grid. Earlier images remain in **Saved stages**.

Use **Send to…** on an image to open compatible recipes. Selecting one adds a card linked to that specific image. Each card's input picker can change the link. **Pick** makes an image the main Selected result, which is followed by cards that use the **Selected result** input. Run downstream cards individually after reviewing their inputs and costs.

Paid cards store their own **Model** selection and name it in **Review cost**. Open **Browse models** on a card to search its compatible choices, or open **Fal Catalog** in the header to discover active models across categories. Catalog-only entries link to their Fal pages. Text to Image ×4 offers FLUX.1 Schnell, FLUX.1 Krea, FLUX.1 Dev, and Z-Image Turbo. The single-image card also offers Krea 3 and Nano Banana 3. The video card offers Seedance 2.5 US, Global, and Flash. The 3D card offers Trellis 2 and Meshy 7.1 and 7.5. Saved links survive a model change.

| Card | Input and behavior | Execution |
| --- | --- | --- |
| Text to Image | Generate one still from a prompt without an input image. | Fal, FLUX.1 Schnell |
| Text to Image ×4 | Generate four independently selectable stills in one request. | Fal, FLUX.1 Schnell |
| Reference render | Pick a source and upload a look reference. Keep subject/camera instructions separate from borrowed style. | Fal, FLUX.2 Pro Edit |
| Sketch to Render | Start from **Sketch to Render** on an unsaved sketch, or add the recipe to a project. Name the project, choose the render direction and a model, and optionally upload a style image. The card shows the source beside the completed render. | Fal, selectable image-edit model |
| Material study | Pick an image, review its selection, describe a finish. The local compositor restores unselected pixels. | Fal + local composite |
| Remove an object | Pick an image and paint the object, including affected shadows. Review the generated repair. | Fal, Nano Banana 3 + local composite |
| Remove background | Create transparent output and retain alpha as a correctable selection. | Fal, BiRefNet V2 |
| Find a region | Enter a phrase, then review/correct the returned mask. Text can miss architectural surfaces. | Fal, SAM 3 |
| Cut out selection | White keeps the subject; black becomes transparent. | Local |
| Comparison board | Pick two to four saved images. Order is left to right, then top to bottom. | Local |
| Upscale final | Enlarge the approved image 2× with Topaz. Check glazing, signage, joints, and edges. | Fal |
| Still to video | Follow the selected still, describe restrained motion, generate one 4-second 480p-bucket silent MP4. | Fal, Seedance 2.5 US |
| Image to 3D | Follow the selected still or choose an isolated subject. Request a preview GLB at 512 geometry / 1K texture. | Fal, Trellis 2 |

## Video and 3D

Open **Inspect 3D model** on a completed mesh card, or select the mesh in **Saved stages**. Drag to orbit, scroll to zoom, or focus the viewport and use the arrow keys and + or −. The viewer reads the saved, self-contained GLB locally. Models that require external resources or additional compression decoders can still be downloaded.

Every paid action in Studio Canvas opens a cost review. Estimates use published Fal prices checked December 16, 2026 and describe the billing basis. The review states when the total depends on provider metering. Confirming submits one job. The backend checks that the graph still matches the estimate, and records the reviewed estimate with the request. Local operations run directly.

Use **Video** or **3D** on Selected result, or add either card from **Motion / 3D**. Their default **Selected result** input follows the main selection. Pick a specific saved image to pin a card to that image. Architecture, interiors, product design, artwork, props, furniture, and sculpture use the same two recipes. Motion instructions describe what moves; the 3D model consumes the image without a text prompt.

**Check setup · local** verifies the image and installed adapter and builds the request. It returns the planned scope of one image upload and one provider job without submitting either. **Generate** opens cost review. The video preset targets a silent 4-second H.264 MP4 at the 480p tier. The mesh preset targets one preview GLB. [Seedance inputs](https://fal.ai/models/bytedance/seedance-2.5/us/image-to-video/api) · [Trellis inputs](https://fal.ai/models/fal-ai/trellis-2/api)

For 3D, isolate one subject using the existing background-removal/cutout tools when the scene is busy. Transparent cutouts are flattened onto white locally before RGB upload. Hidden surfaces are inferred. Review shape, scale, texture, and topology before using a mesh in another application; this is a visual reconstruction.

Completed MP4/GLB files are saved with the project alongside the request, source identity, history, byte count, SHA-256, and requested/observed facts. Video cards provide local playback and MP4 download. Mesh cards show the source thumbnail and open the interactive model viewer. MP4 container checks and GLB 2 container/scene checks run locally. Video duration, dimensions, codec, and audio are probed with ffprobe or ComfyUI's PyAV decoder. Missing decoder facts remain unverified. The first building clip and mesh are documented in the [live review](LIVE_MEDIA_REVIEW_2026-12-15.md).

If downloading a completed result fails, the saved job retains its media URL. **Retry completed media download · local** retries saving that same output. It never starts another generation, and automatic polling does not repeatedly retry downloads. MP4/GLB results are kept out of still-image pickers and the mask editor.

Use **Review selection** on a recipe card to select its input in the main path and open the mask editor. Each original-size image keeps a separate mask. The full-size edit composite is checked against its actual parent image; every pixel outside a zero-valued mask must remain identical. This guarantee applies before upscale.

**Use result for next edit** selects an original-size completed result in the main path. Use another card's input picker to chain a saved result without changing the main selection. Upscaled images and comparison boards can be delivered or enlarged; finish masked editing at the original size first.

Drag card titles to rearrange. Drag the background to pan and scroll to zoom. **Fit canvas** shows an overview. **Focus a card** restores a useful reading scale. Removing a recipe card leaves its completed stages in **Saved stages**.

## Install or update

Use the [beta setup guide](SCRATCHPAD_BETA.md) to install the extension. It replaces the previous Scratchpad extension in place so existing projects remain available. Scratchpad’s model catalog and adapters are internal to the extension.

## Scratchpad tester beta

The ComfyUI Desktop beta has bring-your-own-key settings and portable project bundles. Windows Credential Manager or macOS Keychain stores the key for the local user, and Scratchpad uses it only for its own jobs. An existing ComfyUI Fal configuration remains available until the user connects or disconnects in Scratchpad. Sketching, project management, catalog browsing, and media review work before connecting a key. Bundles contain assets, recipe inputs, model choices, and saved stages with estimates when available.

See [tester installation and sharing](SCRATCHPAD_BETA.md). Keep recipe interfaces separate from engine adapters as Scratchpad moves toward a standalone app. A catalog refresh can discover new models immediately. Adding a model to a paid recipe requires checking the endpoint's input schema, output type, batch limits, and cost behavior.

The local viewer bundle uses Three.js 0.187.0 and its MIT license is packaged beside it. To rebuild, install `three@0.187.0` and `esbuild@0.28.2` in the build environment and bundle `web/edit_workspace/mesh-viewer.js` with `esbuild --bundle --format=esm --minify --legal-comments=eof --outfile=web/edit_workspace/mesh-viewer.bundle.js`.
