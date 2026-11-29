// Sando: the Planner's newer rich-block specs (2026-11-29): chart timeline / heatmap / delta / breakdown, ```abtest,
// ```model3d, ```usage3d, the form's comments box, and the "draw once the fence has closed" rule.
// Tests marked "Planner" are ported from Project_Planner client/src/lib/*.test.mjs (same assertions; URLs are absolute here
// where Sando's port makes them so).
// Run (from packages/ui): pnpm exec tsx --test test/richBlocksPlanner.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { chartTable, parseChartSpec, CHART_TYPES } from "../src/lib/chartSpec.js";
import { abtestKey, composeAbAnswer, parseAbtestSpec } from "../src/lib/audioSpec.js";
import { composeFormAnswer, parseFormSpec } from "../src/lib/formSpec.js";
import {
  MODEL_EXT,
  formatInfo,
  formatSizeMm,
  formatTriangles,
  model3dSourceFor,
  model3dUrl,
  modelFormatOf,
  parseModel3dSpec,
  siblingUrl,
} from "../src/lib/model3dSpec.js";
import { modesFor, paletteForMode } from "../src/lib/model3dColours.js";
import {
  MAX_SERIES,
  barHeights,
  barLabel,
  colourOf,
  formatValue,
  parseUsage3dSpec,
  seriesTotal,
  usageText,
} from "../src/lib/usage3dSpec.js";
import {
  isAbtestLanguage,
  isModel3dLanguage,
  isStillOpenFence,
  isUsage3dLanguage,
  openRichFence,
} from "../src/lib/richFences.js";

const O = "https://projects.shrinetech.io";

// ── charts: the four new types ──────────────────────────────────────────────────────────────────────────────────────
test("chart: the Planner's nine types", () => {
  assert.deepEqual([...CHART_TYPES].sort(), [
    "area",
    "bar",
    "breakdown",
    "delta",
    "donut",
    "heatmap",
    "line",
    "scatter",
    "timeline",
  ]);
  const bad = parseChartSpec('{"type":"radar","series":[{"data":[1]}]}');
  assert.ok(!bad.ok && /timeline, heatmap, delta, breakdown/.test(bad.error));
});

test("chart timeline: ISO date ranges (gantt alias), bad dates dropped, a table of every entry", () => {
  const r = parseChartSpec(
    JSON.stringify({
      type: "gantt",
      title: "Release",
      entries: [
        { label: "Design", start: "2026-11-01", end: "2026-11-05", status: "done" },
        { label: "Build", start: "2026-11-04", end: "2026-11-20", status: "active" },
        { label: "Bad date", start: "2026-13-01", end: "2026-13-02" },
        { label: "Backwards", start: "2026-11-10", end: "2026-11-01" },
        { label: "One day", start: "2026-11-21" },
      ],
    }),
  );
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.chart.type, "timeline");
  assert.deepEqual(
    r.chart.entries?.map((e) => e.label),
    ["Design", "Build", "One day"],
  );
  assert.equal(r.chart.entries?.[2]?.end, "2026-11-21");
  assert.deepEqual(chartTable(r.chart).head, ["Item", "Start", "End", "Status"]);
  assert.deepEqual(chartTable(r.chart).rows[0], ["Design", "2026-11-01", "2026-11-05", "done"]);
  assert.equal(
    parseChartSpec('{"type":"timeline","entries":[{"label":"x","start":"soon"}]}').ok,
    false,
  );
});

test("chart heatmap: series × columns, capped at 24 columns with a note", () => {
  const x = Array.from({ length: 30 }, (_, i) => `h${i}`);
  const r = parseChartSpec(
    JSON.stringify({
      type: "heatmap",
      unit: "runs",
      x,
      series: [
        { name: "Opus", data: x.map((_, i) => i) },
        { name: "Local", data: [1, null, 3] },
      ],
    }),
  );
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.chart.x?.length, 24);
  assert.equal(r.chart.series?.[0]?.values?.length, 24);
  assert.match(r.chart.notes.join(" "), /first 24 columns/);
  const t = chartTable(r.chart);
  assert.equal(t.head[0], "Series");
  assert.equal(t.rows[1]?.[1], "1 runs");
});

