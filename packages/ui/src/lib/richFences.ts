// Sando (ShrineTech): which fenced-code languages draw as rich blocks in assistant replies (2026-10-27; abtest, model3d and
// usage3d 2026-11-29). chartSpec.js is a verbatim Planner copy, so the Sando-only helpers live here. Aliases follow the
// Planner's lib/richText.js (ab → abtest, 3d → model3d).
const lang = (l: string | undefined | null): string =>
  String(l || "")
    .trim()
    .toLowerCase();
export const isChartLanguage = (l: string | undefined | null): boolean => lang(l) === "chart";
export const isFlowLanguage = (l: string | undefined | null): boolean => lang(l) === "flow";
export const isModel3dLanguage = (l: string | undefined | null): boolean =>
  ["model3d", "3d"].includes(lang(l));
export const isUsage3dLanguage = (l: string | undefined | null): boolean => lang(l) === "usage3d";
export { isAbtestLanguage, isAudioLanguage } from "./audioSpec.js";

const RICH_LANGS = new Set([
  "chart",
  "flow",
  "audio",
  "abtest",
  "ab",
  "model3d",
  "3d",
  "usage3d",
  "form",
]);

/**
 * While a reply streams, the body of its trailing UNCLOSED rich fence (```chart … with no closing ``` yet), else null.
 * That fence stays plain code until it closes; every closed fence above it already draws (same rule as the Planner).
 */
export function openRichFence(markdown: string): { language: string; body: string } | null {
  const lines = String(markdown || "").split("\n");
  let open: { fence: string; language: string; start: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!open) {
      const m = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)/.exec(line);
      if (m) open = { fence: m[1] ?? "```", language: (m[2] ?? "").toLowerCase(), start: i + 1 };
    } else {
      const close = new RegExp(
        `^ {0,3}${open.fence[0] === "`" ? "`" : "~"}{${open.fence.length},}[ \\t]*$`,
      );
      if (close.test(line)) open = null;
    }
  }
  if (!open || !RICH_LANGS.has(open.language)) return null;
  return { language: open.language, body: lines.slice(open.start).join("\n") };
}

/** Is this code block the fence that is still streaming (so it must stay plain code for now)? */
export function isStillOpenFence(
  open: { language: string; body: string } | null,
  language: string | undefined | null,
  code: string,
): boolean {
  if (!open) return false;
  const alias = (l: string) => (l === "ab" ? "abtest" : l === "3d" ? "model3d" : l);
  if (alias(open.language) !== alias(lang(language))) return false;
  const a = open.body.trim();
  const b = String(code || "").trim();
  return a === b || a.startsWith(b) || b.startsWith(a);
}
