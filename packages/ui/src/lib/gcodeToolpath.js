// Sando (ShrineTech): VERBATIM copy of the Planner's client/src/lib/gcodeToolpath.js (Planner 483875262, 2026-11-06) — keep the two identical;
// change it there first, then copy. Types: none (only reached from model3dViewer.js; Sando's chat never opens a toolpath).
// G-code → toolpath (round 5, 2026-11-06, chat 570: "view, rotate and more on the On the Device files"). Pure: no DOM, no three.js,
// so it runs in lib/gcodeWorker.js (a phone stays responsive), on the main thread as a fallback, and under node --test.
//
// What is drawn: every EXTRUDING move (E grows while X/Y move), as a line segment, in print order; travel, retraction and wipes
// are dropped. Arcs (G2/G3 with I/J, Elegoo/Orca arc fitting) become short chords. Layers come from ";LAYER_CHANGE" (Orca,
// Elegoo, Bambu, Prusa) or, in G-code without it, from a rise in Z at the next extrusion. Each segment keeps its tool (T<n>) and
// feature (";TYPE:Outer wall" …) so the viewer can colour it; colours come from the footer's "; filament_colour = #…;#…".
// ";TYPE:Custom" (the start / end purge lines, outside the model) is not drawn. Size = the bounds of the model's own extrusion
// (no brim, skirt, supports, prime / wipe tower), which is what "how big is it" means.
// Decimation: with `minLen` > 0, consecutive extrusion moves of one chain (same layer, tool, feature, no travel between) are
// merged until they cover minLen mm, so a dense file fits a phone's budget. parseToolpath() picks minLen by retrying.
//
// Coordinates stay G-code millimetres, Z up (the viewer turns Z-up files upright as it does an STL).

const FEATURES = [
  // [id, match, shade]: shade darkens the tool colour so walls read apart from infill.
  ['outer', /outer wall|external perimeter|wall-outer/i, 1],
  ['inner', /inner wall|perimeter|wall-inner/i, 0.82],
  ['overhang', /overhang/i, 0.95],
  ['top', /top surface|top solid/i, 0.92],
  ['bottom', /bottom surface/i, 0.78],
  ['solid', /solid infill|internal solid/i, 0.7],
  ['sparse', /sparse infill|^infill|internal infill/i, 0.6],
  ['gap', /gap infill|gap fill/i, 0.75],
  ['bridge', /bridge/i, 0.85],
  ['support', /support/i, 0.55],
  ['tower', /prime tower|wipe tower/i, 0.5],
  ['skirt', /skirt|brim/i, 0.6],
  ['custom', /^custom$/i, 0],
];
export const FEATURE_IDS = ['other', ...FEATURES.map((f) => f[0])];
const SHADE = [0.85, ...FEATURES.map((f) => f[2])];
const NOT_MODEL = new Set(['tower', 'skirt', 'custom', 'support'].map((k) => FEATURE_IDS.indexOf(k)));
const CUSTOM = FEATURE_IDS.indexOf('custom');

export function featureOf(typeText) {
  const t = String(typeText || '').trim();
  for (let i = 0; i < FEATURES.length; i += 1) if (FEATURES[i][1].test(t)) return i + 1;
  return 0;
}

const DEFAULT_TOOL_COLOURS = ['#9aa5ce', '#e0af68', '#7aa2f7', '#9ece6a', '#f7768e', '#bb9af7', '#7dcfff', '#ff9e64'];

/** "#RRGGBB" → [r,g,b] 0..1, lifted when too dark to read on the dark stage (black filament stays visibly dark grey). */
export function readableRgb(hex) {
  const m = /^#?([0-9a-f]{6})/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  let rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  if (lum < 0.22) { const k = (0.22 - lum) / 0.22; rgb = rgb.map((v) => v + (0.36 - v) * k); }
  return rgb;
}

/** Growable typed array. */
function grow(Type, n) {
  let a = new Type(n);
  let len = 0;
  return {
    push(v) { if (len === a.length) { const b = new Type(a.length * 2); b.set(a); a = b; } a[len++] = v; },
    get length() { return len; },
    done() { return a.slice(0, len); },
  };
}

/**
 * An incremental parser: feed(text) any number of times (chunks may split lines), then finish().
 * finish() → { positions: Float32Array [x,y,z, x,y,z, …] (2 vertices per segment), tool: Uint8Array, feature: Uint8Array
 * (per segment), layerEnds: Uint32Array (segment count at the end of each layer), layerZ: Float32Array, bounds {min,max}
 * (model extrusion), allBounds, segments, layers, colours: ["#…"] per tool, lines, minLen }
 */
