// Sando (ShrineTech): VERBATIM copy of the Planner's client/src/lib/usage3dRender.js (Planner c5844c12f, 2026-11-25) — keep the two identical;
// change it there first, then copy. Types: usage3dRender.d.ts.
// The 3D bars behind ```usage3d board blocks (📊 AI usage (7 d), 2026-11-25). Only reached through a dynamic import() from
// lib/richBlocks.js, so three.js lands in its own chunk (shared with the model3d viewer) and loads when the block scrolls into view.
//
// mountUsage3d(stage, spec) → { dispose() }. One row of glowing bars per series (Opus / Fable / Claude / local / RunPod $ / kWh),
// one column per day, heights scaled per row. Idle motion = a slow camera sway, a breathing pulse, drifting motes. Hover / tap a
// bar (or a legend chip) for the exact number. Phone-safe: ≤ 30 fps, DPR ≤ 1.5, the loop stops when the card is off-screen or the
// tab is hidden, and prefers-reduced-motion draws still frames only (redrawn on hover). No WebGL → throws; the caller keeps
// the plain-text line.
import * as THREE from 'three';
import { barHeights, barLabel, formatValue, seriesTotal } from './usage3dSpec.js';

const BG = 0x1a1b26;
const FRAME_MS = 1000 / 30;
const MAX_H = 2.4;
const GAP_X = 1.0;
const GAP_Z = 1.15;

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)'); grad.addColorStop(0.35, 'rgba(255,255,255,0.25)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; };

