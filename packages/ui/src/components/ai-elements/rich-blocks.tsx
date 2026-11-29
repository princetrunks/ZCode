"use client";

// Sando (ShrineTech): rich blocks in assistant replies — ```chart, ```flow and ```audio (2026-10-27), ```abtest, ```model3d and
// ```usage3d (2026-11-29). Same contract as the Planner's Chat / Dive In / Lily (Project_Planner client/src/lib/richBlocks.js):
// the spec / render modules are verbatim Planner copies (lib/chartSpec.js, chartRender.js, enhancedCharts.js, model3dSpec.js,
// model3dColours.js, usage3dSpec.js, usage3dRender.js; model3dViewer.js is an adapted copy), these are the React wrappers.
// Every block keeps a "Source" toggle, and a chart has a "Table" view so no value hides behind hover or colour. A spec that
// does not parse shows its message above the plain code block (`fallback`).
//
// Live updates: message.tsx draws a block once its fence has CLOSED (a fence still streaming stays plain code). Renderers
// are lazy chunks (chartRender + echarts, three.js); once loaded they are kept in module variables and re-applied in a layout
// effect, so a re-mounted block (the reply finishing, a re-render) redraws before paint instead of flashing empty.
// 3D: at most MAX_LIVE_3D viewers hold a WebGL context (the oldest / an off-screen one goes back to its poster); every viewer
// is disposed on unmount. Model files come from the Planner (lib/audioSpec.ts plannerOrigin) through its owner-only shared
// route; Planner-only extras (printer toolpaths, "Loaded spools", a one-colour mesh's filament colour) are not offered here.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { cn } from "@/components/lib/utils.js";
import {
  chipClassName,
  chipOffClassName,
  chipOnClassName,
  textInputClassName,
} from "@/components/ai-elements/form-block.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { chartTable, parseChartSpec, parseFlowSpec, type FlowStatus } from "@/lib/chartSpec.js";
import {
  AB_CHOICES,
  abtestKey,
  composeAbAnswer,
  parseAbtestSpec,
  parseAudioSpec,
  plannerOrigin,
} from "@/lib/audioSpec.js";
import { FORM_SUBMIT_EVENT, type FormSubmitDetail } from "@/lib/formSpec.js";
import {
  formatSizeMm,
  formatTriangles,
  parseModel3dSpec,
  type Model3d,
} from "@/lib/model3dSpec.js";
import {
  modesFor,
  paletteForMode,
  type ColourInfo,
  type ColourLegendItem,
  type ColourMode,
} from "@/lib/model3dColours.js";
import { parseUsage3dSpec, usageText } from "@/lib/usage3dSpec.js";
import {
  isAbtestLanguage,
  isAudioLanguage,
  isChartLanguage,
  isFlowLanguage,
  isModel3dLanguage,
  isUsage3dLanguage,
} from "@/lib/richFences.js";
import type { Model3dInfo, Model3dViewer } from "@/lib/model3dViewer.js";

// ── lazy renderers, kept once loaded (synchronous re-apply) ──────────────────────────────────────────────────────────────
type ChartRenderModule = typeof import("@/lib/chartRender.js");
type ViewerModule = typeof import("@/lib/model3dViewer.js");
type Usage3dModule = typeof import("@/lib/usage3dRender.js");
let chartMod: ChartRenderModule | null = null;
let chartP: Promise<ChartRenderModule> | null = null;
const loadChartRender = (): Promise<ChartRenderModule> =>
  (chartP ??= import("@/lib/chartRender.js").then((m) => (chartMod = m)));
let viewerP: Promise<ViewerModule> | null = null;
const loadViewer = (): Promise<ViewerModule> =>
  (viewerP ??= import("@/lib/model3dViewer.js").then((m) => {
    m.setPlannerOrigin(plannerOrigin());
    return m;
  }));
let usage3dP: Promise<Usage3dModule> | null = null;
const loadUsage3d = (): Promise<Usage3dModule> => (usage3dP ??= import("@/lib/usage3dRender.js"));

const shellClass = "my-4 overflow-hidden rounded-lg border border-border bg-card text-ui-base";
const barButton =
  "rounded-md border border-border px-2 py-0.5 text-ui-xs text-muted-foreground transition-colors hover:text-foreground " +
  "outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

