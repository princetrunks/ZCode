// Sando forge seats (2026-11-29): the picker list is built from the forge, retired / missing seats stay out, Haiden carries the
// Kagi LoRA only when it is verified, and every option map compiles in Sando's own restricted-CEL compiler.
// Run: pnpm exec tsx --test scripts/sando-forge-seats.test.mjs (repo root).
import { test } from "node:test";
import assert from "node:assert/strict";
import { compileModelOptionMaps } from "../packages/model-option-map/src/index.ts";
import {
  SEATS,
  RETIRED_PROVIDER_IDS,
  buildCatalog,
  buildProviderConfig,
  kagiLoraId,
  parseRegistry,
  reasoningMap,
  resolveSeats,
} from "./sando-forge-seats.mjs";

const REGISTRY_TEXT = `
  { slug: 'forge-crack-27b', name: 'CRACK',
    port: 8097, model_id: 'qwen3.8-27b', residency: 'on-demand', },
  { slug: 'forge-bonsai2-27b', name: 'Bonsai',
    port: 8100, model_id: 'bonsai2-27b', residency: 'on-demand', },
  { slug: 'forge-lily-9b', name: 'Lily',
    port: 8099, model_id: 'lily-9b', residency: 'resident', },
  { slug: 'forge-kintsugi-27b', name: 'Kintsugi',
    port: 8110, model_id: 'kintsugi-27b', residency: 'on-demand', },
  { slug: 'forge-arete-27b', name: 'Arete',
    port: 8106, model_id: 'arete-27b', residency: 'retired', },
  { slug: 'forge-gemma31', name: 'Gemma',
    port: 8118, model_id: 'gemma-4-31b-heretic', residency: 'on-demand', },
`;
const TIERS = {
  "st-standard": { internal: "Haiden", label: "ShrineTech Standard" },
  "st-fast": { internal: "Suzu", label: "ShrineTech Fast" },
  "st-max-think": { internal: "Okumiya · Think", label: "ShrineTech Max · Think" },
};
const RELAY = {
  "cloud-nous-qwen4-max": { port: 8143, model: "qwen/qwen4-max", expires: "2026-12-31T23:59:59Z" },
};
const NOW = Date.parse("2026-11-29T19:00:00Z");
const plain = (o) => JSON.parse(JSON.stringify(o));
const byId = (rows) => Object.fromEntries(rows.map((r) => [r.providerId, r]));

test("parseRegistry reads port, model id and residency per slug", () => {
  const r = parseRegistry(REGISTRY_TEXT);
  assert.deepEqual(r["forge-crack-27b"], {
    port: 8097,
    modelId: "qwen3.8-27b",
    residency: "on-demand",
  });
  assert.equal(r["forge-arete-27b"].residency, "retired");
});

test("retired, unknown, unit-less and weightless seats are dropped with a reason", () => {
  const rows = byId(
    resolveSeats({
      registry: parseRegistry(REGISTRY_TEXT),
      tiers: TIERS,
      relay: RELAY,
      now: NOW,
      units: {
        "llama-server-kintsugi": { exists: true, weights: "/nope/k.gguf" },
        "llama-server-torii-big": { exists: false },
      },
      fileExists: () => false,
    }),
  );
  assert.match(rows["forge-arete"].drop, /retired/);
  assert.match(rows["forge-okumiya-build"].drop, /not in the Planner registry/);
  assert.match(rows["forge-kintsugi"].drop, /weights missing/);
  assert.match(rows["forge-torii-big"].drop, /not in the Planner registry|no systemd unit/);
  assert.match(rows["cloud-qwen4-max-fast"].drop, /cloud relay list/);
  assert.equal(rows["forge-crack"].drop, undefined);
});

test("a port that moved in the registry wins; labels lead with the tier name and show port, window and card", () => {
  const rows = byId(
    resolveSeats({ registry: parseRegistry(REGISTRY_TEXT), tiers: TIERS, relay: RELAY, now: NOW }),
  );
  assert.equal(rows["forge-okumiya-think"].port, 8118);
  assert.equal(
    rows["forge-okumiya-think"].label,
    "Okumiya · Think · Gemma 4 31B · :8118 · 96k · card 1",
  );
  assert.match(rows["forge-bonsai2"].label, /^Suzu · Bonsai 2 27B · :8100 · 64k · card 0$/);
  assert.match(rows["cloud-qwen4-max"].label, /^☁ .* · cloud$/);
});

test("a running seat takes its served window; a down one keeps the table's", () => {
  const rows = byId(
    resolveSeats({
      registry: parseRegistry(REGISTRY_TEXT),
      tiers: TIERS,
      relay: RELAY,
      now: NOW,
      live: { 8097: { up: true, nCtx: 24576 } },
    }),
  );
  assert.equal(rows["forge-crack"].ctx, 24576);
  assert.equal(rows["forge-crack"].state, "up");
  assert.equal(rows["forge-kintsugi"].ctx, 262144);
  assert.equal(rows["forge-kintsugi"].state, "down");
});

