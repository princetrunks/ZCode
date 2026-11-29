// Sando seats: picker badges. Run: pnpm exec tsx --tsconfig packages/ui/tsconfig.json --test packages/ui/test/sandoSeats.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { seatBadge, seatBadgeMap } from "../src/lib/sandoSeats.js";
import { buildRegistryModelSelectGroups } from "../src/lib/modelSelectionGroups.js";

const seat = (state: "up" | "on-demand" | "by-hand" | "down" | "cloud-off", note?: string) => ({
  state,
  port: 8097,
  card: 1,
  start: "x",
  ...(note ? { note } : {}),
});

test("badges say how a seat comes up instead of hiding it", () => {
  assert.equal(seatBadge(seat("up")), "● up");
  assert.equal(seatBadge(seat("on-demand")), "○ start on demand");
  assert.equal(seatBadge(seat("by-hand")), "○ started by hand");
  assert.equal(seatBadge(seat("down")), "✕ down");
  assert.equal(seatBadge(seat("cloud-off")), "☁ relay off");
  assert.equal(seatBadge(seat("up", "Kagi not verified")), "● up (plain)");
  assert.equal(seatBadge(undefined), undefined);
  assert.deepEqual(seatBadgeMap({ a: seat("up"), b: seat("on-demand") }), {
    a: "● up",
    b: "○ start on demand",
  });
});

test("the picker group of a personal provider carries its seat badge", () => {
  const view = {
    revision: 1,
    providers: [
      {
        providerId: "forge-kintsugi",
        providerName: "Kintsugi 27B · :8110 · 256k · card 1",
        config: {
          api: { type: "openai-chat-completions" },
          access: { type: "api-key", apiKey: "forge" },
        },
        models: [{ modelId: "kintsugi-27b", config: {} }],
      },
      {
        providerId: "forge-crack",
        providerName: "CRACK 27B",
        config: {
          api: { type: "openai-chat-completions" },
          access: { type: "api-key", apiKey: "forge" },
        },
        models: [{ modelId: "qwen3.8-27b", config: {} }],
      },
    ],
  };
  const groups = buildRegistryModelSelectGroups("glm" as never, view as never, {
    seatBadges: { "forge-kintsugi": "○ start on demand" },
  });
  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.label, "Kintsugi 27B · :8110 · 256k · card 1");
  assert.equal(groups[0]?.labelBadge, "○ start on demand");
  assert.equal(groups[1]?.labelBadge, undefined);
});