test("chart delta: before → after per metric, change computed", () => {
  const r = parseChartSpec(
    JSON.stringify({
      type: "delta",
      unit: "ms",
      changes: [
        { label: "p50", before: 120, after: 95 },
        { label: "p95", before: "300", after: 340 },
        { label: "junk", before: "x", after: 1 },
      ],
    }),
  );
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(
    r.chart.changes?.map((c) => c.delta),
    [-25, 40],
  );
  assert.deepEqual(chartTable(r.chart).rows[0], ["p50", "120 ms", "95 ms", "-25 ms"]);
  assert.equal(parseChartSpec('{"type":"delta","changes":[]}').ok, false);
});

test("chart breakdown: bar data with a per-series filter (parsed like bar)", () => {
  const r = parseChartSpec(
    JSON.stringify({
      type: "breakdown",
      x: ["Mon", "Tue"],
      series: [
        { name: "Claude", data: [3, 4] },
        { name: "Local", data: [5, 1] },
      ],
    }),
  );
  assert.ok(r.ok && r.chart.type === "breakdown" && r.chart.series?.length === 2);
});

// ── abtest (Planner audioSpec.test.mjs, URLs absolute) ──────────────────────────────────────────────────────────────
test("abtest (Planner): pairs, de-duplicated ids, outside URLs reported, answer = a form message", () => {
  assert.ok(isAbtestLanguage("abtest") && isAbtestLanguage(" AB ") && !isAbtestLanguage("audio"));
  assert.equal(parseAbtestSpec('{"pairs":[]}', O).ok, false);
  assert.equal(parseAbtestSpec("{bad", O).ok, false);
  const r = parseAbtestSpec(
    JSON.stringify({
      title: "Filler LoRA",
      question: "Which sounds more like Lily?",
      pairs: [
        {
          id: "01",
          a: "filler_lora_ab/01_a.wav",
          b: "filler_lora_ab/01_b.wav",
          prompt: "what time is it",
          note: "b15",
        },
        { id: "01", a: "filler_lora_ab/02_a.wav", b: "filler_lora_ab/02_b.wav" },
        { a: "only-a.wav" },
        { a: "x.wav", b: "http://evil/b.wav" },
      ],
    }),
    O,
  );
  assert.ok(r.ok);
  if (!r.ok) return;
  const { test: t } = r;
  assert.equal(t.pairs.length, 2);
  assert.notEqual(t.pairs[1]?.id, "01");
  assert.equal(t.pairs[0]?.aUrl, `${O}/api/lily/media/shared?p=filler_lora_ab%2F01_a.wav`);
  assert.equal(t.skipped.length, 1);
  const text = composeAbAnswer(t, { "01": "B", comment: "B is warmer" });
  assert.match(text, /^Form answers: Filler LoRA — Which sounds more like Lily\?/);
  assert.match(text, /- Pair 01 \(“what time is it”\): B/);
  assert.match(text, /\(skipped\)/);
  assert.deepEqual(JSON.parse(text.split("answers-json: ")[1] ?? "{}").answers, {
    "01": "B",
    comment: "B is warmer",
  });
  assert.equal(abtestKey("x"), abtestKey("x"));
  assert.notEqual(abtestKey("x"), abtestKey("y"));
  assert.notEqual(abtestKey("x", "s1"), abtestKey("x", "s2"));
});

// ── form: the comments box (Planner 2026-11-24) ─────────────────────────────────────────────────────────────────────
test("form: additional comments go into the message, before answers-json", () => {
  const p = parseFormSpec('{"title":"T","fields":[{"id":"a","label":"A?","type":"yesno"}]}');
  assert.ok(p.ok);
  if (!p.ok) return;
  const text = composeFormAnswer(p.form, { a: "Yes" }, "  ship it friday  ");
  assert.match(text, /- A\?: Yes\n\nAdditional comments:\nship it friday\n\nanswers-json: /);
  assert.ok(!composeFormAnswer(p.form, { a: "Yes" }).includes("Additional comments"));
});

// ── model3d (Planner model3dSpec.test.mjs) ──────────────────────────────────────────────────────────────────────────
const STL = "/api/lily/media/shared?p=fab/torii/torii_70mm.stl";

