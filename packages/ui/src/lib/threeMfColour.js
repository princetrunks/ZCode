// Sando (ShrineTech): VERBATIM copy of the Planner's client/src/lib/threeMfColour.js (Planner 483875262, 2026-11-06) — keep the two identical;
// change it there first, then copy. Types: none (only reached from model3dViewer.js / model3dColours.js).
// 3MF colours for the 3D viewer (round 6, 2026-11-06, chat 570: "have the 3D previews be able to show the colors too"). Pure: no DOM,
// no three.js, so it runs in lib/gcodeWorker.js, on the main thread as a fallback, and under node --test.
//
// What it reads (OrcaSlicer / ElegooSlicer / Bambu Studio project files; PrusaSlicer's older attribute too):
//   3D/3dmodel.model           build items (+ transform) → objects; an object is a <mesh> or <components> that point at
//                              another model file (p:path, the 3MF production extension: 3D/Objects/Object_1_1.model).
//   <triangle … paint_color="…">  MMU segmentation per triangle (PrusaSlicer: slic3rpe:mmu_segmentation, same encoding).
//   Metadata/model_settings.config  per object / part: the extruder of its unpainted triangles, and the part subtype
//                              (modifiers, blockers and negative volumes are not drawn).
//   Metadata/slice_info.config <filament id="1" color="#9FD3E6" type="PLA"> (the sliced file's own filaments)
//   Metadata/project_settings.config  "filament_colour": ["#…", …] (every filament of the project)
//
// The paint string is OrcaSlicer's TriangleSelector serialization, decoded exactly as OrcaSlicer v2.3.0 does it:
//   - src/libslic3r/Model.cpp:3366 FacetsAnnotation::set_triangle_from_string: the hex string is read RIGHT TO LEFT, one
//     nibble per character, each nibble's bits pushed low bit first.
//   - src/libslic3r/TriangleSelector.cpp:1705 TriangleSelector::deserialize: per node, code = next nibble;
//     split_sides = code & 0b11. A leaf (0 split sides) has state code >> 2, or, when code & 0b1100 == 0b1100, state =
//     next nibble + 3 (states 3..18). A split node has special_side = code >> 2 and split_sides + 1 children, which follow
//     in REVERSE order (child_idx = total - processed - 1, "for compatibility with PrusaSlicer 2.3.1", :1659).
//     A state above the number of extruders becomes NONE (:1751, BBS "state > max_ebt").
//   - TriangleSelector.cpp:1323 perform_split: the child triangles (below, splitNode), with every new vertex the plain midpoint
//     of its edge (:707 triangle_midpoint_or_allocate, 0.5 * (a + b)).
//   - TriangleSelector.hpp:13 EnforcerBlockerType: state 0 = NONE (the volume's own extruder), state n = extruder n (1-based).
//
// Output: a NON-indexed triangle soup in model millimetres (Z up, build transform applied) with smooth normals (each split
// sub-triangle interpolates its parent's vertex normals, so it shades exactly like the mesh it came from) and ONE filament index
// per drawn triangle. Colours are applied later (triangleColours) so the viewer's colour switch never re-parses the file.
// Over the device's triangle budget, split triangles are drawn whole in the state that covers most of their area (majority).

const NONE = 0;

