// Types for model3dColours.js (verbatim copy of the Planner's file; see its header).
import type { Model3d } from "./model3dSpec.js";
export type ColourMode = "file" | "spools" | "plain";
/** What the viewer reports a model can colour (onInfo colours); null = a GLB / coloured STL keeps its own colours. */
export interface ColourInfo {
  kind: "paint" | "tint" | "toolpath";
  file: (string | null)[];
  n: number;
  used: number[];
  [k: string]: unknown;
}
export interface ColourLegendItem {
  t: number;
  hex: string;
  text: string;
}
export declare const COLOUR_MODES: { id: ColourMode; label: string }[];
export declare function colourContext(
  model: Model3d,
  dataset?: Record<string, string | undefined>,
): { rel: string } | { stored: string } | null;
export declare function coloursUrl(
  ctx: { rel?: string; stored?: string } | null,
  opts?: { spools?: boolean },
): string | null;
export declare function fileHexOf(filaments?: unknown[]): (string | null)[];
export declare function spoolsOf(slots?: unknown[]): {
  hex: (string | null)[];
  label: (string | null)[];
};
export declare function modesFor(
  info: ColourInfo | null,
  opts?: { canSpools?: boolean },
): { id: ColourMode; label: string }[];
export declare function defaultMode(opts?: {
  asked?: string;
  hasFile?: boolean;
  canSpools?: boolean;
  printerPage?: boolean;
}): ColourMode;
export declare function paletteForMode(
  mode: ColourMode,
  info: ColourInfo | null,
  opts?: {
    fileHex?: (string | null)[];
    spools?: { hex: (string | null)[]; label: (string | null)[] } | null;
  },
): { palette: string[] | null; legend: ColourLegendItem[]; none?: boolean };
