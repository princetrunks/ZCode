// Sando seats (2026-11-29): live state of the forge seats in the model picker.
//
// scripts/sando-forge-seats.mjs writes ~/.zcode/v2/sando-seats.json (ports, card, how a seat is started) next to the
// provider_config.json it generates. GET /api/sando/seats probes each seat's loopback port and answers
//   { seats: { <providerId>: { state: "up" | "on-demand" | "by-hand" | "down" | "cloud-off", port, card, start, note? } } }
// so the picker can say "start on demand" instead of hiding a seat. Read-only: it never starts, wakes or switches anything
// (no forge-mode from Sando). Only loopback ports from the catalog are probed; the catalog holds no secrets.
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";

export type SeatKind = "resident" | "on-demand" | "by-hand" | "cloud";
export type SeatState = "up" | "on-demand" | "by-hand" | "down" | "cloud-off";

export interface SeatCatalogEntry {
  providerId: string;
  modelId: string;
  port: number;
  ctx: number;
  card: number | null;
  kind: SeatKind;
  start: string;
  note?: string;
}

export interface SeatView {
  state: SeatState;
  port: number;
  card: number | null;
  start: string;
  note?: string;
}

export interface SandoSeatsOptions {
  home?: string;
  env?: NodeJS.ProcessEnv;
  /** Port probe; resolves true when 127.0.0.1:<port> answers /health (or /v1/models). */
  probe?: (port: number) => Promise<boolean>;
  cacheMs?: number;
  now?: () => number;
}

const KINDS = new Set<SeatKind>(["resident", "on-demand", "by-hand", "cloud"]);
const PROVIDER_ID = /^[A-Za-z0-9._-]{1,64}$/u;

export function seatsFile(home: string, env: NodeJS.ProcessEnv = process.env): string {
  return env.SANDO_SEATS_FILE?.trim() || join(home, ".zcode", "v2", "sando-seats.json");
}

/** Validates the catalog file; bad rows are dropped rather than trusted (ports must be loopback service ports). */
export function parseSeatCatalog(raw: unknown): SeatCatalogEntry[] {
  const seats = (raw as { seats?: unknown } | null)?.seats;
  if (!Array.isArray(seats)) return [];
  const out: SeatCatalogEntry[] = [];
  for (const s of seats as Record<string, unknown>[]) {
    const port = Number(s?.port);
    const kind = s?.kind as SeatKind;
    if (typeof s?.providerId !== "string" || !PROVIDER_ID.test(s.providerId)) continue;
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || !KINDS.has(kind)) continue;
    out.push({
      providerId: s.providerId,
      modelId: String(s.modelId ?? ""),
      port,
      ctx: Number(s.ctx) || 0,
      card: Number.isInteger(s.card) ? (s.card as number) : null,
      kind,
      start: String(s.start ?? "").slice(0, 200),
      ...(typeof s.note === "string" && s.note ? { note: s.note.slice(0, 200) } : {}),
    });
  }
  return out;
}

/** A seat that does not answer is "on-demand" / "by-hand" when that is how it is meant to come up, "down" when it should be up. */
export function seatState(kind: SeatKind, up: boolean): SeatState {
  if (up) return "up";
  if (kind === "cloud") return "cloud-off";
  if (kind === "on-demand" || kind === "by-hand") return kind;
  return "down";
}

async function defaultProbe(port: number): Promise<boolean> {
  for (const path of ["/health", "/v1/models"]) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}${path}`, {
        signal: AbortSignal.timeout(1200),
      });
      if (r.ok) return true;
    } catch {
      // next path, then down
    }
  }
  return false;
}

export function createSandoSeatsService(options: SandoSeatsOptions = {}) {
  const home = options.home ?? homedir();
  const env = options.env ?? process.env;
  const probe = options.probe ?? defaultProbe;
  const cacheMs = options.cacheMs ?? 10_000;
  const now = options.now ?? Date.now;
  let cache: { at: number; value: Record<string, SeatView> } | null = null;

  async function list(): Promise<Record<string, SeatView>> {
    if (cache && now() - cache.at < cacheMs) return cache.value;
    let catalog: SeatCatalogEntry[] = [];
    try {
      catalog = parseSeatCatalog(JSON.parse(await readFile(seatsFile(home, env), "utf8")));
    } catch {
      catalog = [];
    }
    const ports = [...new Set(catalog.map((s) => s.port))];
    const upByPort = new Map(
      await Promise.all(ports.map(async (p) => [p, await probe(p)] as const)),
    );
    const value: Record<string, SeatView> = {};
    for (const s of catalog) {
      value[s.providerId] = {
        state: seatState(s.kind, upByPort.get(s.port) === true),
        port: s.port,
        card: s.card,
        start: s.start,
        ...(s.note ? { note: s.note } : {}),
      };
    }
    cache = { at: now(), value };
    return value;
  }

  return { list };
}

/** Registers GET /api/sando/seats; call after the auth middleware (same rule as the board routes). */
export function registerSandoSeatsRoutes(app: Hono, options: SandoSeatsOptions = {}) {
  const service = createSandoSeatsService(options);
  app.get("/api/sando/seats", async (c) => c.json({ seats: await service.list() }));
}
