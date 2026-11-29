# Sando

**Sando** (参道 — the approach path from the torii to the shrine) is ShrineTech's coding-agent harness: a fork of
[zai-org/ZCode](https://github.com/zai-org/ZCode) (Apache-2.0) kept rebaseable on upstream. The internal workspace packages keep
their `@zcode/*` names on purpose; only the product surface is renamed.

## What is different from upstream

- Command name `sando` (the `zcode` bin is kept as an alias); product name Sando in the TUI, desktop and web.
- Community and feedback links point at ShrineTech, not Z.ai.
- Built and run on Phoenix Forge against local models (CRACK 27B and friends) through `openai-chat-completions` providers;
  Z.ai's OAuth login is untouched for anyone who wants their plan.
- Dispatched by the ShrineTech Project Planner's Overseer as the `zcode` engine of `run_agent` (headless `--prompt`).

## Build (forge, not a laptop)

Pinned toolchain from `mise.toml` (Node 24.14.0, pnpm 10.33.2). The workspace compiles native modules (node-pty, ssh2,
cpu-features); build it on a box with RAM to spare.

```bash
mise install
mise exec -- pnpm install --frozen-lockfile
mise exec -- pnpm --filter "@zcode/cli..." build
node apps/zcode-cli/packages/cli/dist/zcode.cjs --help   # or the ~/bin/sando wrapper
```

## No phone-home (`phonehome: none`, 2026-10-29)

The fork builds with one switch, `phonehome` (`packages/shared/src/phonehome.ts`; build side
`scripts/sando-phonehome.mjs`). The default, `none`, removes every vendor call-home path from the CLI, server and web:

- the zcode.z.ai remote Built-in catalogue (`/api/v1/client/configs` + the CDN JSON) and its hourly refresh. The
  local catalogue `config/provider/zcode-builtin.json` is staged without the Z.ai / BigModel account providers and
  templates, and any cached remote catalogue is overwritten by it;
- client-config, client-scenes and help-config fetches (server and browser), the plugin-store auto-refresh from
  cdn-zcode.z.ai and the CDN plugin icons;
- the device ID (`telemetry-state.json`, `X-Device-Mid`, Anthropic `metadata.user_id.device_id`);
- OTEL exporters (the `OTEL_EXPORTER_OTLP_*` vars are ignored), data-warehouse and ARMS telemetry;
- update checks (desktop auto-updater);
- Z.ai / BigModel login (`sando login|logout`, `/login`, the OAuth buttons in every UI) and the hidden reroute of
  api.z.ai / open.bigmodel.cn model calls through the zcode.z.ai gateway. Vendor default origins become
  `http://127.0.0.1:9`.

As a second layer, the CLI and services HTTP clients refuse `*.z.ai` / `*.bigmodel.cn` before any DNS lookup.
Bundlers fold the switch to a constant (`__SANDO_PHONEHOME__` define + `minifySyntax`), so the gated paths are
unreachable. Some dead function bodies stay in the bundle because esbuild does not tree-shake lazily initialised
modules. `SANDO_PHONEHOME=upstream pnpm build:zcode` restores upstream behaviour.
Guard: `apps/zcode-cli/packages/cli/test/sando-phonehome.test.mjs`. It checks loopback-only defaults and the gated
functions, and keeps a reviewed allowlist of hard-coded external URL literals (`sando-phonehome-hosts.json`), so any
new external host in shipped source fails the test.

## MCP tools on demand (`SANDO_MCP_TOOLS`, default since 2026-11-18)

Requests carry no MCP tool schemas up front. One `load_tools` tool lists every MCP tool (name + a summary of at most
160 characters, grouped by server); the model loads what it needs, or calls a listed tool directly, and the schema is
sent from the next request on. On the Planner's 80 tools that is about 18k fewer prompt tokens per request. Every
prompt profile. `SANDO_MCP_TOOLS=all` (or `eager`) is the off switch: every schema in every request, as upstream.
Spec and tests: `SANDO-MCP-ONDEMAND.md`.

## OS sandbox for Bash (`--sandbox`, 2026-11-18, off by default)

`--sandbox workspace-write` (or `read-only`; `SANDO_SANDBOX`) runs every Bash command in the OS sandbox:
- bwrap if it works, else Landlock + seccomp through a small Python 3 launcher (on the forge: Landlock ABI 8, `full`);
- writable: the workspace and a private `$TMPDIR`; readable: system dirs, toolchains and `PATH`;
- invisible: the rest of `$HOME` (`.ssh`, the vault…), `/tmp` and `/run`;
- no sockets of any kind; credentials dropped from the env;
- the file tools get `--confine-to-cwd`, and the `js` tool is off;
- a git guard undoes program-running `.git` config and new hooks that a sandboxed command adds.

No usable sandbox means Sando refuses to start (fail closed) unless `--sandbox-widen unconfined`.
`--sandbox-widen one-call` lets one `dangerouslyDisableSandbox` Bash call per session out. The headless JSON reports
`sandbox: {mode, runner, enforcement}`. Spec, tests and limits: `SANDO-OS-SANDBOX.md`.

## Local model provider

Providers live in `~/.zcode/v2/provider_config.json` (schemaVersion 1): a personal provider rule with
`api: {type: "openai-chat-completions", baseUrl: "http://127.0.0.1:8097/v1"}`, `access: {type: "api-key", apiKey: "forge"}`,
`personalModelIds`, a **manual model rule** carrying every field of the manual schema, and `defaultModelSelection`.
A missing field drops the model silently and every turn fails with "Select a model before continuing" — the cause is in
`~/.zcode/cli/log/*.jsonl` under `error.cause`. Sando's system prompt is ~31k tokens, so the model needs a 128k window
(or `SANDO_PROMPT_PROFILE=lean-local` for the 32k seats).

### The forge seats (2026-11-29): `node scripts/sando-forge-seats.mjs --write`

The picker list is generated from the forge, not typed by hand. The script reads the Planner's `modelRegistry.js` (port, model
id, residency: `retired` seats stay out), `localTiers.js` (the Haiden / Suzu / Okumiya names), `cloudRelayModels.js`
(Qwen4-Max, dropped when its trial expires), the systemd units (unit present, weights file present) and each server's `/props`
(a running seat gets its served window). It backs up and rewrites `provider_config.json` and writes `sando-seats.json`.
Without `--write` it prints the table; `--check` exits 1 when the written file is out of date.

