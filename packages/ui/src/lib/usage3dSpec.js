// Sando (ShrineTech): VERBATIM copy of the Planner's client/src/lib/usage3dSpec.js (Planner 938fe6867, 2026-11-29) — keep the two identical;
// change it there first, then copy. Types: usage3dSpec.d.ts.
// ```usage3d blocks on a status board: the weekly "📊 AI usage (7 d)" section (Chuck 2026-11-25, chat 639).
// Pure helpers (no DOM, no three.js): parse + clamp the block, format numbers, and the plain-text line (phones, screen
// readers, Lily's spoken board). lib/usage3dRender.js (its own lazy chunk) draws the 3D bars; lib/richBlocks.js mounts it.
//
//   ```usage3d {"days":["11-19",…],"series":[{"id":"opus","label":"Opus workers","unit":"runs","values":[3,1,…]}],"note":"…"}
// values: one number per day, null = not tracked that day. Colours come from the series id (fixed Tokyo Night palette),
// never from the block, so a board cannot inject CSS. Written by ~/apps/fleet/bin/usage-weekly.

export const MAX_DAYS = 14;
export const MAX_SERIES = 10;   // 9 since Gemini $ (2026-11-29); room for one more

// Tokyo Night: purple / orange / blue / green / yellow / teal / red / fg (teal, not cyan: cyan read as Claude's blue on a phone).
export const SERIES_COLOURS = {
  opus: '#bb9af7', fable: '#ff9e64', claude: '#7aa2f7', local: '#9ece6a',
  gemini: '#2ac3de',   // Gemini 4 Neon on Google's API, $ (2026-11-29): Tokyo Night cyan-blue, apart from Energy's teal and Claude's blue
  runpod: '#e0af68', energy: '#73daca', other: '#f7768e',
  grok: '#ff007c',   // Grok on xAI, $ (2026-11-27): Tokyo Night magenta, apart from RunPod's yellow
  qwen: '#db4b4b',   // Qwen4-Max on the Nous relay, $ (2026-11-28): Tokyo Night dark red, apart from Grok's magenta
};
const FALLBACK_COLOUR = '#c0caf5';
export const colourOf = (id) => SERIES_COLOURS[id] || FALLBACK_COLOUR;

const text = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 1e9) : null;
};

/** Parse a ```usage3d body. → { ok: true, spec } | { ok: false, error } */
export function parseUsage3dSpec(src) {
  let raw;
  try { raw = JSON.parse(String(src ?? '').trim()); } catch { return { ok: false, error: 'not valid JSON' }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'expected an object' };
  const days = Array.isArray(raw.days) ? raw.days.slice(-MAX_DAYS).map((d) => text(d, 12)) : [];
  if (!days.length) return { ok: false, error: 'no days' };
  if (!Array.isArray(raw.series) || !raw.series.length) return { ok: false, error: 'no series' };
  const series = raw.series.slice(0, MAX_SERIES).map((s, i) => {
    const vals = Array.isArray(s?.values) ? s.values.slice(-days.length).map(num) : [];
    while (vals.length < days.length) vals.unshift(null);
    const id = text(s?.id, 20).toLowerCase().replace(/[^a-z0-9_-]/g, '') || `s${i}`;
    return { id, label: text(s?.label, 40) || id, unit: text(s?.unit, 12), values: vals, note: text(s?.note, 120), colour: colourOf(id) };
  });
  return { ok: true, spec: { days, series, note: text(raw.note, 300), updated: text(raw.updated, 40) } };
}

/** Sum of the tracked values (null when nothing was tracked). */
export function seriesTotal(s) {
  const v = (s?.values || []).filter((x) => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
}

/** "12", "3.4", "$12.40", "34.5 kWh" — money gets $ and cents, decimals only where they matter. */
export function formatValue(v, unit = '') {
  if (v == null) return '—';
  if (unit === '$') return `$${v.toFixed(2)}`;
  const n = Number.isInteger(v) ? String(v) : (v >= 100 ? v.toFixed(0) : v.toFixed(1));
  return unit ? `${n} ${unit}` : n;
}

/** The plain-text line under the widget: "Opus workers 23 runs · Fable 17 turns · …". */
export function usageText(spec) {
  if (!spec?.series?.length) return '';
  const bits = spec.series.map((s) => `${s.label} ${formatValue(seriesTotal(s), s.unit)}${s.note ? ` (${s.note})` : ''}`);
  return `${spec.days.length} d: ${bits.join(' · ')}`;
}

/** Bar heights 0..1, scaled per series (units differ: runs vs turns vs $ vs kWh), so every row reads on its own. */
export function barHeights(s) {
  const max = Math.max(0, ...(s?.values || []).filter((x) => x != null));
  return (s?.values || []).map((v) => (v == null ? null : max > 0 ? v / max : 0));
}

/** Hover / tap label for one bar. */
export function barLabel(spec, si, di) {
  const s = spec?.series?.[si];
  if (!s) return '';
  return `${s.label} · ${spec.days[di] ?? ''}: ${s.values[di] == null ? 'not tracked' : formatValue(s.values[di], s.unit)}`;
}
