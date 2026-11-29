// Sando (ShrineTech): VERBATIM copy of the Planner's client/src/lib/gcodeWorker.js (Planner 483875262, 2026-11-06) — keep the two identical;
// change it there first, then copy. Types: none (a Web Worker started by model3dViewer.js).
// Parses a print file off the main thread for the 3D viewer (lib/model3dViewer.js):
//   G-code → its toolpath (lib/gcodeToolpath.js). In: { id, buffer (ArrayBuffer, transferred), budget }. Out: { id, tp }.
//   Round 6: a 3MF → its coloured mesh (lib/threeMfColour.js). In: { id, kind: '3mf', buffer, budget }. Out: { id, mesh }.
// Typed arrays go back transferred; a failure is { id, error }.
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { parseToolpath } from './gcodeToolpath.js';
import { buildColouredMesh, wantedEntry } from './threeMfColour.js';

function colouredMeshOf(buffer, budget) {
  const z = unzipSync(new Uint8Array(buffer), { filter: (e) => wantedEntry(e.name) });
  const files = {};
  for (const [k, v] of Object.entries(z)) files[k] = strFromU8(v);
  return buildColouredMesh(files, { budget });
}

self.onmessage = async (ev) => {
  const { id, kind, buffer, budget } = ev.data || {};
  try {
    if (kind === '3mf') {
      const mesh = colouredMeshOf(buffer, budget);
      self.postMessage({ id, mesh }, mesh ? [mesh.positions.buffer, mesh.normals.buffer, mesh.tool.buffer] : []);
      return;
    }
    const tp = await parseToolpath(new TextDecoder().decode(buffer), { budget });
    self.postMessage({ id, tp }, [tp.positions.buffer, tp.tool.buffer, tp.feature.buffer, tp.layerEnds.buffer, tp.layerZ.buffer]);
  } catch (e) {
    self.postMessage({ id, error: String(e?.message || e) });
  }
};