test("an expired relay trial drops the cloud seat", () => {
  const rows = byId(
    resolveSeats({ registry: {}, relay: RELAY, now: Date.parse("2027-01-02T00:00:00Z") }),
  );
  assert.match(rows["cloud-qwen4-max"].drop, /expired/);
});

test("Haiden carries lora only for the verified adapter of the running CRACK", () => {
  const adapters = [{ id: 0, path: "/m/kagi.gguf", scale: 0 }];
  assert.equal(kagiLoraId(adapters, { pass: true, lora_path: "/m/kagi.gguf" }), 0);
  assert.equal(kagiLoraId(adapters, { pass: false, lora_path: "/m/kagi.gguf" }), null);
  assert.equal(kagiLoraId(adapters, { pass: true, lora_path: "/m/other.gguf" }), null);
  assert.equal(kagiLoraId(null, { pass: true, lora_path: "/m/kagi.gguf" }), null);
  const reg = parseRegistry(REGISTRY_TEXT);
  const on = byId(resolveSeats({ registry: reg, tiers: TIERS, kagi: 0 }))["forge-haiden"];
  const off = byId(resolveSeats({ registry: reg, tiers: TIERS, kagi: null }))["forge-haiden"];
  assert.match(reasoningMap(on, on.kagiId), /"lora": \[\{"id": 0, "scale": 0.7\}\]/);
  assert.doesNotMatch(reasoningMap(off, off.kagiId), /lora/);
  assert.match(off.note, /plain CRACK/);
});

test("every seat's option map compiles and patches the body as intended", () => {
  for (const seat of SEATS) {
    for (const kagiId of [0, null]) {
      const maps = compileModelOptionMaps({
        reasoningLevel: { map: reasoningMap(seat, kagiId) },
        maxOutputTokens: { map: "{}" },
      });
      for (const level of ["disabled", "enabled"])
        maps.apply({ model: seat.modelId }, { reasoningLevel: level, maxOutputTokens: 1 });
    }
  }
  const haiden = SEATS.find((s) => s.providerId === "forge-haiden");
  const maps = compileModelOptionMaps({
    reasoningLevel: { map: reasoningMap(haiden, 0) },
    maxOutputTokens: { map: "{}" },
  });
  assert.deepEqual(plain(maps.apply({}, { reasoningLevel: "enabled", maxOutputTokens: 1 })), {
    lora: [{ id: 0, scale: 0.7 }],
    chat_template_kwargs: { enable_thinking: true },
  });
  const strata = SEATS.find((s) => s.family === "strata");
  const sm = compileModelOptionMaps({
    reasoningLevel: { map: reasoningMap(strata, null) },
    maxOutputTokens: { map: "{}" },
  });
  assert.deepEqual(plain(sm.apply({}, { reasoningLevel: "enabled", maxOutputTokens: 1 })), {});
  assert.deepEqual(plain(sm.apply({}, { reasoningLevel: "disabled", maxOutputTokens: 1 })), {
    reasoning_effort: "none",
  });
});

test("fleet-sando-run's refs keep their ids and an unchanged {} map", () => {
  for (const id of ["forge-crack", "forge-bonsai2", "forge-lily"]) {
    const seat = SEATS.find((s) => s.providerId === id);
    assert.ok(seat, id);
    assert.equal(reasoningMap(seat, 0), "{}");
  }
});

test("provider_config keeps the user's default pick and drops the old stale providers", () => {
  const resolved = resolveSeats({
    registry: parseRegistry(REGISTRY_TEXT),
    tiers: TIERS,
    relay: RELAY,
    now: NOW,
  });
  const cfg = buildProviderConfig(resolved, {
    config: { defaultModelSelection: { providerId: "forge-bonsai2", modelId: "bonsai2-27b" } },
  });
  assert.deepEqual(cfg.config.defaultModelSelection, {
    providerId: "forge-bonsai2",
    modelId: "bonsai2-27b",
  });
  const ids = cfg.config.providerOrder;
  for (const stale of RETIRED_PROVIDER_IDS) assert.ok(!ids.includes(stale), stale);
  assert.ok(!ids.includes("forge-arete"));
  const fallback = buildProviderConfig(resolved, {
    config: { defaultModelSelection: { providerId: "forge-gemma12", modelId: "x" } },
  });
  assert.deepEqual(fallback.config.defaultModelSelection, {
    providerId: "forge-crack",
    modelId: "qwen3.8-27b",
  });
  const rule = cfg.config.providerConfigRules.providerRules.find(
    (r) => r.providerId === "forge-haiden",
  );
  assert.equal(rule.config.api.baseUrl, "http://127.0.0.1:8097/v1");
  assert.equal(rule.config.group, "standard-personal");
  const cat = buildCatalog(resolved, "t");
  assert.ok(cat.dropped.some((d) => d.providerId === "forge-arete"));
  assert.ok(cat.seats.every((s) => !("apiKey" in s)));
});