test("model3d (Planner): extension allowlist glb gltf stl 3mf obj, nothing else", () => {
  assert.ok(isModel3dLanguage("model3d") && isModel3dLanguage("3d") && !isModel3dLanguage("3dm"));
  for (const f of ["a.glb", "a.GLTF", "b.stl", "c.3mf", "d.OBJ"]) assert.ok(MODEL_EXT.test(f), f);
  for (const f of ["a.blend", "a.fbx", "a.png", "a.stl.html", "a.glbx", "a.html", "a.bin"])
    assert.equal(MODEL_EXT.test(f), false, f);
  assert.equal(modelFormatOf(STL), "stl");
  assert.equal(modelFormatOf("/api/lily/media/shared?p=fab%2Fx%2Ffigure.glb"), "glb");
  assert.equal(modelFormatOf("fab/x.png"), null);
  assert.equal(formatInfo("glb")?.mmPerUnit, 1000, "glTF is metres");
  assert.equal(formatInfo("stl")?.mmPerUnit, 1, "print files are mm");
});

test("model3d (Planner): shared paths map to the owner-only route; outside URLs, traversal and non-models refused", () => {
  assert.deepEqual(model3dUrl("fab/torii/torii_70mm.stl"), {
    ok: true,
    url: "/api/lily/media/shared?p=fab%2Ftorii%2Ftorii_70mm.stl",
    format: "stl",
  });
  assert.equal((model3dUrl(STL) as { url: string }).url, STL, "a Planner media URL is kept");
  assert.equal((model3dUrl(`${STL}&dl=1`) as { url: string }).url, STL);
  for (const bad of [
    "https://evil.example/x.glb",
    "//evil.example/x.glb",
    "file:///etc/x.stl",
    "javascript:alert(1)//.stl",
    "fab/../../etc/x.stl",
    "/api/tasks/1.stl",
    "fab/x.blend",
    "",
    null,
  ]) {
    assert.equal(model3dUrl(bad).ok, false, String(bad));
  }
});

test("model3d (Planner): JSON or a bare src; label defaults to the file name; a toolpath never parses from chat", () => {
  const a = parseModel3dSpec('{"src":"fab/torii/torii_70mm.stl","label":"Torii 70 mm"}');
  assert.ok(
    a.ok &&
      a.model.label === "Torii 70 mm" &&
      a.model.file === "torii_70mm.stl" &&
      a.model.format === "stl",
  );
  const b = parseModel3dSpec("fab/petg-work/cable_clip_3x6mm.3mf");
  assert.ok(b.ok && b.model.label === "cable_clip_3x6mm.3mf");
  const c = parseModel3dSpec(model3dSourceFor(STL, "Torii"));
  assert.ok(c.ok && c.model.url === STL);
  const bad = parseModel3dSpec('{"src": bad}');
  assert.ok(!bad.ok && /not valid JSON/.test(bad.error));
  const none = parseModel3dSpec('{"label":"x"}');
  assert.ok(!none.ok && none.error === 'needs a "src"');
  assert.equal(parseModel3dSpec('{"src":"https://x.example/a.glb"}').ok, false);
  assert.equal(parseModel3dSpec('{"toolpath":"/api/printer/toolpath?rel=x.gcode"}').ok, false);
});

test("model3d (Planner): a .gltf's siblings resolve next to it through the shared route; escapes refused", () => {
  const g = "/api/lily/media/shared?p=fab%2Fscene%2Fscene.gltf";
  assert.equal(
    siblingUrl(g, "scene.bin"),
    `/api/lily/media/shared?p=${encodeURIComponent("fab/scene/scene.bin")}`,
  );
  for (const bad of [
    "../secret.bin",
    "https://evil.example/x.bin",
    "//evil/x",
    "/etc/passwd",
    "a\\..\\b",
    "",
  ])
    assert.equal(siblingUrl(g, bad), null, bad);
});

test("model3d (Planner): readouts and the colour switch Sando offers (File colours / Plain, no spools)", () => {
  assert.equal(formatSizeMm({ x: 70, y: 12.34, z: 55 }), "70.0 × 12.3 × 55.0 mm");
  assert.equal(formatSizeMm({ x: 12000, y: 3000, z: 500 }), "12.0 × 3.00 × 0.50 m");
  assert.equal(formatTriangles(123456), "123,456 triangles");
  const info = { kind: "paint" as const, file: ["#FF0000", "#00FF00"], n: 2, used: [0, 1] };
  assert.deepEqual(
    modesFor(info, { canSpools: false }).map((m) => m.id),
    ["file", "plain"],
  );
  const file = paletteForMode("file", info);
  assert.equal(file.palette, null, "a painted 3MF keeps its own colours");
  assert.deepEqual(
    file.legend.map((l) => l.hex),
    ["#FF0000", "#00FF00"],
  );
  assert.equal(paletteForMode("plain", info).legend.length, 0);
});