export function createToolpathParser({ minLen = 0, maxSegments = Infinity } = {}) {
  const pos = grow(Float32Array, 1 << 16);
  const tools = grow(Uint8Array, 1 << 15);
  const feats = grow(Uint8Array, 1 << 15);
  const layerEnds = [];
  const layerZ = [];
  let x = 0, y = 0, z = 0, e = 0;
  let absXYZ = true, absE = false;   // Orca/Elegoo: G90 + M83
  let tool = 0, feature = 0;
  let maxTool = 0;
  let colours = null, extruderColours = null;
  let lines = 0;
  let rest = '';
  let sawLayerComment = false;
  let layerOpen = false;   // a ;LAYER_CHANGE was seen and the layer has no segment yet
  let curLayerZ = null;
  let segs = 0;
  let truncated = false;
  // Chain for decimation: the start of the segment being built, and how far it reaches.
  let chainOn = false, cx = 0, cy = 0, cz = 0, clen = 0, ctool = -1, cfeat = -1;
  const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
  const amin = [Infinity, Infinity, Infinity], amax = [-Infinity, -Infinity, -Infinity];

  const closeLayer = () => {
    if (layerEnds.length && layerEnds[layerEnds.length - 1] === segs) return;   // nothing new: no empty layers
    if (segs === 0) return;
    layerEnds.push(segs);
    layerZ.push(curLayerZ ?? z);
  };
  const emit = (x0, y0, z0, x1, y1, z1) => {
    if (segs >= maxSegments) { truncated = true; return; }
    pos.push(x0); pos.push(y0); pos.push(z0); pos.push(x1); pos.push(y1); pos.push(z1);
    tools.push(tool); feats.push(feature);
    segs += 1;
    const model = !NOT_MODEL.has(feature);
    for (const [px, py, pz] of [[x0, y0, z0], [x1, y1, z1]]) {
      if (px < amin[0]) amin[0] = px; if (py < amin[1]) amin[1] = py; if (pz < amin[2]) amin[2] = pz;
      if (px > amax[0]) amax[0] = px; if (py > amax[1]) amax[1] = py; if (pz > amax[2]) amax[2] = pz;
      if (!model) continue;
      if (px < bmin[0]) bmin[0] = px; if (py < bmin[1]) bmin[1] = py; if (pz < bmin[2]) bmin[2] = pz;
      if (px > bmax[0]) bmax[0] = px; if (py > bmax[1]) bmax[1] = py; if (pz > bmax[2]) bmax[2] = pz;
    }
  };
  const flush = () => {
    if (chainOn && clen > 0) emit(cx, cy, cz, x, y, z);
    chainOn = false; clen = 0;
  };
  // One extruding straight move from (x,y,z) (current) to (nx,ny,nz).
  const extrude = (nx, ny, nz) => {
    if (feature === CUSTOM) { x = nx; y = ny; z = nz; return; }
    // A new layer starts at its first extrusion.
    if (sawLayerComment) {
      if (layerOpen) { flush(); closeLayer(); layerOpen = false; curLayerZ = nz; }
    } else if (curLayerZ == null || nz > curLayerZ + 0.01) { flush(); closeLayer(); curLayerZ = nz; }
    const d = Math.hypot(nx - x, ny - y, nz - z);
    if (minLen <= 0) { emit(x, y, z, nx, ny, nz); x = nx; y = ny; z = nz; return; }
    if (!chainOn || ctool !== tool || cfeat !== feature) { flush(); chainOn = true; cx = x; cy = y; cz = z; ctool = tool; cfeat = feature; clen = 0; }
    clen += d;
    x = nx; y = ny; z = nz;
    if (clen >= minLen) { emit(cx, cy, cz, x, y, z); cx = x; cy = y; cz = z; clen = 0; }
  };
  const travel = (nx, ny, nz) => { flush(); x = nx; y = ny; z = nz; };

  const num = (w) => { const v = Number(w.slice(1)); return Number.isFinite(v) ? v : null; };
  const comment = (c) => {
    if (c.startsWith('LAYER_CHANGE')) { sawLayerComment = true; layerOpen = true; return; }
    if (c.startsWith('TYPE:') || c.startsWith('FEATURE:')) { flush(); feature = featureOf(c.slice(c.indexOf(':') + 1)); return; }
    if (c.startsWith(' filament_colour =') || c.startsWith(' filament_colour=')) { colours = c.slice(c.indexOf('=') + 1).split(';').map((s) => s.trim()); return; }
    if (c.startsWith(' extruder_colour =')) { extruderColours = c.slice(c.indexOf('=') + 1).split(';').map((s) => s.trim()); }
  };
  const line = (raw) => {
    lines += 1;
    let s = raw;
    const sc = s.indexOf(';');
    if (sc >= 0) { comment(s.slice(sc + 1)); s = s.slice(0, sc); }
    s = s.trim();
    if (!s) return;
    const words = s.split(/\s+/);
    const cmd = words[0].toUpperCase();
    if (cmd[0] === 'T' && /^T\d+$/.test(cmd)) { flush(); tool = Math.min(255, Number(cmd.slice(1))); if (tool > maxTool) maxTool = tool; return; }
    if (cmd === 'G90') { absXYZ = true; return; }
    if (cmd === 'G91') { absXYZ = false; return; }
    if (cmd === 'M82') { absE = true; return; }
    if (cmd === 'M83') { absE = false; return; }
    if (cmd === 'G92') {
      for (const w of words.slice(1)) { const k = w[0].toUpperCase(), v = num(w); if (v == null) continue; if (k === 'E') e = v; else if (k === 'X') x = v; else if (k === 'Y') y = v; else if (k === 'Z') z = v; }
      return;
    }
    const arc = cmd === 'G2' || cmd === 'G02' || cmd === 'G3' || cmd === 'G03';
    if (!(cmd === 'G0' || cmd === 'G1' || cmd === 'G00' || cmd === 'G01' || arc)) return;
    let nx = x, ny = y, nz = z, de = 0, hasXY = false, I = null, J = null;
    for (let i = 1; i < words.length; i += 1) {
      const w = words[i];
      const k = w[0].toUpperCase();
      const v = num(w);
      if (v == null) continue;
      if (k === 'X') { nx = absXYZ ? v : x + v; hasXY = true; }
      else if (k === 'Y') { ny = absXYZ ? v : y + v; hasXY = true; }
      else if (k === 'Z') nz = absXYZ ? v : z + v;
      else if (k === 'E') { de = absE ? v - e : v; e = absE ? v : e + v; }
      else if (k === 'I') I = v;
      else if (k === 'J') J = v;
    }
    const extruding = de > 1e-6 && (hasXY || (arc && I != null));
    if (!extruding) { travel(nx, ny, nz); return; }
    if (arc && (I != null || J != null)) {
      // Centre = start + (I, J); sweep from the start angle to the end angle, clockwise for G2.
      const ox = x + (I || 0), oy = y + (J || 0);
      const r = Math.hypot(x - ox, y - oy);
      let a0 = Math.atan2(y - oy, x - ox), a1 = Math.atan2(ny - oy, nx - ox);
      const cw = cmd === 'G2' || cmd === 'G02';
      let sweep = a1 - a0;
      if (cw && sweep >= -1e-9) sweep -= 2 * Math.PI;
      if (!cw && sweep <= 1e-9) sweep += 2 * Math.PI;
      const n = Math.max(1, Math.min(64, Math.ceil(Math.abs(sweep) * r / 0.8), Math.ceil(Math.abs(sweep) / (Math.PI / 18))));
      const z0 = z;
      for (let i = 1; i <= n; i += 1) {
        const a = a0 + (sweep * i) / n;
        if (i === n) extrude(nx, ny, nz);
        else extrude(ox + r * Math.cos(a), oy + r * Math.sin(a), z0 + ((nz - z0) * i) / n);
      }
      return;
    }
    extrude(nx, ny, nz);
  };

  return {
    feed(text) {
      const chunk = rest + text;
      let start = 0;
      for (;;) {
        const nl = chunk.indexOf('\n', start);
        if (nl < 0) break;
        line(chunk.slice(start, nl));
        start = nl + 1;
      }
      rest = chunk.slice(start);
    },
    finish() {
      if (rest) { line(rest); rest = ''; }
      flush();
      closeLayer();
      const box = (lo, hi) => (lo[0] <= hi[0] ? { min: lo.slice(), max: hi.slice() } : null);
      const palette = (colours && colours.some(Boolean) ? colours : extruderColours) || [];
      return {
        positions: pos.done(), tool: tools.done(), feature: feats.done(),
        layerEnds: Uint32Array.from(layerEnds), layerZ: Float32Array.from(layerZ),
        bounds: box(bmin, bmax) || box(amin, amax), allBounds: box(amin, amax),
        segments: segs, layers: layerEnds.length, lines, minLen, truncated,
        colours: Array.from({ length: Math.max(maxTool + 1, palette.length, 1) }, (_, i) => (/^#?[0-9a-f]{6}/i.test(palette[i] || '') ? `#${palette[i].replace('#', '').slice(0, 6)}` : DEFAULT_TOOL_COLOURS[i % DEFAULT_TOOL_COLOURS.length])),
      };
    },
  };
}

/**
 * Per-vertex RGB (Float32Array, 2 vertices per segment) from the tool colours and feature shades; every other layer is a
 * touch darker so the layer lines read on unlit lines.
 */
export function vertexColours(tp, { by = 'filament', palette = null } = {}) {
  const out = new Float32Array(tp.segments * 6);
  // Round 6: `palette` (hex per tool: the loaded spools, or all grey for Plain) replaces the file's own colours.
  const src = Array.isArray(palette) && palette.length ? tp.colours.map((c, i) => palette[i] || palette[0] || c) : tp.colours;
  const pal = src.map((c) => readableRgb(c) || [0.6, 0.65, 0.8]);
  const FEATURE_RGB = [[0.6, 0.65, 0.8], [1, 0.55, 0.3], [1, 0.85, 0.35], [0.4, 0.75, 1], [0.95, 0.4, 0.45], [0.6, 0.45, 0.9], [0.5, 0.85, 0.6], [0.35, 0.6, 0.95], [0.9, 0.6, 0.85], [0.55, 0.85, 0.95], [0.7, 0.7, 0.7], [0.6, 0.6, 0.55], [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]];
  let layer = 0;
  for (let i = 0; i < tp.segments; i += 1) {
    while (layer < tp.layerEnds.length - 1 && i >= tp.layerEnds[layer]) layer += 1;
    const f = tp.feature[i];
    const base = by === 'feature' ? FEATURE_RGB[f] || FEATURE_RGB[0] : pal[tp.tool[i]] || pal[0];
    const k = (by === 'feature' ? 1 : SHADE[f] || 0.85) * (layer % 2 ? 0.88 : 1);
    for (let v = 0; v < 2; v += 1) {
      const o = i * 6 + v * 3;
      out[o] = base[0] * k; out[o + 1] = base[1] * k; out[o + 2] = base[2] * k;
    }
  }
  return out;
}

/**
 * Parse a whole file within a segment budget: first as is, then merging short moves (0.5, 1, 2, 4 mm) until it fits.
 * text: a string, or an array of string chunks (yield between them with onChunk returning a promise, for the main thread).
 */
export async function parseToolpath(text, { budget = 1_200_000, onChunk = null } = {}) {
  const chunks = Array.isArray(text) ? text : [text];
  for (const minLen of [0, 0.5, 1, 2, 4, 8]) {
    const p = createToolpathParser({ minLen, maxSegments: minLen === 8 ? budget : budget + 1 });
    for (const c of chunks) { p.feed(c); if (onChunk) await onChunk(); }
    const r = p.finish();
    if (r.segments <= budget || minLen === 8) return r;
  }
  return null;   // unreachable
}

/** Split a string into ~512 KB pieces (main-thread fallback: yield between them so a phone keeps painting). */
export function chunkText(s, size = 512 * 1024) {
  const out = [];
  for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
  return out.length ? out : [''];
}

/** Segment budget for this device: phones and small-memory devices get fewer lines. */
export function segmentBudget({ deviceMemory = null, width = 1024, cores = 4 } = {}) {
  if ((deviceMemory != null && deviceMemory <= 2) || width < 500 || cores <= 2) return 400_000;
  if ((deviceMemory != null && deviceMemory <= 4) || width < 900) return 700_000;
  return 1_500_000;
}

/** Layer slider label: "Layer 12 / 240 · 2.40 mm". */
export function layerLabel(tp, k) {
  if (!tp?.layers) return '';
  const i = Math.max(1, Math.min(tp.layers, k | 0));
  const zz = tp.layerZ[i - 1];
  return `Layer ${i} / ${tp.layers}${Number.isFinite(zz) ? ` · ${zz.toFixed(2)} mm` : ''}`;
}
