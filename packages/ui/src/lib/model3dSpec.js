// Sando (ShrineTech): VERBATIM copy of the Planner's client/src/lib/model3dSpec.js (Planner ef316da4a, 2026-11-06) — keep the two identical;
// change it there first, then copy. Types: model3dSpec.d.ts.
// 3D models inline in a chat reply (Chat, Dive In, /lily; 2026-11-05, Chuck: "so I can inspect the 3d models").
// Pure helpers (no DOM, no three.js): parse a ```model3d block, map a file to the Planner URL that serves it, pick the loader
// by extension, and format the readouts. lib/richBlocks.js draws the card; lib/model3dViewer.js (its own lazy chunk, three.js)
// draws the model.
//
//   ```model3d {"src": "fab/torii/torii_70mm.stl", "label": "Torii 70 mm"}
//   ```model3d fab/torii/torii_70mm.stl                       (a bare src works too)
// A src is a file in an allowlisted shared folder ("<folder>/<file>", or its full forge path such as
// ~/Desktop/Mac_Phoenix_Shared/Fab/torii/torii_70mm.stl), served by GET /api/lily/media/shared (owner only), or a Planner media
// path (/api/lily/media/…, /api/attachments/file/…). Outside URLs are refused: a reply must not make the browser fetch from a
// third party. A Planner media link to a model ([x](src), ![x](src) or the bare URL) becomes the same block (lib/inlineMedia.js).

export const MODEL_EXT = /\.(glb|gltf|stl|3mf|obj)$/i;

// Print files (STL / 3MF / OBJ from a slicer or CAD) are millimetres; glTF is metres by spec.
const FORMATS = {
  glb: { loader: 'gltf', mmPerUnit: 1000, zUp: false },
  gltf: { loader: 'gltf', mmPerUnit: 1000, zUp: false },
  stl: { loader: 'stl', mmPerUnit: 1, zUp: true },
  '3mf': { loader: '3mf', mmPerUnit: 1, zUp: true },
  obj: { loader: 'obj', mmPerUnit: 1, zUp: false },
  // Round 5 (the /printer page's toolpath view): G-code is mm, Z up. Only toolpathSpec() below ever yields it.
  gcode: { loader: 'gcode', mmPerUnit: 1, zUp: true },
};

