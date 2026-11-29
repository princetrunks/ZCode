// Sando seats (2026-11-29): client side of GET /api/sando/seats (packages/server/src/sandoSeats.ts).
// The model picker shows each forge seat's live state as its group badge, so a seat that is asleep says
// "start on demand" instead of disappearing. Sando never starts a seat itself.
import { useEffect, useState } from "react";

export type SandoSeatState = "up" | "on-demand" | "by-hand" | "down" | "cloud-off";

export interface SandoSeatView {
  state: SandoSeatState;
  port: number;
  card: number | null;
  start: string;
  note?: string;
}

export const SANDO_SEATS_POLL_MS = 30_000;

const BADGE: Record<SandoSeatState, string> = {
  up: "● up",
  "on-demand": "○ start on demand",
  "by-hand": "○ started by hand",
  down: "✕ down",
  "cloud-off": "☁ relay off",
};

/** The picker badge for one seat; the note (e.g. "Kagi not verified") wins over a plain "up". */
export function seatBadge(seat: SandoSeatView | undefined): string | undefined {
  if (!seat) return undefined;
  if (seat.state === "up" && seat.note) return "● up (plain)";
  return BADGE[seat.state];
}

export function seatBadgeMap(seats: Record<string, SandoSeatView>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, seat] of Object.entries(seats)) {
    const badge = seatBadge(seat);
    if (badge) out[id] = badge;
  }
  return out;
}

export async function fetchSandoSeats(): Promise<Record<string, SandoSeatView>> {
  const res = await fetch("/api/sando/seats", { credentials: "same-origin", cache: "no-store" });
  if (!res.ok) return {};
  const data = (await res.json().catch(() => ({}))) as { seats?: Record<string, SandoSeatView> };
  return data.seats ?? {};
}

/** providerId → badge text, refreshed every 30 s; {} when the route is missing (desktop build, old server). */
export function useSandoSeatBadges(): Record<string, string> {
  const [badges, setBadges] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetchSandoSeats()
        .then((seats) => {
          if (alive) setBadges(seatBadgeMap(seats));
        })
        .catch(() => {
          // keep the last badges; the picker works without them
        });
    void load();
    const timer = setInterval(load, SANDO_SEATS_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  return badges;
}
