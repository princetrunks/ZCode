// Sando (ShrineTech): ADAPTED copy of the Planner's client/src/lib/model3dViewer.js (Planner 42ca6df39, 2026-11-06). Same code
// except the lines marked "Sando patch" (diff it against the Planner's file to see them; change the Planner's first, then
// re-apply these): the Planner is ANOTHER origin seen from Sando (projects.shrinetech.io next to sando.shrinetech.io, or the
// LAN / Tailscale host :4001), so (1) model files and a .gltf's siblings are fetched from that origin with credentials
// 'include' (the Planner's same-site pp_media cookie), set by setPlannerOrigin(); (2) no bearer is ever sent (Sando's
// localStorage is not the Planner's). Types: model3dViewer.d.ts.
// The 3D model viewer behind ```model3d blocks (2026-11-05). Only ever reached through a dynamic import() from lib/richBlocks.js,
// so three.js and its loaders land in their own chunk; nobody who never opens a model downloads them. Everything is bundled:
// no CDN, no decoder downloads (Draco/KTX2/meshopt GLBs are refused with a message instead), no outside requests at all.
//
// mountViewer(host, model, {onInfo}) → { reset(), setWireframe(on), setBackground('dark'|'light'), setInteractive(on), resize(), dispose(),
//   setLayer(k), setColourBy('filament'|'feature'), setPalette(['#RRGGBB' per filament] | null) }.
// Round 6 (2026-11-06, chat 570: "have the 3D previews be able to show the colors too"): a slicer 3MF (Orca / Elegoo / Bambu
// paint_color) is drawn in its filament colours (lib/threeMfColour.js, parsed in the worker: per-triangle colours, split triangles
// as their sub-triangles), an STL / OBJ / one-colour 3MF is tinted with one filament colour, and a toolpath takes a palette too.
// setPalette(null) = the file's own colours; the card's "Colours" switch (richBlocks.js) passes the loaded spools, or grey (Plain).
// GLB / glTF keep their own materials: setPalette never touches them.
// Round 5 (2026-11-06, the /printer page): a GCODE mode next to the mesh mode. A .gcode (format 'gcode', only reachable from a
// block the printer page builds; Chat's ```model3d never parses to it, lib/model3dSpec.js) is parsed into its toolpath in a Web
// Worker (lib/gcodeWorker.js → lib/gcodeToolpath.js; chunked on the main thread if no worker starts), decimated to the device's
// budget, and drawn as coloured line segments: extrusion only, by filament (or by feature), every layer up to the slider's.
// A viewer starts PASSIVE (setInteractive(false)): the wheel and a finger swipe scroll the chat through it, as with an embedded
// map. Orbit / zoom / pan only work once the card is tapped (richBlocks.js) or in full screen.
// Renders on demand (OrbitControls 'change', resize), never in a loop, so an idle viewer costs nothing. Loading goes through
// the shared-media route (same-origin fetch, the pp_media cookie), and a .gltf's sibling files are mapped through it too.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { formatInfo, siblingUrl } from './model3dSpec.js';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { parseToolpath, chunkText, segmentBudget, vertexColours } from './gcodeToolpath.js';
import { buildColouredMesh, wantedEntry, triangleColours, triangleBudget, paletteFor, PLAIN_HEX } from './threeMfColour.js';

// Sando patch: where the Planner lives ('' = same origin, as in the Planner itself).
let plannerBase = '';
export function setPlannerOrigin(origin) { plannerBase = String(origin || '').replace(/\/+$/, ''); }
const fromPlanner = (u) => (plannerBase && typeof u === 'string' && u.startsWith('/api/') ? plannerBase + u : u);

const BACKGROUNDS = { dark: 0x1a1b26, light: 0xe9ecf5 };
const BASE_COLOR = 0x9aa5ce;

// Embedded GLB textures through <img>, never fetch(blob:) — the CSP has no blob: in connect-src (see lilyAvatar3d.js).
function imageElementTextures(parser) {
  const loader = new THREE.TextureLoader(parser.options.manager);
  loader.setCrossOrigin(plannerBase ? 'use-credentials' : parser.options.crossOrigin);   // Sando patch: cross-origin cookie
  parser.textureLoader = loader;
  return { name: 'pp_image_element_textures' };
}

const REL = 'pp-rel:/';

function manager(modelUrl) {
  const m = new THREE.LoadingManager();
  m.setURLModifier((u) => {
    if (u === modelUrl || /^(?:data|blob):/i.test(u)) return u;
    if (u.startsWith(REL)) return fromPlanner(siblingUrl(modelUrl, u.slice(REL.length))) || 'data:,refused';   // Sando patch
    return 'data:,refused';   // anything else (an outside URL inside a .gltf) is never fetched
  });
  return m;
}