// The one place a toolpath is served (routes/printer.js GET /toolpath, owner only): ?rel=<Fab file> or ?stored=<printer file>.
const TOOLPATH_URL = /^\/api\/printer\/toolpath\?(?:rel|stored)=[^#]+$/;

const PLANNER_MEDIA = /^\/api\/(?:lily\/media|attachments\/file)\//;
const SHARED_PREFIX = '/api/lily/media/shared?p=';

function decodeSafe(s) { try { return decodeURIComponent(s); } catch { return s; } }

/** The file path a src or URL names (the p= of a shared URL, else the path without its query). */
export function modelPathOf(srcOrUrl) {
  const s = String(srcOrUrl ?? '').replace(/&amp;/g, '&');
  const p = /[?&]p=([^&#]+)/.exec(s);
  return decodeSafe((p ? p[1] : s.split(/[?#]/)[0]).replace(/\+/g, ' '));
}

/** 'glb' | 'gltf' | 'stl' | '3mf' | 'obj' | null. */
export function modelFormatOf(srcOrUrl) {
  const m = MODEL_EXT.exec(modelPathOf(srcOrUrl));
  return m ? m[1].toLowerCase() : null;
}

export const formatInfo = (fmt) => FORMATS[fmt] || null;

export const isModelPath = (srcOrUrl) => !!modelFormatOf(srcOrUrl);

/** src → { ok: true, url, format } | { ok: false, error }. */
export function model3dUrl(src) {
  const s = String(src ?? '').trim();
  if (!s) return { ok: false, error: 'no file' };
  if (s.includes('..')) return { ok: false, error: 'not in an allowed folder' };
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('//')) return { ok: false, error: 'only Planner files open here' };
  const format = modelFormatOf(s);
  if (!format) return { ok: false, error: 'not a 3D model (glb, gltf, stl, 3mf, obj)' };
  if (s.startsWith('/api/')) {
    if (!PLANNER_MEDIA.test(s)) return { ok: false, error: 'only Planner files open here' };
    return { ok: true, url: s.replace(/&amp;/g, '&').replace(/[?&]dl=1$/, ''), format };
  }
  return { ok: true, url: `${SHARED_PREFIX}${encodeURIComponent(s)}`, format };
}

const fileName = (s) => String(s || '').split(/[\\/]/).filter(Boolean).pop() || String(s || '');

/**
 * ```model3d body → { ok: true, model: {src, url, format, label, file} } | { ok: false, error }.
 * { toolpath: true } is set ONLY by a block the /printer page builds itself (data-m3d-toolpath, never Chat's markdown, which
 * escapes HTML): then a {"toolpath": "/api/printer/toolpath?…", "label"} body opens in the viewer's gcode mode. Chat's
 * ```model3d is unchanged: a .gcode or a toolpath URL there is still "not a 3D model".
 */
export function parseModel3dSpec(body, { toolpath = false } = {}) {
  const text = String(body ?? '').trim();
  if (toolpath) {
    let raw;
    try { raw = JSON.parse(text); } catch { raw = null; }
    if (raw && typeof raw === 'object' && typeof raw.toolpath === 'string') {
      const url = raw.toolpath.replace(/&amp;/g, '&');
      if (!TOOLPATH_URL.test(url) || url.includes('..')) return { ok: false, error: 'only Planner toolpaths open here' };
      const file = String(raw.file || raw.label || 'toolpath.gcode').slice(0, 200);
      return { ok: true, model: { src: url, url, format: 'gcode', file, label: String(raw.label || file).slice(0, 200), toolpath: true } };
    }
  }
  let raw;
  if (/^[{"]/.test(text)) {
    try { raw = JSON.parse(text); } catch (e) { return { ok: false, error: `not valid JSON (${e.message})` }; }
  } else raw = { src: text.split('\n')[0].trim() };
  if (typeof raw === 'string') raw = { src: raw };
  if (!raw || typeof raw !== 'object' || !raw.src) return { ok: false, error: 'needs a "src"' };
  const u = model3dUrl(raw.src);
  if (!u.ok) return { ok: false, error: u.error };
  const file = fileName(modelPathOf(raw.src));
  return { ok: true, model: { src: String(raw.src), url: u.url, format: u.format, file, label: String(raw.label || file).slice(0, 200) } };
}

/** The printer page's toolpath block body: { toolpath: url, label, file }. */
export function toolpathSpec({ rel = null, stored = null, bytes = null, label = '', file = '' } = {}) {
  const q = rel ? `rel=${encodeURIComponent(rel)}` : stored ? `stored=${encodeURIComponent(stored)}${bytes ? `&bytes=${Number(bytes) | 0}` : ''}` : '';
  if (!q) return null;
  const name = file || String(rel || stored).split('/').pop();
  return JSON.stringify({ toolpath: `/api/printer/toolpath?${q}`, label: label || name, file: name });
}

/** The ```model3d source for a Planner media URL (inline links become the same block). */
export function model3dSourceFor(url, label = '') {
  return JSON.stringify(label ? { src: url, label } : { src: url });
}

/**
 * Where a .gltf's relative resource (its .bin, its textures) lives: next to the .gltf, through the same shared route.
 * `ref` is what the loader asks for ('scene.bin', 'textures/a.png'); null = refuse (outside URL, '..', absolute path).
 */
export function siblingUrl(modelUrl, ref) {
  const r = String(ref ?? '');
  if (/^(?:data|blob):/i.test(r)) return r;
  if (!r || /^[a-z][a-z0-9+.-]*:/i.test(r) || r.startsWith('/') || r.includes('..') || r.includes('\\')) return null;
  const s = String(modelUrl ?? '');
  if (!s.startsWith(SHARED_PREFIX)) return null;
  const p = modelPathOf(s);
  const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '';
  return `${SHARED_PREFIX}${encodeURIComponent(dir + decodeSafe(r))}`;
}

const fmt1 = (n) => (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2));

/** "70.0 × 12.3 × 55.0 mm" (width × depth × height), or cm/m for large models. sizeMm = {x, y, z} with z = height. */
export function formatSizeMm(sizeMm) {
  const v = [sizeMm?.x, sizeMm?.y, sizeMm?.z].map((n) => (Number.isFinite(n) ? Math.abs(n) : 0));
  const max = Math.max(...v);
  if (max >= 10000) return `${v.map((n) => fmt1(n / 1000)).join(' × ')} m`;
  return `${v.map(fmt1).join(' × ')} mm`;
}

export const formatTriangles = (n) => `${Math.round(Number(n) || 0).toLocaleString('en-US')} triangles`;

export const formatBytes = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n | 0} B`);
