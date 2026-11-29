// Types for model3dSpec.js (verbatim copy of the Planner's file; see its header).
export type ModelFormat = "glb" | "gltf" | "stl" | "3mf" | "obj" | "gcode";
export interface Model3d {
  src: string;
  url: string;
  format: ModelFormat;
  file: string;
  label: string;
  toolpath?: boolean;
}
export type Model3dParse = { ok: true; model: Model3d } | { ok: false; error: string };
export declare const MODEL_EXT: RegExp;
export declare function modelPathOf(srcOrUrl: unknown): string;
export declare function modelFormatOf(srcOrUrl: unknown): ModelFormat | null;
export declare const formatInfo: (
  fmt: string,
) => { loader: string; mmPerUnit: number; zUp: boolean } | null;
export declare const isModelPath: (srcOrUrl: unknown) => boolean;
export declare function model3dUrl(
  src: unknown,
): { ok: true; url: string; format: ModelFormat } | { ok: false; error: string };
export declare function parseModel3dSpec(
  body: unknown,
  opts?: { toolpath?: boolean },
): Model3dParse;
export declare function toolpathSpec(opts?: {
  rel?: string | null;
  stored?: string | null;
  bytes?: number | null;
  label?: string;
  file?: string;
}): string | null;
export declare function model3dSourceFor(url: string, label?: string): string;
export declare function siblingUrl(modelUrl: unknown, ref: unknown): string | null;
export declare function formatSizeMm(
  sizeMm: { x: number; y: number; z: number } | null | undefined,
): string;
export declare const formatTriangles: (n: unknown) => string;
export declare const formatBytes: (n: number) => string;