// The pp_media cookie is path-scoped to the media routes (middleware/auth.js MEDIA_COOKIE_PATHS), so the printer's own
// routes (/api/printer/toolpath, round 5) need the bearer, as lilyVrmaPlayer.js sends it. Same-origin paths only.
export const bearerFor = (url) => {
  if (plannerBase || !String(url).startsWith('/api/printer/')) return {};   // Sando patch: never send a bearer
  try { const t = window.localStorage.getItem('token'); return t ? { Authorization: `Bearer ${t}` } : {}; } catch { return {}; }
};

const fetchBuffer = async (url, signal) => {
  const res = await fetch(fromPlanner(url), { credentials: plannerBase ? 'include' : 'same-origin', headers: bearerFor(url), signal });   // Sando patch
  if (!res.ok) throw new Error(res.status === 404 ? 'file not found' : res.status === 403 ? 'not in an allowed folder' : res.status === 413 ? 'file too large' : `HTTP ${res.status}`);
  return res.arrayBuffer();
};

function standardMaterial() {
  return new THREE.MeshStandardMaterial({ color: BASE_COLOR, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide });
}

let worker = null;
let workerSeq = 0;
function inWorker(buffer, budget, kind = 'gcode') {
  if (typeof Worker !== 'function') return Promise.reject(new Error('no worker'));
  if (!worker) worker = new Worker(new URL('./gcodeWorker.js', import.meta.url), { type: 'module' });
  const id = ++workerSeq;
  return new Promise((resolve, reject) => {
    const onMsg = (ev) => {
      if (ev.data?.id !== id) return;
      worker.removeEventListener('message', onMsg);
      worker.removeEventListener('error', onErr);
      if (ev.data.error) reject(new Error(ev.data.error)); else resolve(kind === '3mf' ? ev.data.mesh : ev.data.tp);
    };
    const onErr = (e) => { worker.removeEventListener('message', onMsg); worker.removeEventListener('error', onErr); try { worker.terminate(); } catch { /* gone */ } worker = null; reject(new Error(e?.message || 'worker failed')); };
    worker.addEventListener('message', onMsg);
    worker.addEventListener('error', onErr);
    worker.postMessage({ id, kind, buffer, budget }, [buffer]);
  });
}

/** The toolpath of a G-code buffer: in the worker, else on this thread in ~512 KB steps (so a phone keeps painting). */
async function toolpathOf(buf, signal) {
  const budget = segmentBudget({ deviceMemory: navigator.deviceMemory ?? null, width: Math.min(window.screen?.width || 1024, window.innerWidth || 1024), cores: navigator.hardwareConcurrency || 4 });
  const copy = buf.slice(0);   // the worker takes its buffer; keep ours for the fallback
  try { return await inWorker(copy, budget); } catch (e) {
    if (signal?.aborted) throw e;
    const yieldNow = () => new Promise((r) => setTimeout(r, 0));
    return parseToolpath(chunkText(new TextDecoder().decode(buf)), { budget, onChunk: yieldNow });
  }
}

const deviceInfo = () => ({ deviceMemory: navigator.deviceMemory ?? null, width: Math.min(window.screen?.width || 1024, window.innerWidth || 1024), cores: navigator.hardwareConcurrency || 4 });

/** A slicer 3MF's coloured mesh (worker, else this thread), or null when it has none (three's loader draws it then). */
async function colouredMeshOf(buf, signal) {
  const budget = triangleBudget(deviceInfo());
  try { return await inWorker(buf.slice(0), budget, '3mf'); } catch (e) {
    if (signal?.aborted) throw e;
    const z = unzipSync(new Uint8Array(buf), { filter: (f) => wantedEntry(f.name) });
    const files = {};
    for (const [k, v] of Object.entries(z)) files[k] = strFromU8(v);
    return buildColouredMesh(files, { budget });
  }
}

function paintedObject(m) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
  const file = m.filaments.map((f) => f.color);
  g.setAttribute('color', new THREE.BufferAttribute(triangleColours(m.tool, paletteFor('file', { file, n: m.filaments.length })), 3, true));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.02, side: THREE.DoubleSide }));
  mesh.userData.paint = { tool: m.tool, file, n: Math.max(m.filaments.length, (m.used.at(-1) ?? 0) + 1), used: m.used, painted: m.painted, exact: m.exact, splitTriangles: m.splitTriangles };
  return mesh;
}

function toolpathObject(tp, by = 'filament') {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(tp.positions, 3));
  g.setAttribute('color', new THREE.BufferAttribute(vertexColours(tp, { by }), 3));
  const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true }));
  lines.userData.toolpath = tp;
  return lines;
}