export function mountUsage3d(stage, spec) {
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setClearColor(BG, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.className = 'u3d-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const wrap = el('div', 'u3d-stage');
  const tip = el('div', 'u3d-tip'); tip.hidden = true;
  wrap.append(canvas, tip);
  stage.append(wrap);

  const nDays = spec.days.length; const nS = spec.series.length;
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(BG, 9, 22);
  const camera = new THREE.PerspectiveCamera(38, 2, 0.1, 60);
  const centre = new THREE.Vector3(0, 0.7, 0);
  scene.add(new THREE.AmbientLight(0x8890c0, 0.55));
  const key = new THREE.DirectionalLight(0xc0caf5, 1.1); key.position.set(4, 8, 6); scene.add(key);
  const rim = new THREE.PointLight(0xbb9af7, 18, 18, 1.6); rim.position.set(-4, 3, -3); scene.add(rim);

  const disposables = [];
  const track = (x) => { disposables.push(x); return x; };
  const x0 = -((nDays - 1) * GAP_X) / 2; const z0 = -((nS - 1) * GAP_Z) / 2;

  // Floor: a faint grid on a dark plate.
  const grid = new THREE.GridHelper(Math.max(nDays, nS) * 1.6 + 2, Math.max(nDays, nS) * 2 + 2, 0x3b4261, 0x24283b);
  grid.position.y = 0; track(grid.geometry); track(grid.material); scene.add(grid);

  const glow = track(glowTexture());
  const boxGeo = track(new THREE.BoxGeometry(0.56, 1, 0.56));
  boxGeo.translate(0, 0.5, 0);   // grow from the floor
  const stubGeo = track(new THREE.BoxGeometry(0.56, 0.04, 0.56));
  const bars = [];   // { mesh, halo, si, di, h, phase }
  spec.series.forEach((s, si) => {
    const colour = new THREE.Color(s.colour);
    const hs = barHeights(s);
    const mat = track(new THREE.MeshStandardMaterial({ color: colour, emissive: colour, emissiveIntensity: 0.35, roughness: 0.35, metalness: 0.15, transparent: true, opacity: 0.92 }));
    const stubMat = track(new THREE.MeshBasicMaterial({ color: colour, wireframe: true, transparent: true, opacity: 0.35 }));
    const haloMat = track(new THREE.SpriteMaterial({ map: glow, color: colour, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55 }));
    hs.forEach((h, di) => {
      const x = x0 + di * GAP_X; const z = z0 + si * GAP_Z;
      if (h == null) {
        const stub = new THREE.Mesh(stubGeo, stubMat); stub.position.set(x, 0.02, z); scene.add(stub);
        bars.push({ mesh: stub, halo: null, si, di, h: null, phase: 0, mat: null });
        return;
      }
      const m = new THREE.Mesh(boxGeo, mat.clone()); track(m.material);
      m.position.set(x, 0, z); m.scale.y = 0.001; scene.add(m);
      const halo = new THREE.Sprite(haloMat); halo.scale.set(1.1, 1.1, 1); halo.position.set(x, 0, z); scene.add(halo);
      bars.push({ mesh: m, halo, si, di, h: 0.06 + h * MAX_H, phase: si * 0.9 + di * 0.45, mat: m.material });
    });
  });

  // Drifting motes for a little life (static under reduced motion).
  const N_MOTES = 120;
  const motePos = new Float32Array(N_MOTES * 3);
  for (let i = 0; i < N_MOTES; i += 1) {
    motePos[i * 3] = (Math.random() - 0.5) * (nDays * GAP_X + 3);
    motePos[i * 3 + 1] = Math.random() * 3.2;
    motePos[i * 3 + 2] = (Math.random() - 0.5) * (nS * GAP_Z + 3);
  }
  const moteGeo = track(new THREE.BufferGeometry());
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const motes = new THREE.Points(moteGeo, track(new THREE.PointsMaterial({ color: 0x7dcfff, size: 0.05, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending })));
  scene.add(motes);

  // An orbiting ring around the skyline.
  const ringR = Math.max(nDays * GAP_X, nS * GAP_Z) * 0.62 + 0.6;
  const ring = new THREE.Mesh(track(new THREE.TorusGeometry(ringR, 0.012, 6, 160)),
    track(new THREE.MeshBasicMaterial({ color: 0x7aa2f7, transparent: true, opacity: 0.35 })));
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.02; scene.add(ring);

  // Legend chips under the canvas: colour, label, 7-day total; tap = highlight that row.
  const legend = el('div', 'u3d-legend');
  let pinnedRow = null;
  spec.series.forEach((s, si) => {
    const b = el('button', 'u3d-chip'); b.type = 'button';
    const dot = el('span', 'u3d-dot'); dot.style.background = s.colour;
    b.append(dot, el('span', 'u3d-chip__label', s.label), el('span', 'u3d-chip__val', formatValue(seriesTotal(s), s.unit)));
    if (s.note) b.title = s.note;
    b.addEventListener('click', () => { pinnedRow = pinnedRow === si ? null : si; legend.querySelectorAll('.u3d-chip').forEach((c, k) => c.classList.toggle('is-on', k === pinnedRow)); kick(); });
    legend.append(b);
  });
  const days = el('div', 'u3d-days', `${spec.days[0]} → ${spec.days[nDays - 1]}`);
  stage.append(legend, days);

  // Hover / tap.
  const ray = new THREE.Raycaster(); const ptr = new THREE.Vector2(); let hover = null;
  const pickables = bars.filter((b) => b.mat).map((b) => b.mesh);
  function pick(ev) {
    const r = canvas.getBoundingClientRect();
    ptr.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects(pickables, false)[0];
    const b = hit ? bars.find((x) => x.mesh === hit.object) : null;
    hover = b;
    if (b) {
      tip.textContent = barLabel(spec, b.si, b.di);
      tip.hidden = false;
      tip.style.left = `${Math.min(Math.max(ev.clientX - r.left, 60), r.width - 60)}px`;
      tip.style.top = `${Math.max(ev.clientY - r.top - 34, 4)}px`;
    } else tip.hidden = true;
    kick();
  }
  const onLeave = () => { hover = null; tip.hidden = true; kick(); };
  canvas.addEventListener('pointermove', pick);
  canvas.addEventListener('pointerdown', pick);
  canvas.addEventListener('pointerleave', onLeave);

  const cam = { y: 4, r: 8 };
  // Size: follow the stage width, fixed aspect band.
  function resize() {
    const w = Math.max(200, wrap.clientWidth || 320); const h = Math.round(Math.min(260, Math.max(170, w * 0.42)));
    renderer.setSize(w, h, false); canvas.style.width = '100%'; canvas.style.height = `${h}px`;
    camera.aspect = w / h;
    const span = Math.max(nDays * GAP_X, nS * GAP_Z * 1.4);
    cam.y = 3.4 + span * 0.18; cam.r = 4.2 + (span * 0.74) / Math.min(camera.aspect, 1.6);
    camera.position.set(0, cam.y, cam.r);
    camera.updateProjectionMatrix(); kick();
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  ro?.observe(wrap);

  // Loop: capped, paused off-screen / hidden; reduced motion = one frame per change.
  let visible = true; let raf = 0; let last = 0; let disposed = false;
  const t0 = performance.now();
  function frame(now) {
    raf = 0;
    if (disposed) return;
    if (!stage.isConnected) { dispose(); return; }
    if (!reduced && now - last < FRAME_MS) { raf = requestAnimationFrame(frame); return; }
    last = now;
    const t = (now - t0) / 1000;
    const grow = reduced ? 1 : Math.min(1, t / 1.4);
    const ease = 1 - (1 - grow) ** 3;
    for (const b of bars) {
      if (!b.mat) continue;
      const row = pinnedRow == null || pinnedRow === b.si;
      const breathe = reduced ? 1 : 1 + 0.025 * Math.sin(t * 1.6 + b.phase);
      const h = Math.max(0.001, b.h * ease * breathe);
      b.mesh.scale.y = h;
      b.halo.position.y = h + 0.02;
      const lit = hover === b ? 1.2 : row ? 0.35 + (reduced ? 0 : 0.12 * (0.5 + 0.5 * Math.sin(t * 2.1 + b.phase))) : 0.08;
      b.mat.emissiveIntensity = lit;
      b.mat.opacity = row ? 0.92 : 0.25;
      b.halo.material.opacity = row ? 0.55 : 0.1;
    }
    if (!reduced) {
      const a = Math.sin(t * 0.18) * 0.32;   // ±18°, one sway every ~35 s
      camera.position.set(Math.sin(a) * cam.r, cam.y, Math.cos(a) * cam.r);
      ring.rotation.z = t * 0.12;
      const p = moteGeo.attributes.position;
      for (let i = 0; i < N_MOTES; i += 1) { let y = p.array[i * 3 + 1] + 0.004; if (y > 3.2) y = 0; p.array[i * 3 + 1] = y; }
      p.needsUpdate = true;
    }
    camera.lookAt(centre);
    renderer.render(scene, camera);
    if (!reduced && visible && !document.hidden) raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf && !disposed && visible) raf = requestAnimationFrame(frame); }

  const io = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((es) => { visible = es.some((e) => e.isIntersecting); if (visible) kick(); }, { rootMargin: '80px 0px' })
    : null;
  io?.observe(wrap);
  const onVis = () => { if (!document.hidden) kick(); };
  document.addEventListener('visibilitychange', onVis);
  resize();
  if (reduced) setTimeout(kick, 50);   // fonts/layout settle, then one still frame

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (raf) cancelAnimationFrame(raf);
    ro?.disconnect(); io?.disconnect();
    document.removeEventListener('visibilitychange', onVis);
    canvas.removeEventListener('pointermove', pick); canvas.removeEventListener('pointerdown', pick); canvas.removeEventListener('pointerleave', onLeave);
    for (const d of disposables) d.dispose?.();
    renderer.dispose();
    renderer.forceContextLoss?.();
    wrap.remove(); legend.remove(); days.remove();
  }
  return { dispose };
}
