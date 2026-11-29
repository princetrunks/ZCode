// Types for model3dViewer.js (adapted copy of the Planner's file; see its header).
import type { ColourInfo } from "./model3dColours.js";
import type { Model3d } from "./model3dSpec.js";
export interface Model3dInfo {
  sizeMm: { x: number; y: number; z: number };
  triangles: number;
  toolpath?: {
    layers: number;
    segments: number;
    minLen: number;
    truncated: boolean;
    layerZ: number[];
  };
  colours: ColourInfo | null;
}
export interface Model3dViewer {
  reset(): void;
  resize(): void;
  setInteractive(on: boolean): void;
  setLayer(k: number): void;
  setColourBy(by: "filament" | "feature"): void;
  setPalette(hexes: string[] | null): void;
  setWireframe(on: boolean): void;
  setBackground(name: "dark" | "light"): void;
  dispose(): void;
}
export declare function setPlannerOrigin(origin: string): void;
export declare const bearerFor: (url: string) => Record<string, string>;
export declare function mountViewer(
  host: HTMLElement,
  model: Model3d,
  opts?: {
    onInfo?: (info: Model3dInfo) => void;
    onError?: (message: string) => void;
    background?: "dark" | "light";
    interactive?: boolean;
  },
): Model3dViewer;
