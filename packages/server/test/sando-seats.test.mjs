// Sando seats route (2026-11-29): picker badges from ~/.zcode/v2/sando-seats.json + loopback probes; read-only.
// Run: pnpm exec tsx --test packages/server/test/sando-seats.test.mjs (repo root).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { parseSeatCatalog, registerSandoSeatsRoutes, seatState } from "../src/sandoSeats.ts";

function home(catalog) {
  const dir = mkdtempSync(join(tmpdir(), "sando-seats-"));
  mkdirSync(join(dir, ".zcode", "v2"), { recursive: true });
  if (catalog !== undefined)
    writeFileSync(join(dir, ".zcode", "v2", "sando-seats.json"), JSON.stringify(catalog));
  return dir;
}

const CATALOG = {
  seats: [
    {
      providerId: "forge-haiden",
      modelId: "qwen3.8-27b",
      port: 8097,
      ctx: 131072,
      card: 1,
      kind: "resident",
      start: "card 1 default",
    },
    {
      providerId: "forge-crack",
      modelId: "qwen3.8-27b",
      port: 8097,
      ctx: 131072,
      card: 1,
      kind: "resident",
      start: "x",
    },
    {
      providerId: "forge-kintsugi",
      modelId: "kintsugi-27b",
      port: 8110,
      ctx: 262144,
      card: 1,
      kind: "on-demand",
      start: "forge-mode kintsugi",
    },
    {
      providerId: "forge-inkling-uik",
      modelId: "u",
      port: 8111,
      ctx: 1,
      card: 1,
      kind: "by-hand",
      start: "uik-seat up",
    },
    {
      providerId: "forge-lily",
      modelId: "lily-9b",
      port: 8099,
      ctx: 32768,
      card: 0,
      kind: "resident",
      start: "resident",
    },
    {
      providerId: "cloud-gemini-neon",
      modelId: "gemini-4-neon",
      port: 8145,
      ctx: 1,
      card: null,
      kind: "cloud",
      start: "proxy",
    },
    { providerId: "bad id!", port: 8097, kind: "resident" },
    { providerId: "forge-low", port: 80, kind: "resident" },
    { providerId: "forge-kind", port: 9000, kind: "wake-it" },
  ],
};

test("seatState: asleep on purpose is not 'down'", () => {
  assert.equal(seatState("resident", true), "up");
  assert.equal(seatState("resident", false), "down");
  assert.equal(seatState("on-demand", false), "on-demand");
  assert.equal(seatState("by-hand", false), "by-hand");
  assert.equal(seatState("cloud", false), "cloud-off");
});

test("parseSeatCatalog drops bad ids, privileged ports and unknown kinds", () => {
  const ids = parseSeatCatalog(CATALOG).map((s) => s.providerId);
  assert.deepEqual(ids, [
    "forge-haiden",
    "forge-crack",
    "forge-kintsugi",
    "forge-inkling-uik",
    "forge-lily",
    "cloud-gemini-neon",
  ]);
  assert.deepEqual(parseSeatCatalog(null), []);
  assert.deepEqual(parseSeatCatalog({ seats: "x" }), []);
});

test("GET /api/sando/seats probes each port once and reports per seat", async () => {
  const probed = [];
  const app = new Hono();
  registerSandoSeatsRoutes(app, {
    home: home(CATALOG),
    env: {},
    probe: async (port) => {
      probed.push(port);
      return port === 8097;
    },
  });
  const res = await app.request("/api/sando/seats");
  assert.equal(res.status, 200);
  const { seats } = await res.json();
  assert.equal(seats["forge-haiden"].state, "up");
  assert.equal(seats["forge-crack"].state, "up");
  assert.equal(seats["forge-kintsugi"].state, "on-demand");
  assert.equal(seats["forge-kintsugi"].start, "forge-mode kintsugi");
  assert.equal(seats["forge-inkling-uik"].state, "by-hand");
  assert.equal(seats["forge-lily"].state, "down");
  assert.equal(seats["cloud-gemini-neon"].state, "cloud-off");
  assert.equal(seats["bad id!"], undefined);
  assert.deepEqual(probed.sort(), [8097, 8099, 8110, 8111, 8145]);
});

test("results are cached; a missing catalog is an empty list, not an error", async () => {
  let calls = 0;
  let t = 0;
  const app = new Hono();
  registerSandoSeatsRoutes(app, {
    home: home(CATALOG),
    env: {},
    now: () => t,
    cacheMs: 1000,
    probe: async () => {
      calls += 1;
      return true;
    },
  });
  await app.request("/api/sando/seats");
  await app.request("/api/sando/seats");
  assert.equal(calls, 5);
  t = 2000;
  await app.request("/api/sando/seats");
  assert.equal(calls, 10);
  const empty = new Hono();
  registerSandoSeatsRoutes(empty, { home: home(undefined), env: {}, probe: async () => true });
  const res = await empty.request("/api/sando/seats");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { seats: {} });
});