// ── usage3d (Planner usage3dSpec.test.mjs) ──────────────────────────────────────────────────────────────────────────
const U = JSON.stringify({
  days: ["11-19", "11-20", "11-21"],
  series: [
    { id: "opus", label: "Opus workers", unit: "runs", values: [2, 0, 4] },
    {
      id: "fable",
      label: "Fable",
      unit: "turns",
      values: [null, 5, 12],
      note: "all in chats you pinned",
    },
    { id: "runpod", label: "RunPod", unit: "$", values: [0, 1.5, 3.25] },
  ],
  note: "Fable is pin-only",
});

test("usage3d (Planner): a good block; bad input refused with a reason", () => {
  assert.ok(isUsage3dLanguage("usage3d") && !isUsage3dLanguage("usage"));
  const r = parseUsage3dSpec(U);
  assert.ok(r.ok && r.spec.series.length === 3 && r.spec.series[0]?.colour === colourOf("opus"));
  if (!r.ok) return;
  assert.deepEqual(r.spec.series[1]?.values, [null, 5, 12]);
  assert.equal(parseUsage3dSpec("{nope").ok, false);
  assert.equal(parseUsage3dSpec("[]").ok, false);
  const noDays = parseUsage3dSpec('{"days":[],"series":[{}]}');
  assert.ok(!noDays.ok && noDays.error === "no days");
  const noSeries = parseUsage3dSpec('{"days":["a"]}');
  assert.ok(!noSeries.ok && noSeries.error === "no series");
});

test("usage3d (Planner): clamps sizes, pads short series, drops junk values, ignores block colours", () => {
  const series = Array.from({ length: 12 }, (_, i) => ({
    id: `x${i}`,
    values: [1],
    colour: "red;background:url(x)",
  }));
  const r = parseUsage3dSpec(
    JSON.stringify({
      days: ["a", "b"],
      series: [{ id: "Opus<script>", values: [-1, "x", 3] }, ...series],
    }),
  );
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.spec.series.length, MAX_SERIES);
  assert.equal(r.spec.series[0]?.id, "opusscript");
  assert.deepEqual(r.spec.series[0]?.values, [null, 3]);
  assert.deepEqual(r.spec.series[1]?.values, [null, 1]);
  assert.match(r.spec.series[1]?.colour ?? "", /^#[0-9a-f]{6}$/);
});

test("usage3d (Planner): values, totals, the plain line, bar heights and labels", () => {
  assert.equal(formatValue(null, "runs"), "—");
  assert.equal(formatValue(4.75, "$"), "$4.75");
  assert.equal(formatValue(34.567, "kWh"), "34.6 kWh");
  assert.equal(seriesTotal({ values: [1, null, 2] } as never), 3);
  const r = parseUsage3dSpec(U);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(
    usageText(r.spec),
    "3 d: Opus workers 6 runs · Fable 17 turns (all in chats you pinned) · RunPod $4.75",
  );
  assert.deepEqual(barHeights(r.spec.series[0]), [0.5, 0, 1]);
  assert.equal(barLabel(r.spec, 1, 0), "Fable · 11-19: not tracked");
  assert.equal(barLabel(r.spec, 2, 2), "RunPod · 11-21: $3.25");
});

// ── live updates: a fence draws once it has closed ──────────────────────────────────────────────────────────────────
test("streaming: only the trailing unclosed rich fence stays code", () => {
  const closed = 'Intro\n```chart\n{"data":[1,2]}\n```\nMore text';
  assert.equal(openRichFence(closed), null);
  const open = `${closed}\n\n\`\`\`model3d\n{"src":"fab/torii/to`;
  const o = openRichFence(open);
  assert.deepEqual(o, { language: "model3d", body: '{"src":"fab/torii/to' });
  assert.ok(isStillOpenFence(o, "model3d", '{"src":"fab/torii/to'));
  assert.ok(!isStillOpenFence(o, "chart", '{"data":[1,2]}'), "the closed chart above draws");
  assert.ok(isStillOpenFence(openRichFence("```3d\nfab/x.st"), "model3d", "fab/x.st"), "aliases");
  assert.equal(openRichFence("```ts\nconst a = 1"), null, "ordinary code is not a rich fence");
  assert.ok(
    openRichFence("````chart\n```\n{}") !== null,
    "a ``` inside a ```` fence does not close it",
  );
  assert.equal(openRichFence("~~~flow\n[]\n~~~"), null);
});