async function loadObject(model, signal) {
  const info = formatInfo(model.format);
  const buf = await fetchBuffer(model.url, signal);
  if (info.loader === 'gcode') {
    const tp = await toolpathOf(buf, signal);
    if (!tp?.segments) throw new Error('the file has no extrusion moves to draw');
    return toolpathObject(tp);
  }
  if (info.loader === 'stl') {
    const geom = new STLLoader().parse(buf);
    if (!geom.attributes.normal) geom.computeVertexNormals();
    const mat = geom.hasColors ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }) : standardMaterial();
    const mesh = new THREE.Mesh(geom, mat);
    if (!geom.hasColors) mesh.userData.tint = true;   // one colour: the filament it prints with
    return mesh;
  }
  if (info.loader === '3mf') {
    // A slicer project (paint_color, parts, filament colours, the production extension's p:path objects, which three's loader
    // does not follow): our own parse. Anything else (core colour groups): three's loader, as before.
    let painted = null;
    try { painted = await colouredMeshOf(buf, signal); } catch (e) { if (signal?.aborted) throw e; painted = null; }
    if (painted?.triangles) return paintedObject(painted);
    const group = new ThreeMFLoader(manager(model.url)).parse(buf);
    group.traverse((o) => {
      if (!o.isMesh) return;
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
      // 3MF without colour groups comes back plain white; give it the viewer's base colour instead (and let it be tinted).
      for (const mat of [].concat(o.material || [])) {
        if (mat?.color && mat.color.getHex() === 0xffffff && !o.geometry.attributes.color) { mat.color.setHex(BASE_COLOR); o.userData.tint = true; }
      }
    });
    return group;
  }
  if (info.loader === 'obj') {
    const group = new OBJLoader().parse(new TextDecoder().decode(buf));
    group.traverse((o) => { if (o.isMesh) { if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals(); o.material = standardMaterial(); o.userData.tint = true; } });
    return group;
  }
  const loader = new GLTFLoader(manager(model.url));
  loader.register(imageElementTextures);
  const gltf = await new Promise((resolve, reject) => loader.parse(buf, REL, resolve, (e) => reject(e instanceof Error ? e : new Error(String(e?.message || e)))));
  return gltf.scene || gltf.scenes?.[0];
}

function countTriangles(root) {
  let n = 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry;
    n += g.index ? g.index.count / 3 : (g.attributes.position?.count || 0) / 3;
  });
  return Math.round(n);
}

function friendlyError(err) {
  const msg = String(err?.message || err || 'could not load');
  if (/DRACO|KHR_draco|meshopt|KTX2|basisu/i.test(msg)) return 'compressed GLB (Draco/meshopt/KTX2) is not supported here';
  return msg.slice(0, 160);
}

