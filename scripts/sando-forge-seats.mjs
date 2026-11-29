#!/usr/bin/env node
// Sando (ShrineTech, 2026-11-29): the model picker = the forge seats that can run today.
//
// Chuck 2026-11-29: "make sure Sando is up to date with all the local / custom models we can run". This script reads the forge
// itself and writes Sando's provider list (~/.zcode/v2/provider_config.json) plus a seat catalog (~/.zcode/v2/sando-seats.json)
// that the web server's GET /api/sando/seats turns into the picker's live "up / start on demand / down" badges.
//
// Sources, read every run (nothing is copied by hand):
//   - the Planner's services/modelRegistry.js SEED (port, model id, residency): a seat whose row is `retired` is left out, a port
//     that moved wins over the table below;
//   - the Planner's services/localTiers.js TIERS (the Suzu / Haiden / Okumiya labels) and services/cloudRelayModels.js (Qwen4-Max);
//   - systemd user units (does the unit exist, is it running), and the unit's weights file when its ExecStart names one;
//   - each server's /props (the served n_ctx; a running seat gets its real window) and CRACK's /lora-adapters + the Kagi
//     marker (~/.local/state/kagi-seat/verified.json), so Haiden carries `lora: [{id, scale: 0.7}]` only when it is verified;
//   - forge card pins come from the table (they match `forge-card table`; --check compares them).
// Sando never starts or switches a seat: a seat that is down says how it is started (forge-mode … from a Planner chat or a
// terminal), it does not do it.
//
// Usage: node scripts/sando-forge-seats.mjs [--write] [--json] [--check]
//   (default) print the table it would write · --write back up and write both files · --json print the catalog ·
//   --check exit 1 when the written provider_config.json differs from the forge (ids / ports / dropped seats).
// Test hooks: SANDO_SEATS_PLANNER_DIR, SANDO_SEATS_V2_DIR, SANDO_SEATS_NO_PROBE=1.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const HOME = homedir();
export const KAGI_SCALE = 0.7;

import { SEATS, RETIRED_PROVIDER_IDS } from "./sando-forge-seats.data.mjs";

export { SEATS, RETIRED_PROVIDER_IDS };

// ── Planner sources ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** modelRegistry.js SEED → { slug: { port, modelId, residency } }. Text parse: importing the file would open the Planner DB. */
export function parseRegistry(text) {
  const out = {};
  const re =
    /slug:\s*'([^']+)'[\s\S]*?port:\s*(\d+),\s*model_id:\s*'([^']+)',\s*residency:\s*'([^']+)'/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (!out[m[1]]) out[m[1]] = { port: Number(m[2]), modelId: m[3], residency: m[4] };
  }
  return out;
}

async function plannerModules(dir) {
  const svc = join(dir, "server/src/services");
  const read = (f) => (existsSync(join(svc, f)) ? readFileSync(join(svc, f), "utf8") : "");
  let tiers = {};
  let relay = {};
  try {
    tiers = (await import(pathToFileURL(join(svc, "localTiers.js")).href)).TIERS || {};
  } catch {
    tiers = {};
  }
  try {
    relay =
      (await import(pathToFileURL(join(svc, "cloudRelayModels.js")).href)).CLOUD_RELAY_MODELS || {};
  } catch {
    relay = {};
  }
  return { registry: parseRegistry(read("modelRegistry.js")), tiers, relay };
}

// ── forge probes ──────────────────────────────────────────────────────────────────────────────────────────────────────────
async function getJson(url, ms = 1500) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

function unitInfo(unit) {
  try {
    const out = execFileSync(
      "systemctl",
      ["--user", "show", "-p", "LoadState,ActiveState,ExecStart", `${unit}.service`],
      {
        encoding: "utf8",
        timeout: 5000,
      },
    );
    const get = (k) => (out.match(new RegExp(`^${k}=(.*)$`, "m")) || [])[1] || "";
    const exec = get("ExecStart");
    const weights = (exec.match(/(?:^|\s)(?:-m|--model)\s+(\S+\.gguf)/) || [])[1] || null;
    return {
      exists: get("LoadState") === "loaded",
      active: get("ActiveState") === "active",
      weights,
    };
  } catch {
    return { exists: false, active: false, weights: null };
  }
}

/** The Kagi adapter id on the running CRACK, or null when it is not verified for this CRACK process (then Haiden = plain). */
export function kagiLoraId(adapters, marker) {
  if (
    !Array.isArray(adapters) ||
    !marker ||
    marker.pass !== true ||
    typeof marker.lora_path !== "string"
  )
    return null;
  const hit = adapters.find((a) => a && a.path === marker.lora_path);
  return hit && Number.isInteger(hit.id) ? hit.id : null;
}