/** "#RRGGBB" | null. */
export const hexOf = (c) => { const m = /^#?([0-9a-f]{6})/i.exec(String(c ?? '').trim()); return m ? `#${m[1].toUpperCase()}` : null; };

// ── The paint string ───────────────────────────────────────────────────────────────────────────────────────────────────
/** A paint string → its tree: { state } (leaf) | { splits, special, children: [node…] }, or null when it is not valid hex. */
export function decodePaint(str) {
  const s = String(str ?? '').trim().toUpperCase();
  if (!s || !/^[0-9A-F]+$/.test(s)) return null;
  let i = s.length;   // read right to left
  const next = () => { if (i <= 0) throw new Error('short'); i -= 1; return parseInt(s[i], 16); };
  const node = (depth) => {
    if (depth > 24) throw new Error('deep');
    const code = next();
    const splits = code & 0b11;
    if (!splits) return { state: (code & 0b1100) === 0b1100 ? next() + 3 : code >> 2 };
    const n = splits + 1;
    const children = new Array(n);
    for (let k = n - 1; k >= 0; k -= 1) children[k] = node(depth + 1);
    return { splits, special: splits === 3 ? 0 : code >> 2, children };
  };
  try { return node(0); } catch { return null; }
}

/** Number of leaf triangles a decoded tree draws. */
export function leafCount(tree) {
  if (!tree) return 1;
  if (!tree.children) return 1;
  let n = 0;
  for (const c of tree.children) n += leafCount(c);
  return n;
}

const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

/**
 * The child triangles of a split node, as TriangleSelector::perform_split makes them. v = the node's three corners (any
 * vector type with 3 components: positions, or barycentric weights). → [[a, b, c] × (splits + 1)], in children[] order.
 */
export function splitNode(node, v) {
  const s = node.special;
  const vs = [v[s % 3], v[(s + 1) % 3], v[(s + 2) % 3]];
  if (node.splits === 1) {
    // verts.insert(begin + 2, midpoint(verts[2], verts[1])) → [0, 1, m, 2]
    const a = [vs[0], vs[1], mid(vs[2], vs[1]), vs[2]];
    return [[a[0], a[1], a[2]], [a[2], a[3], a[0]]];
  }
  if (node.splits === 2) {
    // insert(begin + 1, mid(1, 0)), then insert(begin + 4, mid(0, 3)) → [0, m01, 1, 2, m02]
    const a = [vs[0], mid(vs[1], vs[0]), vs[1], vs[2]];
    a.splice(4, 0, mid(a[0], a[3]));
    return [[a[0], a[1], a[4]], [a[1], a[2], a[4]], [a[2], a[3], a[4]]];
  }
  // 3 sides: [0, m01, 1, m12, 2, m20]
  const a = [vs[0], mid(vs[1], vs[0]), vs[1]];
  a.push(mid(vs[2], a[2]), vs[2]);
  a.push(mid(a[0], a[4]));
  return [[a[0], a[1], a[5]], [a[1], a[2], a[3]], [a[3], a[4], a[5]], [a[1], a[3], a[5]]];
}

/** Walk a tree's leaves: emit(state, a, b, c) with the leaf's corners in the same vector space as v. */
export function eachLeaf(tree, v, emit) {
  if (!tree || !tree.children) { emit(tree ? tree.state : NONE, v[0], v[1], v[2]); return; }
  const kids = splitNode(tree, v);
  for (let k = 0; k < kids.length; k += 1) eachLeaf(tree.children[k], kids[k], emit);
}

/** The state that covers most of the triangle's area (exact: each child's share of its parent is fixed by the split). */
export function majorityState(tree) {
  if (!tree || !tree.children) return tree ? tree.state : NONE;
  const area = new Map();
  const B = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  eachLeaf(tree, B, (st, a, b, c) => {
    // Area in barycentric space ∝ real area (an affine map).
    const ux = b[0] - a[0], uy = b[1] - a[1], wx = c[0] - a[0], wy = c[1] - a[1];
    const ar = Math.abs(ux * wy - uy * wx);
    area.set(st, (area.get(st) || 0) + ar);
  });
  let best = NONE, top = -1;
  for (const [st, ar] of area) if (ar > top + 1e-12) { best = st; top = ar; }
  return best;
}

// ── The 3MF package ────────────────────────────────────────────────────────────────────────────────────────────────────
const attr = (s, name) => {
  const re = new RegExp(`(?:^|\\s)${name.replace(/[:.]/g, '\\$&')}\\s*=\\s*"([^"]*)"`);
  const m = re.exec(s);
  return m ? m[1] : null;
};

/** A 3MF transform ("m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32", row vectors: p' = p · M) → 12 numbers, or identity. */
export function parseTransform(t) {
  const n = String(t ?? '').trim().split(/\s+/).map(Number);
  return n.length === 12 && n.every(Number.isFinite) ? n : [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
}
/** a then b (apply a first). */
export function mulTransform(a, b) {
  const out = new Array(12);
  for (let r = 0; r < 4; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      let v = r === 3 ? b[9 + c] : 0;
      for (let k = 0; k < 3; k += 1) v += a[r * 3 + k] * b[k * 3 + c];
      out[r * 3 + c] = v;
    }
  }
  return out;
}

/** One model file → { objects: Map(id → { mesh: {vtext, ttext} | null, components: [{objectid, path, transform}] }), build: [{objectid, transform}] }. */
export function parseModelFile(text) {
  const s = String(text ?? '');
  const objects = new Map();
  let at = 0;
  for (;;) {
    const o = s.indexOf('<object', at);
    if (o < 0) break;
    const headEnd = s.indexOf('>', o);
    if (headEnd < 0) break;
    const head = s.slice(o, headEnd);
    const selfClosed = s[headEnd - 1] === '/';
    const end = selfClosed ? headEnd : s.indexOf('</object>', headEnd);
    const body = selfClosed ? '' : s.slice(headEnd + 1, end < 0 ? s.length : end);
    at = end < 0 ? s.length : end + 1;
    const id = attr(head, 'id');
    if (id == null) continue;
    const obj = { type: attr(head, 'type') || 'model', mesh: null, components: [] };
    const v0 = body.indexOf('<vertices'), v1 = body.indexOf('</vertices>');
    const t0 = body.indexOf('<triangles'), t1 = body.indexOf('</triangles>');
    if (v0 >= 0 && v1 > v0 && t0 >= 0) obj.mesh = { vtext: body.slice(v0, v1), ttext: body.slice(t0, t1 < 0 ? body.length : t1) };
    for (const m of body.matchAll(/<component\s([^>]*?)\/?>/g)) {
      obj.components.push({ objectid: attr(m[1], 'objectid'), path: attr(m[1], 'p:path'), transform: parseTransform(attr(m[1], 'transform')) });
    }
    objects.set(String(id), obj);
  }
  const build = [];
  const b0 = s.indexOf('<build');
  if (b0 >= 0) {
    for (const m of s.slice(b0).matchAll(/<item\s([^>]*?)\/?>/g)) {
      if (attr(m[1], 'printable') === '0') continue;
      build.push({ objectid: attr(m[1], 'objectid'), path: attr(m[1], 'p:path'), transform: parseTransform(attr(m[1], 'transform')) });
    }
  }
  return { objects, build };
}

/** Vertex / triangle text → { pos: Float64Array, tri: Int32Array, paint: [string|null] }. */
export function parseMesh(mesh) {
  const vs = [];
  for (const m of mesh.vtext.matchAll(/<vertex\s([^>]*?)\/?>/g)) {
    vs.push(Number(attr(m[1], 'x')), Number(attr(m[1], 'y')), Number(attr(m[1], 'z')));
  }
  const nv = vs.length / 3;
  const tri = [];
  const paint = [];
  for (const m of mesh.ttext.matchAll(/<triangle\s([^>]*?)\/?>/g)) {
    const a = m[1];
    const i0 = Number(attr(a, 'v1')), i1 = Number(attr(a, 'v2')), i2 = Number(attr(a, 'v3'));
    if (![i0, i1, i2].every((i) => Number.isInteger(i) && i >= 0 && i < nv)) continue;
    tri.push(i0, i1, i2);
    paint.push(attr(a, 'paint_color') ?? attr(a, 'slic3rpe:mmu_segmentation'));
  }
  return { pos: Float64Array.from(vs), tri: Int32Array.from(tri), paint };
}

/**
 * Metadata/model_settings.config → Map(objectId → { extruder (1-based), parts: Map(partId → { extruder, subtype }) }).
 * A part's extruder falls back to its object's, an object's to 1.
 */
export function parseModelSettings(text) {
  const out = new Map();
  const s = String(text ?? '');
  for (const m of s.matchAll(/<object\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/object>/g)) {
    const body = m[2];
    const partsAt = body.indexOf('<part');
    const own = partsAt >= 0 ? body.slice(0, partsAt) : body;
    const ex = /<metadata\s+key="extruder"\s+value="(\d+)"/.exec(own);
    const obj = { extruder: ex ? Number(ex[1]) || 1 : 1, parts: new Map() };
    for (const p of body.matchAll(/<part\s+([^>]*)>([\s\S]*?)<\/part>/g)) {
      const pe = /<metadata\s+key="extruder"\s+value="(\d+)"/.exec(p[2]);
      obj.parts.set(String(attr(p[1], 'id')), { extruder: pe ? Number(pe[1]) || obj.extruder : obj.extruder, subtype: attr(p[1], 'subtype') || 'normal_part' });
    }
    out.set(String(m[1]), obj);
  }
  return out;
}

/** The project's filaments: [{ t (0-based), color '#RRGGBB' | null, type }], from project_settings, overlaid by slice_info. */
export function parseFilaments({ projectSettings = '', sliceInfo = '' } = {}) {
  const list = [];
  try {
    const j = projectSettings ? JSON.parse(projectSettings) : null;
    const cols = Array.isArray(j?.filament_colour) ? j.filament_colour : [];
    const types = Array.isArray(j?.filament_type) ? j.filament_type : [];
    for (let t = 0; t < Math.min(32, Math.max(cols.length, types.length)); t += 1) list[t] = { t, color: hexOf(cols[t]), type: types[t] || null };
  } catch { /* not JSON (older files): slice_info only */ }
  for (const m of String(sliceInfo).matchAll(/<filament\s([^>]*?)\/?>/g)) {
    const t = Number(attr(m[1], 'id')) - 1;
    if (!Number.isInteger(t) || t < 0 || t > 31) continue;
    list[t] = { t, color: hexOf(attr(m[1], 'color')) || list[t]?.color || null, type: attr(m[1], 'type') || list[t]?.type || null };
  }
  return Array.from({ length: list.length }, (_, t) => list[t] || { t, color: null, type: null });
}

/** Area-weighted smooth vertex normals of an indexed mesh (positions already transformed). */
function vertexNormals(pos, tri) {
  const n = new Float64Array(pos.length);
  for (let i = 0; i < tri.length; i += 3) {
    const a = tri[i] * 3, b = tri[i + 1] * 3, c = tri[i + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const wx = pos[c] - pos[a], wy = pos[c + 1] - pos[a + 1], wz = pos[c + 2] - pos[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    for (const k of [a, b, c]) { n[k] += nx; n[k + 1] += ny; n[k + 2] += nz; }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

/** Device triangle budget for the coloured mesh (phones get fewer; over it, split triangles are drawn by majority). */
export function triangleBudget({ deviceMemory = null, width = 1024, cores = 4 } = {}) {
  if ((deviceMemory != null && deviceMemory <= 2) || width < 500 || cores <= 2) return 600_000;
  if ((deviceMemory != null && deviceMemory <= 4) || width < 900) return 1_000_000;
  return 2_000_000;
}

const MODEL_FILE = /^\/?3D\/.+\.model$/i;
const rootModel = (files) => files['3D/3dmodel.model'] ?? Object.entries(files).find(([k]) => /^3D\/[^/]+\.model$/i.test(k))?.[1] ?? null;

/**
 * The whole package → { positions, normals (Float32Array, 9 per triangle), tool (Uint8Array, filament index per triangle),
 * triangles, painted (any paint_color), exact (split triangles drawn as their sub-triangles), splitTriangles, filaments,
 * used: [t…] (filaments the mesh actually shows) } | null (no mesh at all).
 * files: { '3D/3dmodel.model': text, '3D/Objects/…model': text, 'Metadata/model_settings.config': text, … }.
 */
export function buildColouredMesh(files, { budget = 2_000_000 } = {}) {
  const root = rootModel(files);
  if (root == null) return null;
  // A 3MF with its own colour / material groups (core spec, not slicer paint): three's ThreeMFLoader draws those.
  if (/<(?:\w+:)?(?:colorgroup|basematerials)\b/.test(root) && !/paint_color=|mmu_segmentation=/.test(root)) return null;
  const models = new Map();
  const modelOf = (p) => {
    const key = String(p || '').replace(/^\//, '');
    if (!models.has(key)) models.set(key, files[key] != null ? parseModelFile(files[key]) : null);
    return models.get(key);
  };
  const rootKey = Object.keys(files).find((k) => files[k] === root);
  const top = modelOf(rootKey);
  const settings = parseModelSettings(files['Metadata/model_settings.config']);
  const filaments = parseFilaments({ projectSettings: files['Metadata/project_settings.config'], sliceInfo: files['Metadata/slice_info.config'] });
  // No filament list (a painted mesh from a script, not a slicer project): keep every state the encoding allows.
  const maxState = filaments.length || 18;

  // Every mesh to draw: { mesh, transform, extruder }.
  const draws = [];
  const visit = (model, id, transform, extruder, depth, topId) => {
    if (!model || depth > 8) return;
    const obj = model.objects.get(String(id));
    if (!obj || obj.type === 'support' || obj.type === 'other') return;
    if (obj.mesh) draws.push({ mesh: obj.mesh, transform, extruder });
    const objSettings = depth === 0 ? settings.get(String(id)) : null;
    for (const c of obj.components) {
      const part = (objSettings || settings.get(String(topId)))?.parts.get(String(c.objectid));
      if (part && part.subtype !== 'normal_part') continue;   // modifiers / blockers / negative volumes are not solid
      const target = c.path && MODEL_FILE.test(c.path) ? modelOf(c.path) : model;
      visit(target, c.objectid, mulTransform(c.transform, transform), part?.extruder ?? extruder, depth + 1, topId);
    }
  };
  for (const item of top?.build || []) {
    const ex = settings.get(String(item.objectid))?.extruder ?? 1;
    visit(top, item.objectid, item.transform, ex, 0, item.objectid);
  }
  if (!draws.length) return null;

  // Parse meshes, decode paint (each distinct string once), count what an exact draw would cost.
  const trees = new Map();
  const treeOf = (str) => { if (!trees.has(str)) trees.set(str, decodePaint(str)); return trees.get(str); };
  let painted = false, exactCount = 0, splitTriangles = 0;
  const parsed = draws.map((d) => {
    const m = parseMesh(d.mesh);
    const T = d.transform;
    const pos = new Float64Array(m.pos.length);
    for (let i = 0; i < m.pos.length; i += 3) {
      const x = m.pos[i], y = m.pos[i + 1], z = m.pos[i + 2];
      pos[i] = x * T[0] + y * T[3] + z * T[6] + T[9];
      pos[i + 1] = x * T[1] + y * T[4] + z * T[7] + T[10];
      pos[i + 2] = x * T[2] + y * T[5] + z * T[8] + T[11];
    }
    const nt = m.tri.length / 3;
    const tree = new Array(nt);
    for (let f = 0; f < nt; f += 1) {
      const p = m.paint[f];
      tree[f] = p ? treeOf(p) : null;
      if (p) painted = true;
      const leaves = leafCount(tree[f]);
      if (leaves > 1) splitTriangles += 1;
      exactCount += leaves;
    }
    return { pos, tri: m.tri, tree, extruder: d.extruder, normals: vertexNormals(pos, m.tri) };
  });
  const exact = exactCount <= budget;
  let total = 0;
  for (const p of parsed) total += exact ? p.tree.reduce((n, t) => n + leafCount(t), 0) : p.tree.length;

  const positions = new Float32Array(total * 9);
  const normals = new Float32Array(total * 9);
  const tool = new Uint8Array(total);
  const used = new Set();
  let o = 0;
  const stateTool = (st, extruder) => {
    const s = st > maxState ? NONE : st;   // BBS: a state above the extruder count is NONE
    return Math.max(0, Math.min(254, (s === NONE ? extruder : s) - 1));
  };
  for (const p of parsed) {
    const { pos, tri, normals: vn } = p;
    const B = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    for (let f = 0; f < p.tree.length; f += 1) {
      const ia = tri[f * 3] * 3, ib = tri[f * 3 + 1] * 3, ic = tri[f * 3 + 2] * 3;
      const put = (st, a, b, c) => {
        const t = stateTool(st, p.extruder);
        used.add(t);
        tool[o] = t;
        let k = o * 9;
        for (const w of [a, b, c]) {
          for (let ax = 0; ax < 3; ax += 1) {
            positions[k + ax] = w[0] * pos[ia + ax] + w[1] * pos[ib + ax] + w[2] * pos[ic + ax];
            normals[k + ax] = w[0] * vn[ia + ax] + w[1] * vn[ib + ax] + w[2] * vn[ic + ax];
          }
          k += 3;
        }
        o += 1;
      };
      const tr = p.tree[f];
      if (!tr || !tr.children) put(tr ? tr.state : NONE, B[0], B[1], B[2]);
      else if (exact) eachLeaf(tr, B, put);
      else put(majorityState(tr), B[0], B[1], B[2]);
    }
  }
  return { positions, normals, tool, triangles: total, painted, exact, splitTriangles, filaments, used: [...used].sort((a, b) => a - b) };
}

// ── Colours ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const PLAIN_HEX = '#9AA5CE';
export const DEFAULT_FILAMENT_HEX = ['#9AA5CE', '#E0AF68', '#7AA2F7', '#9ECE6A', '#F7768E', '#BB9AF7', '#7DCFFF', '#FF9E64'];

/**
 * The colour each filament index t shows in a source. → ['#RRGGBB' per t] (length n).
 *   'file'   the file's own filament colours (unknown → the default palette)
 *   'spools' spools[t] (the CANVAS tray that filament prints from), else the file colour
 *   'plain'  everything the viewer's grey
 */
export function paletteFor(source, { file = [], spools = [], n = 1 } = {}) {
  const len = Math.max(n, file.length, spools.length, 1);
  return Array.from({ length: len }, (_, t) => {
    if (source === 'plain') return PLAIN_HEX;
    const f = hexOf(file[t]) || DEFAULT_FILAMENT_HEX[t % DEFAULT_FILAMENT_HEX.length];
    if (source === 'spools') return hexOf(spools[t]) || f;
    return f;
  });
}

/** '#RRGGBB' → linear-light [r, g, b] 0..1 (WebGL vertex colours are linear; the renderer outputs sRGB). */
export function linearRgb(hex) {
  const h = hexOf(hex) || PLAIN_HEX;
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
}

/** Per-vertex colours (Uint8, normalized: 3 vertices × RGB per triangle) for a tool array and a palette of hex colours. */
export function triangleColours(tool, palette) {
  const lut = palette.map((h) => linearRgb(h).map((v) => Math.round(v * 255)));
  const fallback = lut[0] || [128, 128, 128];
  const out = new Uint8Array(tool.length * 9);
  for (let i = 0; i < tool.length; i += 1) {
    const c = lut[tool[i]] || fallback;
    const k = i * 9;
    out[k] = c[0]; out[k + 1] = c[1]; out[k + 2] = c[2];
    out[k + 3] = c[0]; out[k + 4] = c[1]; out[k + 5] = c[2];
    out[k + 6] = c[0]; out[k + 7] = c[1]; out[k + 8] = c[2];
  }
  return out;
}

/** The files of a 3MF the colour build needs (never the multi-MB plate G-code or thumbnails). */
export const wantedEntry = (name) => /^3D\/.+\.model$/i.test(name) || /^Metadata\/(?:model_settings|slice_info|project_settings)\.config$/i.test(name);
