// Sando (ShrineTech): ```audio and ```abtest blocks — same contract as the Planner (Project_Planner client/src/lib/audioSpec.js,
// 2026-10-27; abtest ported 2026-11-29). Ported, not copied: every URL is absolute (the Planner is another origin here).
//   ```audio {"src": "filler_lora_ab/01_a.wav", "label": "Take 1"}   (or {"tracks": [{src, label}, …]}, or a bare src)
//   ```abtest {"title": "Filler LoRA b15", "question": "Which sounds more like Lily?",
//              "pairs": [{"id": "01", "a": "filler_lora_ab/01_a.wav", "b": "filler_lora_ab/01_b.wav", "prompt": "…", "note": "…"}]}
// Files are served by the PLANNER (GET /api/lily/media/shared, owner only, allowlisted folders, Range/206), so the
// player points at the Planner on the same site as this workbench: projects.shrinetech.io next to sando.shrinetech.io,
// or the same LAN / Tailscale host on :4001. The Planner's pp_media cookie (same-site) authenticates the request;
// a browser that is not logged in to the Planner gets a "could not load" line. Outside URLs are refused.
// An abtest's picks go back as the same "Form answers:" message a ```form sends (composeFormAnswer, answers-json included).
import { composeFormAnswer, formKey, type FormAnswers, type FormSpec } from "./formSpec.js";

export interface AudioTrack {
  src: string;
  url: string;
  label: string;
}
export type AudioParse =
  | { ok: true; tracks: AudioTrack[]; title: string }
  | { ok: false; error: string };

export const isAudioLanguage = (lang: string | undefined | null): boolean =>
  String(lang || "")
    .trim()
    .toLowerCase() === "audio";

const PLANNER_MEDIA = /^\/api\/(?:lily\/media|attachments\/file)\//;

/** Where the Planner lives, seen from this page. */
export function plannerOrigin(
  loc: { protocol: string; hostname: string } | null = typeof location !== "undefined"
    ? location
    : null,
): string {
  if (!loc || /(^|\.)shrinetech\.io$/i.test(loc.hostname)) return "https://projects.shrinetech.io";
  return `${loc.protocol}//${loc.hostname}:4001`;
}

export function audioUrl(
  src: unknown,
  origin = plannerOrigin(),
): { ok: true; url: string } | { ok: false; error: string } {
  const s = String(src ?? "").trim();
  if (!s) return { ok: false, error: "no file" };
  if (PLANNER_MEDIA.test(s) && !s.includes("..")) return { ok: true, url: origin + s };
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith("//"))
    return { ok: false, error: "only Planner files play here" };
  return { ok: true, url: `${origin}/api/lily/media/shared?p=${encodeURIComponent(s)}` };
}

const fileName = (s: string): string => s.split(/[\\/]/).filter(Boolean).pop() || s;