async function probe(seats) {
  const live = {};
  const noProbe = process.env.SANDO_SEATS_NO_PROBE === "1";
  for (const s of seats) {
    if (live[s.port] || noProbe) continue;
    const props = await getJson(`http://127.0.0.1:${s.port}/props`);
    const health = props ? true : Boolean(await getJson(`http://127.0.0.1:${s.port}/health`));
    const nCtx = Number(props?.default_generation_settings?.n_ctx ?? props?.n_ctx) || null;
    live[s.port] = { up: health, nCtx };
  }
  let kagi = null;
  if (!noProbe) {
    const adapters = await getJson("http://127.0.0.1:8097/lora-adapters");
    let marker = null;
    try {
      marker = JSON.parse(readFileSync(join(HOME, ".local/state/kagi-seat/verified.json"), "utf8"));
    } catch {
      marker = null;
    }
    kagi = kagiLoraId(adapters, marker);
  }
  return { live, kagi };
}

// ── build ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Request-body fields per Sando reasoning level, as a restricted-CEL option map (packages/model-option-map). Translated like the
 * Planner's localTiers.effortFields: qwen / gemma / kintsugi = chat_template_kwargs.enable_thinking; inkling = reasoning_effort
 * none / medium; strata = "none" when off and nothing when on (its seat default; a per-request change re-reads the prompt).
 * legacyMap seats (forge-crack, forge-bonsai2, forge-lily: fleet-sando-run's refs) keep "{}" so their requests stay as before;
 * Bonsai's per-request thinking field is not verified anyway.
 */
export function reasoningMap(seat, kagiId) {
  const lora =
    seat.kagi && Number.isInteger(kagiId)
      ? `"lora": [{"id": ${kagiId}, "scale": ${KAGI_SCALE}}]`
      : null;
  if (seat.legacyMap || seat.family === "cloud" || seat.family === "bonsai")
    return lora ? `{${lora}}` : "{}";
  if (seat.family === "strata")
    return 'reasoningLevel == "enabled" ? {} : {"reasoning_effort": "none"}';
  const think =
    seat.family === "inkling"
      ? '"reasoning_effort": reasoningLevel == "enabled" ? "medium" : "none"'
      : '"chat_template_kwargs": {"enable_thinking": reasoningLevel == "enabled"}';
  return `{${[lora, think].filter(Boolean).join(", ")}}`;
}

/**
 * Decide every seat: kept (with its live state) or dropped (with why). Pure given its inputs.
 * → [{ ...seat, label, state: "up"|"down", ctx, drop?: string, kagiId? }]
 */
export function resolveSeats({
  seats = SEATS,
  registry = {},
  tiers = {},
  relay = {},
  units = {},
  live = {},
  kagi = null,
  now = Date.now(),
  fileExists = existsSync,
} = {}) {
  return seats.map((seat) => {
    const s = { ...seat };
    if (s.slug) {
      const row = registry[s.slug];
      if (!row) return { ...s, drop: `not in the Planner registry (${s.slug})` };
      if (row.residency === "retired")
        return { ...s, drop: `retired in the Planner registry (${s.slug})` };
      s.port = row.port;
      s.modelId = row.modelId;
    }
    if (s.relay) {
      const r = relay[s.relay];
      if (!r) return { ...s, drop: `not in the Planner's cloud relay list (${s.relay})` };
      if (r.expires && now >= Date.parse(r.expires))
        return { ...s, drop: `relay trial expired ${r.expires}` };
      s.port = r.port ?? s.port;
      s.modelId = r.model ?? s.modelId;
    }
    if (s.unit) {
      const u = units[s.unit];
      if (u && !u.exists) return { ...s, drop: `no systemd unit ${s.unit}` };
      if (u?.weights && !fileExists(u.weights))
        return { ...s, drop: `weights missing: ${u.weights}` };
    }
    const l = live[s.port] || { up: false, nCtx: null };
    s.state = l.up ? "up" : "down";
    if (l.up && l.nCtx) s.ctx = l.nCtx;
    const tier = s.tier ? tiers[s.tier] : null;
    if (s.kagi) {
      s.kagiId = Number.isInteger(kagi) ? kagi : null;
      if (s.kagiId == null)
        s.note = "Kagi adapter not verified on this CRACK: answers as plain CRACK";
    }
    // A tier seat leads with its Planner name (Haiden / Suzu / Okumiya · Build …), read from localTiers.TIERS.
    const name = tier ? `${tier.internal} · ${s.title}` : s.title;
    const where = s.kind === "cloud" ? "cloud" : `card ${s.card}`;
    s.label = `${name} · :${s.port} · ${Math.round(s.ctx / 1024)}k · ${where}`;
    return s;
  });
}

function modelRule(seat) {
  return {
    modelId: seat.modelId,
    providerId: seat.providerId,
    config: {
      enabled: true,
      properties: {
        contextWindow: seat.ctx,
        supportsJsonSchemaOutput: false,
        supportsNativeWebSearch: false,
        supportsMidConversationSystem: false,
        inputFormat: { supportsImage: false, supportsVideo: false, supportsPdf: false },
      },
      optionSpecs: {
        reasoningLevel: { values: ["disabled", "enabled"], map: reasoningMap(seat, seat.kagiId) },
        maxOutputTokens: { max: seat.maxOut },
      },
    },
  };
}

/** provider_config.json (schemaVersion 1) from the kept seats; keeps the user's default pick when it still exists. */
export function buildProviderConfig(resolved, existing = null) {
  const kept = resolved.filter((s) => !s.drop);
  const providerRules = kept.map((s) => ({
    providerId: s.providerId,
    providerName: s.label,
    enabled: true,
    config: {
      group: "standard-personal",
      access: { type: "api-key", apiKey: s.kind === "cloud" ? "relay-holds-the-key" : "forge" },
      api: { type: "openai-chat-completions", baseUrl: `http://127.0.0.1:${s.port}/v1` },
      personalModelIds: [s.modelId],
      modelOrder: [s.modelId],
    },
  }));
  const prev = existing?.config?.defaultModelSelection;
  const keepPrev =
    prev && kept.some((s) => s.providerId === prev.providerId && s.modelId === prev.modelId);
  return {
    schemaVersion: 1,
    config: {
      providerOrder: kept.map((s) => s.providerId),
      providerConfigRules: { providerRules },
      modelConfigRules: { providerModelRules: [], manualProviderModelRules: kept.map(modelRule) },
      defaultModelSelection: keepPrev
        ? prev
        : { providerId: "forge-crack", modelId: "qwen3.8-27b" },
    },
  };
}

/** The catalog the web server reads for the picker badges (no secrets: ports and words only). */
export function buildCatalog(resolved, generatedAt = new Date().toISOString()) {
  return {
    generatedAt,
    seats: resolved
      .filter((s) => !s.drop)
      .map((s) => ({
        providerId: s.providerId,
        modelId: s.modelId,
        port: s.port,
        ctx: s.ctx,
        card: s.card ?? null,
        kind: s.kind,
        start: s.start,
        ...(s.note ? { note: s.note } : {}),
      })),
    dropped: resolved.filter((s) => s.drop).map((s) => ({ providerId: s.providerId, why: s.drop })),
  };
}

export async function collect({ plannerDir, seats = SEATS } = {}) {
  const { registry, tiers, relay } = await plannerModules(plannerDir);
  const units = {};
  for (const s of seats) if (s.unit && !units[s.unit]) units[s.unit] = unitInfo(s.unit);
  const { live, kagi } = await probe(seats);
  return resolveSeats({ seats, registry, tiers, relay, units, live, kagi });
}

function writeAtomic(file, obj) {
  writeFileSync(`${file}.tmp`, `${JSON.stringify(obj, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

async function main(argv) {
  const plannerDir = process.env.SANDO_SEATS_PLANNER_DIR || join(HOME, "apps/Project_Planner");
  const v2 = process.env.SANDO_SEATS_V2_DIR || join(HOME, ".zcode/v2");
  const resolved = await collect({ plannerDir });
  const cfgFile = join(v2, "provider_config.json");
  let existing = null;
  try {
    existing = JSON.parse(readFileSync(cfgFile, "utf8"));
  } catch {
    existing = null;
  }
  const next = buildProviderConfig(resolved, existing);
  const catalog = buildCatalog(resolved);
  if (argv.includes("--json")) {
    console.log(JSON.stringify(catalog, null, 2));
    return 0;
  }
  for (const s of resolved) {
    console.log(
      s.drop
        ? `  - ${s.providerId.padEnd(22)} DROPPED: ${s.drop}`
        : `  ${s.state === "up" ? "●" : "○"} ${s.providerId.padEnd(22)} ${s.label}${s.note ? `  [${s.note}]` : ""}`,
    );
  }
  if (argv.includes("--check")) {
    const ids = (c) =>
      JSON.stringify(
        (c?.config?.providerConfigRules?.providerRules || []).map((r) => [
          r.providerId,
          r.config?.api?.baseUrl,
        ]),
      );
    const same = ids(existing) === ids(next);
    console.log(
      same
        ? "check: provider_config.json matches the forge"
        : "check: provider_config.json is OUT OF DATE (run with --write)",
    );
    return same ? 0 : 1;
  }
  if (argv.includes("--write")) {
    mkdirSync(v2, { recursive: true });
    if (existsSync(cfgFile))
      copyFileSync(cfgFile, `${cfgFile}.bak-seats-${new Date().toISOString().slice(0, 10)}`);
    writeAtomic(cfgFile, next);
    writeAtomic(join(v2, "sando-seats.json"), catalog);
    console.log(
      `wrote ${cfgFile} (${next.config.providerOrder.length} seats) and sando-seats.json`,
    );
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err);
      process.exit(2);
    },
  );
}
