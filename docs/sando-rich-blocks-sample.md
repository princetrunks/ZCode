# Sando rich blocks: one of each (sample reply for a screenshot)

Paste this as an assistant reply (or ask the agent to echo it verbatim). Shapes come from the Planner's parsers and tests
(Project_Planner client/src/lib/chartSpec.js, audioSpec.js, formSpec.js, model3dSpec.js, usage3dSpec.js). The audio files
and the model are real files on the forge, served by the Planner's owner-only shared route
(`~/Desktop/Mac_Phoenix_Shared/filler_lora_ab/pair_01_A.wav` …, `~/Desktop/Mac_Phoenix_Shared/Fab/torii/torii_70mm.stl`):
they load only in a browser logged in to the Planner, and the model also needs the Planner to allow Sando's origin (CORS).

## Charts

```chart
{"type": "line", "title": "Reply latency", "unit": "ms", "x": ["Mon", "Tue", "Wed", "Thu", "Fri"],
 "series": [{"name": "p50", "data": [120, 98, 101, 95, 90]}, {"name": "p95", "data": [300, 280, 260, 290, 240]}]}
```

```chart
{"type": "bar", "title": "Worker runs", "unit": "runs", "x": ["Mon", "Tue", "Wed"],
 "series": [{"name": "Opus", "data": [3, 5, 2]}, {"name": "Local", "data": [8, 6, 9]}]}
```

```chart
{"type": "area", "title": "Tokens", "unit": "tok", "x": ["W44", "W45", "W46", "W47"],
 "series": [{"name": "Claude", "data": [120000, 98000, 143000, 151000]}]}
```

```chart
{"type": "scatter", "title": "Size vs time", "xLabel": "MB", "yLabel": "seconds",
 "series": [{"name": "STL", "data": [[1.2, 3], [4.5, 7], {"x": 9, "y": 12, "label": "torii"}]}, {"name": "3MF", "data": [[2, 5], [6, 9]]}]}
```

```chart
{"type": "donut", "title": "Where the GPU went", "unit": "h",
 "slices": [{"label": "LLM", "value": 14}, {"label": "ComfyUI", "value": 6}, {"label": "TRELLIS", "value": 2}, {"label": "Idle", "value": 2}]}
```

```chart
{"type": "timeline", "title": "Release", "entries": [
  {"label": "Design", "start": "2026-11-01", "end": "2026-11-05", "status": "done"},
  {"label": "Build", "start": "2026-11-04", "end": "2026-11-20", "status": "active"},
  {"label": "Review", "start": "2026-11-18", "end": "2026-11-24", "status": "blocked"}]}
```

```chart
{"type": "heatmap", "title": "Runs per hour", "unit": "runs", "x": ["00", "04", "08", "12", "16", "20"],
 "series": [{"name": "Opus", "data": [1, 0, 4, 6, 3, 2]}, {"name": "Local", "data": [3, 5, 2, 0, 1, 4]}]}
```

```chart
{"type": "delta", "title": "Before / after the cache", "unit": "ms",
 "changes": [{"label": "p50", "before": 120, "after": 95}, {"label": "p95", "before": 300, "after": 340}]}
```

```chart
{"type": "breakdown", "title": "Turns by engine", "x": ["Mon", "Tue", "Wed"],
 "series": [{"name": "Claude", "data": [3, 4, 6]}, {"name": "Local", "data": [5, 1, 2]}, {"name": "Gemini", "data": [0, 2, 1]}]}
```

## Flow

```flow
{"title": "Ship the rich blocks", "steps": [
  {"label": "Port the specs", "status": "done"},
  {"label": "React wrappers", "status": "done", "note": "abtest, model3d, usage3d"},
  {"label": "Planner CORS for Sando", "status": "blocked", "note": "model files"},
  {"label": "Screenshot", "status": "active"},
  {"label": "Merge", "status": "todo"}]}
```

## Audio and A/B test

```audio
{"title": "Filler LoRA, pair 1", "tracks": [{"src": "filler_lora_ab/pair_01_A.wav", "label": "Take A"}, {"src": "filler_lora_ab/pair_01_B.wav", "label": "Take B"}]}
```

```abtest
{"title": "Filler LoRA b15", "question": "Which sounds more like Lily?",
 "pairs": [{"id": "01", "a": "filler_lora_ab/pair_01_A.wav", "b": "filler_lora_ab/pair_01_B.wav", "prompt": "what time is it"},
           {"id": "02", "a": "filler_lora_ab/pair_02_A.wav", "b": "filler_lora_ab/pair_02_B.wav", "note": "b15 vs base"}]}
```

## Form

```form
{"title": "Before I merge", "intro": "Two quick calls.", "submit": "Send answers",
 "fields": [{"id": "merge", "label": "Merge the rich-blocks branch?", "type": "yesno", "required": true},
            {"id": "when", "label": "Rebuild sando-web when?", "type": "choice", "options": ["Now", "Tonight", "Later"], "other": true, "required": true},
            {"id": "notes", "label": "Anything to change first?", "type": "text", "multiline": true}]}
```

## Mermaid

```mermaid
flowchart LR
  A["assistant reply"] -->|fence closed| B["rich block"]
  B --> C{"kind"}
  C -->|chart / flow| D["SVG / echarts"]
  C -->|model3d / usage3d| E["three.js (lazy)"]
  C -->|form / abtest| F["answer = next message"]
```

## 3D model and usage

```model3d
{"src": "fab/torii/torii_70mm.stl", "label": "Torii 70 mm"}
```

```usage3d
{"days": ["11-23", "11-24", "11-25", "11-26", "11-27", "11-28", "11-29"],
 "series": [{"id": "opus", "label": "Opus workers", "unit": "runs", "values": [3, 1, 4, 2, 5, 3, 6]},
            {"id": "fable", "label": "Fable", "unit": "turns", "values": [null, 5, 12, 8, 3, 0, 9]},
            {"id": "local", "label": "Local", "unit": "turns", "values": [20, 18, 25, 30, 12, 22, 27]},
            {"id": "runpod", "label": "RunPod", "unit": "$", "values": [0, 1.5, 3.25, 0, 0, 2.1, 0.8]}],
 "note": "sample numbers"}
```