| picker entry | seat | port | window | card | how it comes up |
|---|---|---|---|---|---|
| Haiden · CRACK 27B + Torii-Kagi ×0.7 | `forge-haiden` | 8097 | 128k | 1 | card 1's default; `lora: [{id, scale: 0.7}]` per request, only while the adapter is verified for the running CRACK (else plain CRACK, badge "up (plain)") |
| CRACK 27B (plain) | `forge-crack` (default pick; fleet-sando-run's ref) | 8097 | 128k | 1 | card 1's default |
| Suzu · Bonsai 2 27B | `forge-bonsai2` | 8100 | 64k | 0 | beside voice; parked while a render holds card 0 |
| Lily 9B | `forge-lily` | 8099 | 32k | 0 | always resident |
| Okumiya · Build · Torii Coder 125B (Strata) | `forge-okumiya-build` | 8160 | 32k | 1 | `forge-mode strata` |
| Okumiya · Think · Gemma 4 31B | `forge-okumiya-think` | 8108 | 96k | 1 | `forge-mode deep` |
| Kintsugi 27B · 262k | `forge-kintsugi` | 8110 | 256k | 1 | `forge-mode kintsugi` |
| Inkling 2 Mini (stock) | `forge-inkling2` | 8109 | 336k | 1 | `forge-mode inkling` |
| Inkling uik-ep1 / Inkling ctx r2 (guard on) | `forge-inkling-uik` / `-ctx` | 8111 / 8112 | 336k | 1 | by hand (`uik-seat up [ctx]`) |
| Arete 27B (night / trial) | `forge-arete` | 8106 | 32k | 1 | `forge-mode arete-voice` |
| Torii Big 35B | `forge-torii-big` | 8094 | 256k | 1 | `forge-mode big` |
| ☁ Qwen4-Max (+ fast) | `cloud-qwen4-max[-fast]` | 8143 | 256k | cloud | `nous-relay.service` (holds the key, $9.50 guard) |
| ☁ Gemini 4 Neon | `cloud-gemini-neon` | 8145 | 128k | cloud | by hand: `scripts/sando-gemini-proxy` (fleet metering proxy, monthly + per-run caps) |

The picker badge comes from `GET /api/sando/seats` (`packages/server/src/sandoSeats.ts`): `● up`, `○ start on demand`,
`○ started by hand`, `✕ down` (a resident seat that should answer), `☁ relay off`. Sando never starts or switches a seat
(no forge-mode from Sando). The ☁ seats are optional and metered: never for client code or a local-only chat. Dropped on
purpose: the retired A4 seat, Gemma-4-12B huihui (retired; its old :8100 entry pointed at Bonsai), Qwythos (no unit),
the stock Qwen3.8 / Ornith 9B / Gemma 4 coder / CRACK-voice duplicates. Tests: `scripts/sando-forge-seats.test.mjs`,
`packages/server/test/sando-seats.test.mjs`, `packages/ui/test/sandoSeats.test.ts`.

## Headless

```bash
sando -p "task…" --cwd /path/to/repo --mode yolo --json
```

prints one JSON object; the answer is `response`, request count in `usage.modelRequestCount`.

### `--deny-commands <json file>` (2026-11-15)

A JSON array of opencode-style patterns (or `{ "deny": [...] }`): a Bash call is refused before it runs when any command
in it matches, in every mode, headless included (it never asks; the model gets a "Refused by the deny list" tool error).
Semantics are opencode's: `*` = anything, a trailing ` *` is optional, the whole command must match. Each command of a
chain, pipeline, subshell, `$(…)`, `sh -c '…'` string and wrapper (`env`, `sudo`, `timeout`, `xargs`, `find -exec` …) is
checked on its own, `VAR=…` prefixes included. Fails safe: a run-time program name (`$G push`), an expanded argument to
a listed program (`curl $FLAGS …`), a shell reading from a pipe, unparsable input or a bad file all refuse; the `js`
REPL tool is off for the run. The file is read once at start (`SANDO_DENY_COMMANDS`), so editing it mid-run does
nothing. Shell scripts are read too (`bash f.sh`, `source f`, `./f` with a shell shebang); one that does not exist
yet at check time (written by the same line) refuses. Not a sandbox: `python -c` / `node -e` one-liners, non-shell
scripts and git aliases are not inspected. The Planner passes its local-only list
(LOCAL_ONLY_BASH_DENY). Code: `core/src/tool/handlers/bash-deny-list.ts`; tests: `core/test/bash-deny-list.test.mjs`,
`cli/test/sando-deny-commands.e2e.test.mjs`.

## Planned additions

- A Planner plugin (`.zcode-plugin/plugin.json` with `mcpServers` → the Planner's `/mcp`) so the Overseer tools
  (`render_h3_scene`, `decide`, `train_lora`, engine status, …) are available inside the harness.
- A forge provider preset and the superpowers skills index used by the other local runners.
- A Sando logo (torii + path mark) replacing `public/logo/icons`.
