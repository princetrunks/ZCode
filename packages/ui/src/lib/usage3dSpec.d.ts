// Types for usage3dSpec.js (verbatim copy of the Planner's file; see its header).
export interface Usage3dSeries {
  id: string;
  label: string;
  unit: string;
  values: (number | null)[];
  note: string;
  colour: string;
}
export interface Usage3dSpec {
  days: string[];
  series: Usage3dSeries[];
  note: string;
  updated: string;
}
export type Usage3dParse = { ok: true; spec: Usage3dSpec } | { ok: false; error: string };
export declare const MAX_DAYS: number;
export declare const MAX_SERIES: number;
export declare const SERIES_COLOURS: Record<string, string>;
export declare const colourOf: (id: string) => string;
export declare function parseUsage3dSpec(src: unknown): Usage3dParse;
export declare function seriesTotal(s: Usage3dSeries | null | undefined): number | null;
export declare function formatValue(v: number | null | undefined, unit?: string): string;
export declare function usageText(spec: Usage3dSpec | null | undefined): string;
export declare function barHeights(s: Usage3dSeries | null | undefined): (number | null)[];
export declare function barLabel(
  spec: Usage3dSpec | null | undefined,
  si: number,
  di: number,
): string;