export function parseAudioSpec(src: string, origin = plannerOrigin()): AudioParse {
  const text = String(src || "").trim();
  let raw: any;
  if (/^[[{"]/.test(text)) {
    try {
      raw = JSON.parse(text);
    } catch (e) {
      return { ok: false, error: `not valid JSON (${(e as Error).message})` };
    }
  } else raw = { src: text };
  if (typeof raw === "string") raw = { src: raw };
  const list: any[] = Array.isArray(raw) ? raw : Array.isArray(raw?.tracks) ? raw.tracks : [raw];
  const tracks: AudioTrack[] = [];
  const errors: string[] = [];
  for (const t of list.slice(0, 12)) {
    const item = typeof t === "string" ? { src: t } : t;
    if (!item || typeof item !== "object" || !item.src) continue;
    const u = audioUrl(item.src, origin);
    if (!u.ok) {
      errors.push(`${fileName(String(item.src))}: ${u.error}`);
      continue;
    }
    tracks.push({
      src: String(item.src),
      url: u.url,
      label: String(item.label || fileName(String(item.src))),
    });
  }
  if (!tracks.length) return { ok: false, error: errors[0] || 'needs a "src"' };
  return { ok: true, tracks, title: Array.isArray(raw) ? "" : String(raw.title || "") };
}

export const AB_CHOICES: readonly { value: string; label: string }[] = [
  { value: "A", label: "A" },
  { value: "B", label: "B" },
  { value: "Same", label: "Same" },
];

export interface AbPair {
  id: string;
  a: string;
  b: string;
  aUrl: string;
  bUrl: string;
  prompt: string;
  note: string;
}
export interface AbTest {
  id: string;
  title: string;
  question: string;
  submit: string;
  comment: boolean;
  pairs: AbPair[];
  skipped: string[];
}
export type AbtestParse = { ok: true; test: AbTest } | { ok: false; error: string };

export const isAbtestLanguage = (lang: string | undefined | null): boolean =>
  ["abtest", "ab"].includes(
    String(lang || "")
      .trim()
      .toLowerCase(),
  );

/** Pairs need an a and a b; ids are de-duplicated (Planner parseAbtestSpec). */
export function parseAbtestSpec(src: string, origin = plannerOrigin()): AbtestParse {
  let raw: any;
  try {
    raw = JSON.parse(String(src || ""));
  } catch (e) {
    return { ok: false, error: `not valid JSON (${(e as Error).message})` };
  }
  if (Array.isArray(raw)) raw = { pairs: raw };
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.pairs) || !raw.pairs.length)
    return { ok: false, error: 'needs a "pairs" list' };
  const seen = new Set<string>();
  const pairs: AbPair[] = [];
  const errors: string[] = [];
  (raw.pairs as any[]).slice(0, 40).forEach((pr, i) => {
    if (!pr || typeof pr !== "object" || !pr.a || !pr.b) return;
    const a = audioUrl(pr.a, origin);
    const b = audioUrl(pr.b, origin);
    if (!a.ok || !b.ok) {
      errors.push(`pair ${pr.id ?? i + 1}: ${(!a.ok ? a : (b as { error: string })).error}`);
      return;
    }
    let id = String(pr.id ?? "").trim() || String(i + 1).padStart(2, "0");
    while (seen.has(id)) id = `${id}_${i + 1}`;
    seen.add(id);
    pairs.push({
      id,
      a: String(pr.a),
      b: String(pr.b),
      aUrl: a.url,
      bUrl: b.url,
      prompt: pr.prompt ? String(pr.prompt) : "",
      note: pr.note ? String(pr.note) : "",
    });
  });
  if (!pairs.length) return { ok: false, error: errors[0] || 'no pair has both "a" and "b"' };
  return {
    ok: true,
    test: {
      id: String(raw.id || ""),
      title: String(raw.title || "A/B listening test"),
      question: String(raw.question || "Which one sounds better?"),
      submit: String(raw.submit || "Send answers"),
      comment: raw.comment !== false,
      pairs,
      skipped: errors,
    },
  };
}

/** The abtest as a form (formSpec shape), so composeFormAnswer writes the reply. */
export function abtestAsForm(test: AbTest): FormSpec {
  const fields: FormSpec["fields"] = test.pairs.map((p) => ({
    id: p.id,
    label: `Pair ${p.id}${p.prompt ? ` (“${p.prompt.slice(0, 60)}”)` : ""}`,
    type: "choice",
    options: AB_CHOICES.map((c) => ({ ...c })),
    required: false,
  }));
  if (test.comment) fields.push({ id: "comment", label: "Comment", type: "text", required: false });
  return {
    id: test.id || test.title,
    title: `${test.title} — ${test.question}`,
    intro: "",
    submit: test.submit,
    fields,
  };
}

export const composeAbAnswer = (test: AbTest, answers: FormAnswers): string =>
  composeFormAnswer(abtestAsForm(test), answers);

export const abtestKey = (src: string, scope = ""): string => formKey(`abtest\n${src}`, scope);