export function mountViewer(host, model, { onInfo = () => {}, onError = () => {}, background = 'dark', interactive = false } = {}) {
  const info = formatInfo(model.format);
  if (!info) { onError('not a 3D model'); return { dispose() {}, reset() {}, setWireframe() {}, setBackground() {}, setInteractive() {}, resize() {}, setLayer() {}, setColourBy() {}, setPalette() {} }; }
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'pp-m3d__canvas';
  host.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKGROUNDS[background] ?? BACKGROUNDS.dark);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(1, 1.6, 1.2);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xffffff, 0.6);
  rim.position.set(-1.2, 0.4, -1);
  scene.add(rim);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1e7);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false;
  controls.screenSpacePanning = true;
  const setInteractive = (on) => {
    controls.enabled = !!on;
    renderer.domElement.style.touchAction = on ? 'none' : 'pan-x pan-y';   // OrbitControls sets 'none' on connect
    renderer.domElement.classList.toggle('is-active', !!on);
  };
  setInteractive(interactive);

  let disposed = false;
  let object = null;
  let grid = null;
  let fit = null;   // { center, radius }
  let colourBy = 'filament';
  let palette = null;   // null = the file's own colours
  const paintOf = () => (object?.isMesh && object.userData.paint) || null;
  const tinted = () => { const out = []; object?.traverse((o) => { if (o.isMesh && o.userData.tint) out.push(o); }); return out; };
  const applyPalette = () => {
    const tp = object?.userData?.toolpath;
    if (tp) { object.geometry.setAttribute('color', new THREE.BufferAttribute(vertexColours(tp, { by: colourBy, palette }), 3)); return; }
    const p = paintOf();
    if (p) {
      const pal = palette || paletteFor('file', { file: p.file, n: p.n });
      object.geometry.setAttribute('color', new THREE.BufferAttribute(triangleColours(p.tool, pal), 3, true));
      return;
    }
    for (const o of tinted()) for (const m of [].concat(o.material || [])) m?.color?.set(palette?.[0] || PLAIN_HEX);
  };
  const abort = new AbortController();

  const render = () => { if (!disposed) renderer.render(scene, camera); };
  controls.addEventListener('change', render);

  const resize = () => {
    if (disposed) return;
    const w = host.clientWidth || 320;
    const h = host.clientHeight || 240;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    render();
  };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  ro?.observe(host);

  const reset = () => {
    if (!fit) return;
    const { center, radius } = fit;
    const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.1;
    camera.near = Math.max(radius / 1000, 1e-4);
    camera.far = dist * 20 + radius * 10;
    camera.position.copy(center).add(new THREE.Vector3(0.9, 0.65, 1).normalize().multiplyScalar(dist));
    camera.updateProjectionMatrix();
    controls.target.copy(center);
    controls.update();
    render();
  };

  loadObject(model, abort.signal).then((obj) => {
    if (disposed) return;
    if (!obj) throw new Error('the file has no scene');
    object = obj;
    // Everything in millimetres, Y up: print formats are Z-up mm, glTF is Y-up metres.
    const holder = new THREE.Group();
    holder.add(obj);
    if (info.zUp) obj.rotation.x = -Math.PI / 2;
    holder.scale.setScalar(info.mmPerUnit);
    scene.add(holder);
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(holder);
    if (box.isEmpty()) throw new Error('the file has no geometry');
    const size = box.getSize(new THREE.Vector3());
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    fit = { center: sphere.center, radius: Math.max(sphere.radius, 1e-3) };
    // A floor grid at the model's base, in 10 mm cells (100 mm for big models).
    const span = Math.max(size.x, size.z) * 1.6;
    const cell = span > 600 ? 100 : 10;
    const cells = Math.max(2, Math.min(200, Math.ceil(span / cell)));
    grid = new THREE.GridHelper(cells * cell, cells, 0x565f89, 0x3b4261);
    grid.position.set(sphere.center.x, box.min.y, sphere.center.z);
    scene.add(grid);
    const tp = obj.userData?.toolpath;
    if (tp) {
      // A toolpath's size is its model extrusion (no supports / brim / tower: gcodeToolpath.js), in G-code mm (Z up).
      const b = tp.bounds;
      onInfo({ sizeMm: { x: b.max[0] - b.min[0], y: b.max[1] - b.min[1], z: b.max[2] - b.min[2] }, triangles: 0,
        toolpath: { layers: tp.layers, segments: tp.segments, minLen: tp.minLen, truncated: tp.truncated, colours: tp.colours, layerZ: Array.from(tp.layerZ) },
        colours: { kind: 'toolpath', file: tp.colours.slice(), n: tp.colours.length, used: Array.from(new Set(tp.tool)).sort((a, c) => a - c) } });
    } else {
      // Readout: width (x) × depth (z) × height (y) in mm.
      const p = paintOf();
      const colours = p ? { kind: 'paint', file: p.file, n: p.n, used: p.used, painted: p.painted, exact: p.exact, splitTriangles: p.splitTriangles }
        : tinted().length ? { kind: 'tint', file: [], n: 1, used: [0] } : null;   // null: a GLB / coloured STL keeps its own colours
      onInfo({ sizeMm: { x: size.x, y: size.z, z: size.y }, triangles: countTriangles(obj), colours });
    }
    if (palette) applyPalette();
    reset();
  }).catch((err) => { if (!disposed && err?.name !== 'AbortError') onError(friendlyError(err)); });

  resize();

  return {
    reset,
    resize,
    setInteractive,
    /** Toolpath only: draw layers 1..k (the slider). */
    setLayer(k) {
      const tp = object?.userData?.toolpath;
      if (!tp?.layers) return;
      const i = Math.max(1, Math.min(tp.layers, Math.round(k)));
      object.geometry.setDrawRange(0, tp.layerEnds[i - 1] * 2);
      render();
    },
    /** Toolpath only: colour by filament (the file's own colours) or by feature (walls, infill, supports…). */
    setColourBy(by) {
      colourBy = by === 'feature' ? 'feature' : 'filament';
      if (!object?.userData?.toolpath) return;
      applyPalette();
      render();
    },
    /** Colour per filament index ('#RRGGBB'), or null for the file's own colours (Plain = every entry the viewer's grey). */
    setPalette(hexes) {
      palette = Array.isArray(hexes) && hexes.length ? hexes.slice() : null;
      if (!object) return;
      applyPalette();
      render();
    },
    setWireframe(on) {
      object?.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material || [])) if (m) m.wireframe = !!on; });
      render();
    },
    setBackground(name) {
      scene.background = new THREE.Color(BACKGROUNDS[name] ?? BACKGROUNDS.dark);
      render();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      abort.abort();
      ro?.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        o.geometry?.dispose?.();
        for (const m of [].concat(o.material || [])) {
          if (!m) continue;
          for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
          m.dispose?.();
        }
      });
      renderer.dispose();
      renderer.forceContextLoss?.();
      renderer.domElement.remove();
    },
  };
}
