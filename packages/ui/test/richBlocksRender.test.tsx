// Sando: every rich block type renders its block for a good spec and falls back to the source for a bad one
// (server-side render: the shell, toolbar and data, not the lazy SVG / echarts / WebGL, which need a browser).
// Run (from packages/ui): pnpm exec tsx --test test/richBlocksRender.test.tsx
import assert from "node:assert/strict";
import test from "node:test";
import React, { type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ZCodeIntlProvider } from "../src/i18n/IntlProvider.js";
import { richFenceBlock } from "../src/components/ai-elements/rich-blocks.js";
import { FormBlock } from "../src/components/ai-elements/form-block.js";

const html = (node: ReactNode, locale: "en-US" | "zh-CN" = "en-US") =>
  renderToStaticMarkup(<ZCodeIntlProvider initialLocale={locale}>{node}</ZCodeIntlProvider>);
const FALLBACK = <pre data-testid="fallback">SOURCE-FALLBACK</pre>;
const block = (lang: string, code: string, locale?: "en-US" | "zh-CN") =>
  html(richFenceBlock(lang, code, FALLBACK, "s1"), locale);

const GOOD: Record<string, string> = {
  chart: JSON.stringify({
    type: "bar",
    title: "Runs",
    x: ["Mon", "Tue"],
    series: [{ name: "Opus", data: [3, 4] }],
  }),
  "chart:timeline": JSON.stringify({
    type: "timeline",
    entries: [{ label: "Build", start: "2026-11-01", end: "2026-11-05" }],
  }),
  "chart:heatmap": JSON.stringify({
    type: "heatmap",
    x: ["a", "b"],
    series: [{ name: "r", data: [1, 2] }],
  }),
  "chart:delta": JSON.stringify({
    type: "delta",
    changes: [{ label: "p50", before: 1, after: 2 }],
  }),
  "chart:breakdown": JSON.stringify({
    type: "breakdown",
    x: ["a"],
    series: [{ name: "r", data: [1] }],
  }),
  flow: JSON.stringify({
    title: "Ship",
    steps: [
      { label: "Build", status: "done" },
      { label: "Deploy", status: "active" },
    ],
  }),
  audio: JSON.stringify({ src: "filler_lora_ab/pair_01_A.wav", label: "Take A" }),
  abtest: JSON.stringify({
    title: "Voice",
    question: "Which is warmer?",
    pairs: [
      {
        id: "01",
        a: "filler_lora_ab/pair_01_A.wav",
        b: "filler_lora_ab/pair_01_B.wav",
        prompt: "hello",
      },
    ],
  }),
  model3d: JSON.stringify({ src: "fab/torii/torii_70mm.stl", label: "Torii 70 mm" }),
  usage3d: JSON.stringify({
    days: ["11-27", "11-28"],
    series: [{ id: "opus", label: "Opus workers", unit: "runs", values: [2, 3] }],
  }),
};
const BAD: Record<string, string> = {
  chart: '{"type":"radar","series":[{"data":[1]}]}',
  flow: '{"steps":[]}',
  audio: '{"src":"https://evil.example/a.wav"}',
  abtest: '{"pairs":[]}',
  model3d: '{"src":"https://evil.example/x.glb"}',
  usage3d: '{"days":[]}',
};

for (const [key, code] of Object.entries(GOOD)) {
  const lang = key.split(":")[0] ?? key;
  test(`${key}: a good spec renders the ${lang} block`, () => {
    const out = block(lang, code);
    assert.match(out, new RegExp(`data-sando-rich="${lang}"`));
    assert.ok(!out.includes("SOURCE-FALLBACK"), "no fallback for a good spec");
    assert.match(out, />Source</, "Source toggle");
  });
}

for (const [lang, code] of Object.entries(BAD)) {
  test(`${lang}: a bad spec shows its error above the plain source`, () => {
    const out = block(lang, code);
    assert.match(out, /data-sando-rich="error"/);
    assert.match(out, /showing the source/);
    assert.ok(out.includes("SOURCE-FALLBACK"));
    assert.ok(!out.includes(`data-sando-rich="${lang}"`));
  });
}

test("details: chart Table toggle, abtest players + choices, model3d poster + Planner download link, usage3d plain line", () => {
  assert.match(block("chart", GOOD.chart!), />Table</);
  assert.match(block("chart", GOOD["chart:timeline"]!), /chart · timeline/);
  const ab = block("abtest", GOOD.abtest!);
  assert.match(ab, /Pair 01/);
  assert.match(ab, /“hello”/);
  assert.equal((ab.match(/role="radio"/g) ?? []).length, 3, "A / B / Same");
  assert.match(ab, /Send answers/);
  const m = block("model3d", GOOD.model3d!);
  assert.match(m, /3D · Torii 70 mm/);
  assert.match(m, /Tap to view in 3D/);
  assert.match(
    m,
    /href="https:\/\/projects\.shrinetech\.io\/api\/lily\/media\/shared\?p=fab%2Ftorii%2Ftorii_70mm\.stl&amp;dl=1"/,
  );
  assert.match(block("usage3d", GOOD.usage3d!), /2 d: Opus workers 5 runs/);
});

test("aliases and non-rich languages", () => {
  assert.match(block("ab", GOOD.abtest!), /data-sando-rich="abtest"/);
  assert.match(block("3d", "fab/torii/torii_70mm.stl"), /data-sando-rich="model3d"/);
  assert.equal(richFenceBlock("ts", "const a = 1", FALLBACK), null);
  assert.equal(
    richFenceBlock("mermaid", "graph TD; A-->B", FALLBACK),
    null,
    "mermaid stays with CodeBlock / MermaidBlock",
  );
});

test("zh-CN labels", () => {
  assert.match(block("abtest", GOOD.abtest!, "zh-CN"), /第 01 组/);
  assert.match(block("model3d", GOOD.model3d!, "zh-CN"), /点按以 3D 查看/);
  assert.match(block("model3d", BAD.model3d!, "zh-CN"), /3D 模型 — .*显示源码/);
});

test("form: progress bar with two or more required questions, and the comments box", () => {
  const spec = JSON.stringify({
    title: "T",
    fields: [
      { id: "a", label: "A?", type: "yesno", required: true },
      { id: "b", label: "B?", type: "text", required: true },
    ],
  });
  const out = html(<FormBlock code={spec} scope="s1" fallback={FALLBACK} />);
  assert.match(out, /<progress[^>]*max="2"[^>]*value="0"/);
  assert.match(out, /0 of 2 required answered/);
  assert.match(out, /Additional comments \(optional\)/);
  const one = html(
    <FormBlock code='{"fields":[{"id":"a","label":"A?","required":true}]}' fallback={FALLBACK} />,
  );
  assert.ok(!one.includes("<progress"), "no bar for a single required question");
});
