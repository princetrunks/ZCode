// Sando (ShrineTech): VERBATIM copy of the Planner's client/src/lib/model3dColours.js (Planner 4bb8c9255, 2026-11-06) — keep the two identical;
// change it there first, then copy. Types: model3dColours.d.ts.
// The 3D card's colour switch (round 6, 2026-11-06, chat 570): File colours / Loaded spools / Plain. Pure (node --test), used by
// lib/richBlocks.js. The viewer (lib/model3dViewer.js) reports what a model can show (onInfo colours: kind 'paint' = a slicer
// 3MF's filaments, 'tint' = a one-colour mesh, 'toolpath'; null = a GLB / coloured STL that keeps its own colours and gets no switch).
import { paletteFor, hexOf } from './threeMfColour.js';
import { modelPathOf } from './model3dSpec.js';

export const COLOUR_MODES = [
  { id: 'file', label: 'File colours' },
  { id: 'spools', label: 'Loaded spools' },
  { id: 'plain', label: 'Plain' },
];

/**
 * Where the card asks GET /api/printer/colours: { rel } (a Fab file) | { stored } (a file on the printer) | null.
 * The /printer page names the PRINT file on the block (data-m3d-colour-rel / -stored: the file the slots belong to, even when the
 * mesh shown is its STL); a toolpath URL names its own; Chat's "fab/<rel>" src is a Fab file. Anything else: no lookup.
 */
export function colourContext(model, dataset = {}) {
  if (dataset.m3dColourStored) return { stored: String(dataset.m3dColourStored) };
  if (dataset.m3dColourRel) return { rel: String(dataset.m3dColourRel) };
  const u = String(model?.url || '');
  const q = /^\/api\/printer\/toolpath\?(rel|stored)=([^&#]+)/.exec(u);
  if (q) { try { return { [q[1]]: decodeURIComponent(q[2]) }; } catch { return null; } }
  const p = modelPathOf(model?.src || '');
  if (/^fab\/[^]+/.test(p) && !p.includes('..')) return { rel: p.slice(4) };
  return null;
}

export function coloursUrl(ctx, { spools = false } = {}) {
  if (!ctx) return null;
  const q = ctx.rel ? `rel=${encodeURIComponent(ctx.rel)}` : ctx.stored ? `stored=${encodeURIComponent(ctx.stored)}` : '';
  return q ? `/api/printer/colours?${q}${spools ? '&spools=1' : ''}` : null;
}

/** GET /colours filaments → ['#…' per t] (t = index; holes stay null). */
export function fileHexOf(filaments = []) {
  const out = [];
  for (const f of filaments) if (Number.isInteger(f?.t) && f.t >= 0 && f.t < 64) out[f.t] = hexOf(f.color);
  return Array.from({ length: out.length }, (_, t) => out[t] || null);
}

/** spools.slots ([{t, color, label, loaded}]) → { hex: ['#…' per t], label: ['Slot 3' per t] }. */
export function spoolsOf(slots = []) {
  const hex = [], label = [];
  for (const s of slots) {
    if (!Number.isInteger(s?.t) || s.t < 0 || s.t > 63) continue;
    hex[s.t] = hexOf(s.color);
    label[s.t] = s.label || null;
  }
  const n = hex.length;
  return { hex: Array.from({ length: n }, (_, t) => hex[t] || null), label: Array.from({ length: n }, (_, t) => label[t] || null) };
}

/** The modes a model offers. */
export function modesFor(info, { canSpools = false } = {}) {
  if (!info) return [];
  return COLOUR_MODES.filter((m) => m.id !== 'spools' || canSpools);
}

/** The mode a card opens on: the page's pick (the Print dialog asks for spools), else the file's colours when it has any. */
export function defaultMode({ asked = '', hasFile = false, canSpools = false, printerPage = false } = {}) {
  if (asked === 'spools' && canSpools) return 'spools';
  if (asked === 'file' || asked === 'plain') return asked;
  if (hasFile) return 'file';
  return printerPage && canSpools ? 'spools' : 'plain';
}

/**
 * What setPalette gets for a mode. null = the file's own colours (a painted 3MF / toolpath carries them). A one-colour mesh's
 * "file colour" comes from its sliced twin (fileHex). → { palette: ['#…'] | null, legend: [{ t, hex, text }] }
 */
export function paletteForMode(mode, info, { fileHex = [], spools = null } = {}) {
  const kind = info?.kind;
  const own = kind === 'paint' || kind === 'toolpath' ? (info.file || []) : [];
  const file = own.length ? own : fileHex;
  const n = Math.max(info?.n || 1, file.length, spools?.hex?.length || 0, 1);
  const used = (info?.used?.length ? info.used : [0]).filter((t) => t < 64);
  if (mode === 'plain') return { palette: paletteFor('plain', { n }), legend: [] };
  if (mode === 'spools') {
    const pal = paletteFor('spools', { file, spools: spools?.hex || [], n });
    return { palette: pal, legend: used.map((t) => ({ t, hex: pal[t], text: spools?.label?.[t] || `Filament ${t + 1}` })) };
  }
  // File colours: a one-colour mesh with no known colour stays grey (and says so).
  if (kind === 'tint' && !hexOf(file[0])) return { palette: paletteFor('plain', { n }), legend: [], none: true };
  const pal = paletteFor('file', { file, n });
  return { palette: own.length ? null : pal, legend: used.map((t) => ({ t, hex: pal[t], text: `${t + 1}` })) };
}