function BlockShell({
  kind,
  label,
  source,
  children,
  extra,
  showSource,
  onToggleSource,
  keepMounted = false,
  className,
  bodyClassName,
}: {
  kind: string;
  label?: string;
  source: string;
  children: ReactNode;
  extra?: ReactNode;
  showSource: boolean;
  onToggleSource: () => void;
  /** Keep the rendered view mounted (hidden) while the source shows: a live 3D viewer survives the toggle. */
  keepMounted?: boolean;
  className?: string;
  bodyClassName?: string;
}) {
  const { intl } = useZCodeIntl();
  return (
    <div className={cn(shellClass, className)} data-sando-rich={kind}>
      <div className="flex items-center gap-1.5 border-b border-border px-3 py-1.5">
        <span className="min-w-0 flex-1 truncate text-ui-xs text-muted-foreground" title={label}>
          {label ?? kind}
        </span>
        <button type="button" className={barButton} onClick={onToggleSource}>
          {showSource
            ? intl.formatMessage({ id: "sando.rich.rendered" })
            : intl.formatMessage({ id: "sando.rich.source" })}
        </button>
        {extra}
      </div>
      {showSource ? (
        <pre className="m-0 overflow-x-auto p-3 text-ui-xs text-muted-foreground">
          <code>{source}</code>
        </pre>
      ) : null}
      {keepMounted ? (
        // Same tree position either way, so React keeps the view (and its WebGL context) while the source shows.
        <div className={cn(bodyClassName, showSource && "hidden")}>{children}</div>
      ) : showSource ? null : (
        children
      )}
    </div>
  );
}

function Invalid({ message, fallback }: { message: string; fallback: ReactNode }) {
  return (
    <div className="my-4" data-sando-rich="error">
      <div className="mb-1 text-ui-sm text-muted-foreground">{message}</div>
      {fallback}
    </div>
  );
}

const offscreen = (el: Element): boolean => {
  const r = el.getBoundingClientRect();
  return r.bottom < 0 || r.top > window.innerHeight;
};

/** Run `start` once `el` scrolls near the viewport (200px margin, like the Planner); no IntersectionObserver → now. */
function whenVisible(el: Element, start: () => void): () => void {
  if (typeof IntersectionObserver !== "function") {
    start();
    return () => {};
  }
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      start();
    },
    { rootMargin: "200px 0px" },
  );
  io.observe(el);
  return () => io.disconnect();
}

// ── ```chart ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function ChartBlock({ code, fallback }: { code: string; fallback: ReactNode }) {
  const { intl } = useZCodeIntl();
  const parsed = useMemo(() => parseChartSpec(code), [code]);
  const host = useRef<HTMLDivElement | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [showTable, setShowTable] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [, setLoaded] = useState(chartMod !== null);

  useLayoutEffect(() => {
    if (!parsed.ok || showSource || showTable || !host.current) return undefined;
    const el = host.current;
    let handle: { destroy(): void } | null = null;
    const draw = (m: ChartRenderModule) => {
      el.replaceChildren();
      try {
        handle = m.renderChart(el, parsed.chart);
      } catch (e) {
        setFailed(String((e as Error)?.message || e).slice(0, 80));
      }
    };
    let live = true;
    // Loaded already: draw before paint (a re-mounted block never flashes empty).
    if (chartMod) draw(chartMod);
    else {
      loadChartRender()
        .then((m) => {
          if (!live || !el.isConnected) return;
          draw(m);
          setLoaded(true);
        })
        .catch(() => setFailed("renderer did not load"));
    }
    return () => {
      live = false;
      handle?.destroy();
    };
  }, [parsed, showSource, showTable]);

  if (!parsed.ok)
    return (
      <Invalid
        message={intl.formatMessage({ id: "sando.rich.chartInvalid" }, { error: parsed.error })}
        fallback={fallback}
      />
    );
  if (failed)
    return (
      <Invalid
        message={intl.formatMessage({ id: "sando.rich.chartInvalid" }, { error: failed })}
        fallback={fallback}
      />
    );
  const table = showTable ? chartTable(parsed.chart) : null;
  return (
    <BlockShell
      kind="chart"
      label={parsed.chart.type === "line" ? "chart" : `chart · ${parsed.chart.type}`}
      source={code}
      showSource={showSource}
      onToggleSource={() => setShowSource((v) => !v)}
      extra={
        <button type="button" className={barButton} onClick={() => setShowTable((v) => !v)}>
          {showTable
            ? intl.formatMessage({ id: "sando.rich.chart" })
            : intl.formatMessage({ id: "sando.rich.table" })}
        </button>
      }
    >
      {table ? (
        <div className="sando-chart overflow-x-auto px-3 py-2">
          {parsed.chart.title ? (
            <div className="mb-1 font-medium text-foreground">{parsed.chart.title}</div>
          ) : null}
          <table className="sando-chart__table">
            <thead>
              <tr>
                {table.head.map((h, i) => (
                  <th key={i}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j}>{c}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={host} className="sando-chart" />
      )}
    </BlockShell>
  );
}

// ── ```flow ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const FLOW_ICON: Record<FlowStatus, string> = { done: "✓", active: "●", blocked: "✕", todo: "○" };

export function FlowBlock({ code, fallback }: { code: string; fallback: ReactNode }) {
  const { intl } = useZCodeIntl();
  const parsed = useMemo(() => parseFlowSpec(code), [code]);
  const [showSource, setShowSource] = useState(false);
  if (!parsed.ok)
    return (
      <Invalid
        message={intl.formatMessage({ id: "sando.rich.flowInvalid" }, { error: parsed.error })}
        fallback={fallback}
      />
    );
  const { flow } = parsed;
  const word = (s: FlowStatus) => intl.formatMessage({ id: `sando.rich.flow.${s}` });
  const c = flow.counts;
  const summary = [
    intl.formatMessage(
      { id: "sando.rich.flow.summary" },
      { done: c.done, total: flow.steps.length },
    ),
    c.active ? `${c.active} ${word("active")}` : "",
    c.blocked ? `${c.blocked} ${word("blocked")}` : "",
    flow.updated,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <BlockShell
      kind="flow"
      source={code}
      showSource={showSource}
      onToggleSource={() => setShowSource((v) => !v)}
    >
      <div className="sando-flow px-3 py-2.5">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          {flow.title ? <div className="font-medium text-foreground">{flow.title}</div> : null}
          <div className="text-ui-xs text-muted-foreground">{summary}</div>
        </div>
        <ol className="sando-flow__steps">
          {flow.steps.map((s, i) => (
            <li key={i} className={cn("sando-flow__step", `is-${s.status}`)}>
              <span className="sando-flow__icon" aria-hidden>
                {FLOW_ICON[s.status]}
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="sando-flow__label">{s.label}</span>
                  <span className="sando-flow__status">{word(s.status)}</span>
                </div>
                {s.note ? <div className="text-ui-xs text-muted-foreground">{s.note}</div> : null}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </BlockShell>
  );
}

// ── ```audio ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
let playing: HTMLAudioElement | null = null; // one clip at a time across the page (audio and abtest)
function claimPlayback(audio: HTMLAudioElement) {
  if (playing && playing !== audio) {
    try {
      playing.pause();
    } catch {
      /* gone */
    }
  }
  playing = audio;
}

export function AudioBlock({ code, fallback }: { code: string; fallback: ReactNode }) {
  const { intl } = useZCodeIntl();
  const parsed = useMemo(() => parseAudioSpec(code), [code]);
  const [showSource, setShowSource] = useState(false);
  const [missing, setMissing] = useState<Record<number, boolean>>({});
  if (!parsed.ok)
    return (
      <Invalid
        message={intl.formatMessage({ id: "sando.rich.audioInvalid" }, { error: parsed.error })}
        fallback={fallback}
      />
    );
  return (
    <BlockShell
      kind="audio"
      source={code}
      showSource={showSource}
      onToggleSource={() => setShowSource((v) => !v)}
    >
      <div className="flex flex-col gap-2.5 px-3 py-2.5">
        {parsed.title ? <div className="font-medium text-foreground">{parsed.title}</div> : null}
        {parsed.tracks.map((t, i) => (
          <div key={t.url} className="flex min-w-0 flex-col gap-1">
            <div className="text-ui-sm text-muted-foreground break-all">{t.label}</div>
            <audio
              controls
              preload="metadata"
              src={t.url}
              className="h-10 w-full max-w-[480px]"
              onPlay={(e) => claimPlayback(e.currentTarget)}
              onError={() => setMissing((m) => ({ ...m, [i]: true }))}
            />
            {missing[i] ? (
              <div className="text-ui-xs text-amber-500">
                {intl.formatMessage({ id: "sando.rich.audioMissing" })}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </BlockShell>
  );
}

// ── ```abtest ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Picks go back as a chat message exactly like a ```form (the bubbling sando-form-submit event, SessionPane sends it; the
// block locks as "Sent" once the send is accepted). Answered state lives in localStorage per session + source. Once
// answered the picks lock but the players keep working, so the pairs can be heard again.
interface SavedAb {
  at: number;
  answers: Record<string, string>;
}
function readSavedAb(key: string): SavedAb | null {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "null") as SavedAb | null;
    return raw && typeof raw.at === "number" && raw.answers && typeof raw.answers === "object"
      ? raw
      : null;
  } catch {
    return null;
  }
}
const fmtTime = (t: number): string =>
  Number.isFinite(t)
    ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`
    : "–:––";

export function AbtestBlock({
  code,
  scope,
  fallback,
}: {
  code: string;
  scope?: string;
  fallback: ReactNode;
}) {
  const { intl } = useZCodeIntl();
  const parsed = useMemo(() => parseAbtestSpec(code), [code]);
  const key = useMemo(() => abtestKey(code, scope ?? ""), [code, scope]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [saved, setSaved] = useState<SavedAb | null>(() => readSavedAb(key));
  const [answers, setAnswers] = useState<Record<string, string>>(() => ({
    ...(saved?.answers ?? {}),
  }));
  const [editing, setEditing] = useState(false);
  const [sending, setSending] = useState(false);
  const [warning, setWarning] = useState("");
  const [current, setCurrent] = useState<string | null>(null); // `${pairId}:${side}`
  const [, setTick] = useState(0);
  const [missing, setMissing] = useState<Record<string, boolean>>({});
  const locked = (saved !== null && !editing) || sending;

  useEffect(() => {
    const audio = new Audio();
    audio.preload = "none";
    audioRef.current = audio;
    const repaint = () => setTick((n) => n + 1);
    const events = ["play", "pause", "ended", "timeupdate", "loadedmetadata"] as const;
    events.forEach((ev) => audio.addEventListener(ev, repaint));
    audio.addEventListener("play", () => claimPlayback(audio));
    return () => {
      events.forEach((ev) => audio.removeEventListener(ev, repaint));
      audio.pause();
      audio.removeAttribute("src");
      if (playing === audio) playing = null;
      audioRef.current = null;
    };
  }, []);

  const play = (id: string, url: string) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (current === id) {
      if (audio.paused) audio.play().catch(() => {});
      else audio.pause();
      return;
    }
    setCurrent(id);
    audio.onerror = () => setMissing((m) => ({ ...m, [id]: true }));
    audio.src = url;
    audio.currentTime = 0;
    audio.play().catch(() => {});
  };

  const handleSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      event.stopPropagation();
      if (!parsed.ok || sending) return;
      const { test } = parsed;
      if (!test.pairs.some((p) => answers[p.id])) {
        setWarning(intl.formatMessage({ id: "sando.rich.abtest.pickOne" }));
        return;
      }
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(answers))
        if (typeof v === "string" && v.trim()) clean[k] = v.trim();
      let result: Promise<boolean> | null = null;
      const detail: FormSubmitDetail = {
        text: composeAbAnswer(test, clean),
        answers: clean,
        formId: test.id || test.title,
        accept: (r) => {
          result = r;
        },
      };
      const evt = new CustomEvent<FormSubmitDetail>(FORM_SUBMIT_EVENT, {
        bubbles: true,
        cancelable: true,
        detail,
      });
      rootRef.current?.dispatchEvent(evt);
      const pending = result as Promise<boolean> | null;
      if (!evt.defaultPrevented || !pending) {
        setWarning(intl.formatMessage({ id: "sando.form.noListener" }));
        return;
      }
      setWarning("");
      setSending(true);
      pending
        .then((ok) => {
          if (!ok) {
            setWarning(intl.formatMessage({ id: "sando.form.notSent" }));
            return;
          }
          audioRef.current?.pause();
          const next = { at: Date.now(), answers: clean };
          try {
            localStorage.setItem(key, JSON.stringify(next));
          } catch {
            /* private mode: still sent */
          }
          setSaved(next);
          setEditing(false);
        })
        .catch(() => setWarning(intl.formatMessage({ id: "sando.form.notSent" })))
        .finally(() => setSending(false));
    },
    [answers, intl, key, parsed, sending],
  );

  if (!parsed.ok)
    return (
      <Invalid
        message={intl.formatMessage({ id: "sando.rich.abtestInvalid" }, { error: parsed.error })}
        fallback={fallback}
      />
    );
  const { test } = parsed;
  const audio = audioRef.current;
  const answered = saved !== null && !editing;
  const answeredAt = saved
    ? new Date(saved.at).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "";
  const playButton = (pairId: string, side: "A" | "B", url: string, file: string) => {
    const id = `${pairId}:${side}`;
    const isCurrent = current === id && !!audio;
    const on = isCurrent && !audio.paused;
    return (
      <button
        type="button"
        className={cn(
          "inline-flex min-h-11 min-w-24 items-center gap-2 rounded-md border px-3.5 py-2 text-ui-sm transition-colors outline-none",
          "focus-visible:ring-2 focus-visible:ring-ring",
          missing[id]
            ? "border-amber-500 text-amber-500"
            : on
              ? "border-primary bg-primary/15 text-foreground"
              : "border-border bg-background text-foreground hover:bg-hover",
        )}
        title={
          missing[id]
            ? intl.formatMessage({ id: "sando.rich.audioMissing" })
            : intl.formatMessage({ id: "sando.rich.abtest.play" }, { side, file })
        }
        aria-pressed={on}
        onClick={(e) => {
          e.stopPropagation();
          play(id, url);
        }}
      >
        <span className="w-[1.2em] text-center text-ui-xs" aria-hidden>
          {on ? "❚❚" : "▶"}
        </span>
        <span className="font-semibold">{side}</span>
        <span className="text-ui-xs tabular-nums text-muted-foreground">
          {isCurrent && audio.currentTime > 0
            ? `${fmtTime(audio.currentTime)} / ${fmtTime(audio.duration)}`
            : ""}
        </span>
      </button>
    );
  };
  return (
    <BlockShell
      kind="abtest"
      label={intl.formatMessage({ id: "sando.rich.abtest.label" })}
      source={code}
      showSource={showSource}
      onToggleSource={() => setShowSource((v) => !v)}
    >
      <div
        ref={rootRef}
        className="p-3 max-md:p-2.5"
        data-sando-abtest={answered ? "answered" : "open"}
      >
        <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-3">
          <div>
            <div className="font-medium text-foreground">{test.title}</div>
            <p className="mt-1 text-ui-sm text-muted-foreground">{test.question}</p>
            {test.skipped.length ? (
              <div className="mt-1 text-ui-xs text-amber-500">
                {intl.formatMessage(
                  { id: "sando.rich.abtest.leftOut" },
                  { list: test.skipped.join("; ") },
                )}
              </div>
            ) : null}
          </div>
          {test.pairs.map((p) => (
            <fieldset key={p.id} className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
              <legend className="mb-1.5 p-0 text-ui-sm font-medium text-foreground">
                {intl.formatMessage({ id: "sando.rich.abtest.pair" }, { id: p.id })}
              </legend>
              {p.prompt ? (
                <div className="text-ui-sm text-foreground break-words">“{p.prompt}”</div>
              ) : null}
              {p.note ? <div className="text-ui-xs text-muted-foreground">{p.note}</div> : null}
              <div className="flex flex-wrap gap-2">
                {playButton(p.id, "A", p.aUrl, p.a)}
                {playButton(p.id, "B", p.bUrl, p.b)}
              </div>
              <div className="flex flex-wrap gap-1.5" role="radiogroup">
                {AB_CHOICES.map((c) => {
                  const on = answers[p.id] === c.value;
                  return (
                    <button
                      key={c.value}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={locked}
                      className={cn(
                        chipClassName,
                        "min-w-14 justify-center",
                        on ? chipOnClassName : chipOffClassName,
                      )}
                      onClick={() => {
                        setWarning("");
                        setAnswers((prev) => ({
                          ...prev,
                          [p.id]: prev[p.id] === c.value ? "" : c.value,
                        }));
                      }}
                    >
                      {c.value === "Same"
                        ? intl.formatMessage({ id: "sando.rich.abtest.same" })
                        : c.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ))}
          {test.comment ? (
            <fieldset className="m-0 min-w-0 border-0 p-0" disabled={locked}>
              <legend className="mb-1.5 p-0 text-ui-sm font-medium text-foreground">
                {intl.formatMessage({ id: "sando.rich.abtest.comment" })}
              </legend>
              <textarea
                className={cn(textInputClassName, "resize-y")}
                rows={2}
                placeholder={intl.formatMessage({ id: "sando.rich.abtest.optional" })}
                value={answers.comment ?? ""}
                disabled={locked}
                onKeyDown={(e) => e.stopPropagation()}
                onChange={(e) => setAnswers((prev) => ({ ...prev, comment: e.target.value }))}
              />
            </fieldset>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span
              className={cn(
                "mr-auto text-ui-xs",
                warning ? "text-warning" : "text-muted-foreground",
              )}
              role={warning ? "alert" : undefined}
            >
              {warning ||
                (answered
                  ? intl.formatMessage({ id: "sando.form.answeredAt" }, { when: answeredAt })
                  : "")}
            </span>
            {answered ? (
              <button
                type="button"
                className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-ui-sm text-muted-foreground hover:bg-hover hover:text-foreground max-md:min-h-11"
                onClick={() => {
                  setWarning("");
                  setEditing(true);
                }}
              >
                {intl.formatMessage({ id: "sando.form.change" })}
              </button>
            ) : null}
            <button
              type="submit"
              disabled={locked}
              className="inline-flex min-h-8 items-center gap-1 rounded-md bg-primary px-3 text-ui-sm text-primary-foreground hover:bg-primary/80 disabled:opacity-60 max-md:min-h-11 max-md:px-4"
            >
              {answered
                ? intl.formatMessage({ id: "sando.form.sent" })
                : sending
                  ? intl.formatMessage({ id: "sando.form.sending" })
                  : test.submit}
            </button>
          </div>
        </form>
      </div>
    </BlockShell>
  );
}

// ── ```model3d ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const MAX_LIVE_3D = 3;
interface Live3d {
  el: HTMLElement;
  stop: () => void;
}
const live3d: Live3d[] = []; // oldest first
const dropLive = (el: HTMLElement) => {
  const i = live3d.findIndex((v) => v.el === el);
  if (i >= 0) live3d.splice(i, 1);
};
/** Number of 3D viewers holding a WebGL context right now (tests, debugging). */
export const liveModel3dCount = (): number => live3d.length;

type M3dPhase = "poster" | "loading" | "live" | "failed";

/** The viewer's error text → what Sando can say about it. */
function model3dErrorId(msg: string): { id: string; error?: string } {
  if (/failed to fetch|networkerror|load failed|cors/i.test(msg))
    return { id: "sando.rich.model3d.unreachable" };
  if (/HTTP 401/.test(msg)) return { id: "sando.rich.model3d.loggedOut" };
  return { id: "sando.rich.model3d.error", error: msg };
}

export function Model3dBlock({ code, fallback }: { code: string; fallback: ReactNode }) {
  const { intl } = useZCodeIntl();
  const t = (id: string, values?: Record<string, string | number>) =>
    intl.formatMessage({ id }, values);
  // Chat blocks never open a printer toolpath (that is the Planner's /printer page only), so no { toolpath: true }.
  const parsed = useMemo(() => parseModel3dSpec(code), [code]);
  const model: Model3d | null = parsed.ok ? parsed.model : null;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasHost = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<Model3dViewer | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [phase, setPhase] = useState<M3dPhase>("poster");
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);
  const [info, setInfo] = useState<Model3dInfo | null>(null);
  const [active, setActive] = useState(false);
  const [wire, setWire] = useState(false);
  const [bg, setBg] = useState<"dark" | "light">("dark");
  const [full, setFull] = useState(false);
  const [colourMode, setColourMode] = useState<ColourMode>("file");
  const [legend, setLegend] = useState<ColourLegendItem[]>([]);
  const settings = useRef({ wire, bg, interactive: active || full });
  settings.current = { wire, bg, interactive: active || full };

  const stop = useRef<() => void>(() => {});
  const start = useRef<() => void>(() => {});
  const unwatch = useRef<() => void>(() => {});

  stop.current = () => {
    const el = rootRef.current;
    if (el) dropLive(el);
    viewerRef.current?.dispose();
    viewerRef.current = null;
    canvasHost.current?.replaceChildren();
    setActive(false);
    setPhase("poster");
    // Evicted while off-screen: start again by itself when it scrolls back into view.
    if (el?.isConnected && offscreen(el)) {
      unwatch.current();
      unwatch.current = whenVisible(el, () => start.current());
    }
  };
  start.current = () => {
    const el = rootRef.current;
    if (!model || viewerRef.current || !el?.isConnected) return;
    setPhase("loading");
    setStatus(null);
    loadViewer()
      .then((m) => {
        const host = canvasHost.current;
        if (viewerRef.current || !el.isConnected || !host) return;
        // Drop viewers whose card already left the DOM, then evict off-screen ones first, else the oldest.
        for (let i = live3d.length - 1; i >= 0; i--)
          if (!live3d[i]!.el.isConnected) live3d[i]!.stop();
        while (live3d.length >= MAX_LIVE_3D)
          (live3d.find((v) => offscreen(v.el)) ?? live3d[0]!).stop();
        setStatus({ text: t("sando.rich.model3d.loading", { file: model.file }), error: false });
        const s = settings.current;
        const viewer = m.mountViewer(host, model, {
          background: s.bg,
          interactive: s.interactive,
          onInfo: (next) => {
            setStatus(null);
            setInfo(next);
          },
          onError: (msg) => {
            const e = model3dErrorId(msg);
            setStatus({ text: t(e.id, e.error ? { error: e.error } : undefined), error: true });
          },
        });
        viewerRef.current = viewer;
        viewer.setWireframe(s.wire);
        live3d.push({ el, stop: () => stop.current() });
        setPhase("live");
      })
      .catch(() => setPhase("failed"));
  };

  // Start when the card scrolls into view; dispose on unmount (a re-render, the reply leaving the page).
  useEffect(() => {
    const el = rootRef.current;
    if (!el || !model) return undefined;
    unwatch.current = whenVisible(el, () => start.current());
    return () => {
      unwatch.current();
      dropLive(el);
      viewerRef.current?.dispose();
      viewerRef.current = null;
    };
  }, [model]);

  // Colours: a slicer 3MF's own filament colours, or Plain. (A one-colour mesh's filament comes from the Planner's printer
  // page, and "Loaded spools" reads the printer: neither is reachable from Sando, so neither is offered.)
  const colours: ColourInfo | null =
    info?.colours && info.colours.kind === "paint" ? info.colours : null;
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !colours) {
      setLegend([]);
      return;
    }
    const r = paletteForMode(colourMode, colours, { fileHex: [] });
    viewer.setPalette(r.palette);
    setLegend(r.legend);
  }, [colours, colourMode]);

  useEffect(() => {
    viewerRef.current?.setInteractive(active || full);
  }, [active, full, phase]);
  useEffect(() => {
    viewerRef.current?.setWireframe(wire);
  }, [wire]);
  useEffect(() => {
    viewerRef.current?.setBackground(bg);
  }, [bg]);

  // Passive until tapped (the chat scrolls through the card); a tap outside the card releases it.
  useEffect(() => {
    if (!active) return undefined;
    const onOutside = (e: PointerEvent) => {
      if (!stageRef.current?.contains(e.target as Node)) setActive(false);
    };
    document.addEventListener("pointerdown", onOutside, true);
    return () => document.removeEventListener("pointerdown", onOutside, true);
  }, [active]);

  // Full screen: the Fullscreen API where there is one, else a fixed overlay. Esc / ✕ leave.
  useEffect(() => {
    const el = rootRef.current;
    if (!full || !el) return undefined;
    document.documentElement.classList.add("sando-m3d-locked");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFull(false);
    };
    const onFs = () => {
      if (!document.fullscreenElement) setFull(false);
    };
    document.addEventListener("keydown", onKey);
    if (typeof el.requestFullscreen === "function") {
      el.requestFullscreen()
        .then(() => document.addEventListener("fullscreenchange", onFs))
        .catch(() => {});
    }
    if (!viewerRef.current) start.current();
    requestAnimationFrame(() => viewerRef.current?.resize());
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFs);
      if (document.fullscreenElement === el) document.exitFullscreen().catch(() => {});
      document.documentElement.classList.remove("sando-m3d-locked");
      requestAnimationFrame(() => viewerRef.current?.resize());
    };
  }, [full]);

  if (!parsed.ok || !model)
    return (
      <Invalid
        message={t("sando.rich.model3dInvalid", { error: parsed.ok ? "" : parsed.error })}
        fallback={fallback}
      />
    );
  const url = plannerOrigin() + model.url;
  const download = `${url}${url.includes("?") ? "&" : "?"}dl=1`;
  const readout = info
    ? `${formatSizeMm(info.sizeMm)} · ${formatTriangles(info.triangles)} · ${model.file}`
    : model.file;
  const modes = colours ? modesFor(colours, { canSpools: false }) : [];
  return (
    <div ref={rootRef} className={cn(full && "sando-m3d-full")}>
      <BlockShell
        kind="model3d"
        label={`3D · ${model.label}`}
        source={code}
        showSource={showSource}
        keepMounted
        className={cn(full && "my-0 flex h-full flex-col rounded-none border-0")}
        bodyClassName={cn(full && "flex min-h-0 flex-1 flex-col")}
        onToggleSource={() => setShowSource((v) => !v)}
      >
        <div className={cn("flex flex-col", full && "min-h-0 flex-1")}>
          <div
            ref={stageRef}
            className={cn(
              "sando-m3d__stage relative w-full overflow-hidden",
              full && "min-h-0 flex-1",
            )}
            onPointerDown={() => {
              if (phase === "live" && !active) setActive(true);
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div ref={canvasHost} className="absolute inset-0" />
            {phase !== "live" ? (
              <button
                type="button"
                className="absolute inset-0 w-full border-0 bg-transparent text-ui-sm text-[#a9b1d6] hover:bg-white/5 hover:text-white"
                onClick={() => start.current()}
              >
                {phase === "loading"
                  ? t("sando.rich.model3d.loadingViewer")
                  : phase === "failed"
                    ? t("sando.rich.model3d.viewerFailed")
                    : t("sando.rich.model3d.tapToView")}
              </button>
            ) : (
              <div
                className={cn(
                  "pointer-events-none absolute bottom-2 left-2 rounded-full bg-[#1a1b26]/75 px-2 py-0.5 text-[11px]",
                  active || full ? "text-[#7aa2f7]" : "text-[#a9b1d6]",
                )}
              >
                {active || full
                  ? t("sando.rich.model3d.hintActive")
                  : t("sando.rich.model3d.hintPassive")}
              </div>
            )}
          </div>
          {status ? (
            <div
              className={cn(
                "px-2.5 py-1.5 text-ui-sm",
                status.error ? "text-amber-500" : "text-muted-foreground",
              )}
              role={status.error ? "alert" : undefined}
            >
              {status.text}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-1.5 border-t border-border px-2 py-1.5">
            <button
              type="button"
              className={barButton}
              title={t("sando.rich.model3d.resetTitle")}
              onClick={() => viewerRef.current?.reset()}
            >
              {t("sando.rich.model3d.reset")}
            </button>
            <button
              type="button"
              className={cn(barButton, wire && "border-primary text-foreground")}
              aria-pressed={wire}
              title={t("sando.rich.model3d.wireTitle")}
              onClick={() => setWire((v) => !v)}
            >
              {t("sando.rich.model3d.wire")}
            </button>
            <button
              type="button"
              className={barButton}
              title={t("sando.rich.model3d.bgTitle")}
              onClick={() => setBg((v) => (v === "dark" ? "light" : "dark"))}
            >
              {bg === "dark" ? t("sando.rich.model3d.light") : t("sando.rich.model3d.dark")}
            </button>
            <button
              type="button"
              className={barButton}
              title={t("sando.rich.model3d.fullTitle")}
              onClick={() => setFull((v) => !v)}
            >
              {full ? t("sando.rich.model3d.close") : t("sando.rich.model3d.full")}
            </button>
            <a
              className={cn(barButton, "no-underline")}
              href={download}
              download
              title={t("sando.rich.model3d.download", { file: model.file })}
            >
              ⬇
            </a>
          </div>
          {modes.length ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 pb-1.5 text-ui-xs text-muted-foreground">
              <select
                className="min-h-7 rounded-md border border-border bg-background px-1.5 text-ui-xs text-foreground"
                aria-label={t("sando.rich.model3d.colours")}
                value={colourMode}
                onChange={(e) => setColourMode(e.target.value as ColourMode)}
              >
                {modes.map((m) => (
                  <option key={m.id} value={m.id}>
                    {t(`sando.rich.model3d.colour.${m.id}`)}
                  </option>
                ))}
              </select>
              <span className="flex flex-wrap gap-x-2 gap-y-1">
                {legend.map((c) => (
                  <span
                    key={c.t}
                    className="inline-flex items-center gap-1 whitespace-nowrap"
                    title={`${c.text} ${c.hex}`}
                  >
                    <i
                      className="inline-block size-[11px] rounded-full border border-white/35"
                      style={{ background: c.hex }}
                    />
                    {c.text}
                  </span>
                ))}
              </span>
            </div>
          ) : null}
          <div className="px-2.5 pb-2 text-ui-xs tabular-nums text-muted-foreground break-all">
            {readout}
          </div>
        </div>
      </BlockShell>
    </div>
  );
}

// ── ```usage3d ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// The Planner's 📊 AI usage board widget (glowing 3D bars per series and day). three.js loads when the block scrolls into
// view; no WebGL → the plain-text line (always there for screen readers) is what shows.
export function Usage3dBlock({ code, fallback }: { code: string; fallback: ReactNode }) {
  const { intl } = useZCodeIntl();
  const parsed = useMemo(() => parseUsage3dSpec(code), [code]);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [state, setState] = useState<"waiting" | "live" | "failed">("waiting");

  useEffect(() => {
    const stage = stageRef.current;
    if (!parsed.ok || !stage) return undefined;
    let handle: { dispose(): void } | null = null;
    let live = true;
    const unwatch = whenVisible(stage, () => {
      loadUsage3d()
        .then((m) => {
          if (!live || !stage.isConnected) return;
          try {
            handle = m.mountUsage3d(stage, parsed.spec);
            setState("live");
          } catch {
            setState("failed");
          }
        })
        .catch(() => {
          if (live) setState("failed");
        });
    });
    return () => {
      live = false;
      unwatch();
      handle?.dispose();
      stage.replaceChildren();
    };
  }, [parsed]);

  if (!parsed.ok)
    return (
      <Invalid
        message={intl.formatMessage({ id: "sando.rich.usage3dInvalid" }, { error: parsed.error })}
        fallback={fallback}
      />
    );
  const line = usageText(parsed.spec);
  return (
    <BlockShell
      kind="usage3d"
      label={intl.formatMessage({ id: "sando.rich.usage3d.label" })}
      source={code}
      showSource={showSource}
      keepMounted
      onToggleSource={() => setShowSource((v) => !v)}
    >
      <div className="sando-usage3d p-2">
        <div ref={stageRef} className="u3d" />
        <div
          className={cn(
            "px-2 pt-1.5 text-ui-xs text-muted-foreground",
            state === "live" && "sr-only",
          )}
        >
          {state === "failed"
            ? `${intl.formatMessage({ id: "sando.rich.usage3d.noWebgl" })} `
            : null}
          {line}
        </div>
        {parsed.spec.note ? (
          <div className="px-2 pt-1 text-ui-xs text-muted-foreground">{parsed.spec.note}</div>
        ) : null}
      </div>
    </BlockShell>
  );
}

// ── dispatch (message.tsx) ───────────────────────────────────────────────────────────────────────────────────────────────
/** The rich block for a finished fence of `language`, or null when the language is not a rich one (```form is FormBlock). */
export function richFenceBlock(
  language: string,
  code: string,
  fallback: ReactNode,
  scope?: string,
): ReactNode | null {
  if (isChartLanguage(language)) return <ChartBlock code={code} fallback={fallback} />;
  if (isFlowLanguage(language)) return <FlowBlock code={code} fallback={fallback} />;
  if (isAudioLanguage(language)) return <AudioBlock code={code} fallback={fallback} />;
  if (isAbtestLanguage(language))
    return <AbtestBlock code={code} scope={scope} fallback={fallback} />;
  if (isModel3dLanguage(language)) return <Model3dBlock code={code} fallback={fallback} />;
  if (isUsage3dLanguage(language)) return <Usage3dBlock code={code} fallback={fallback} />;
  return null;
}
