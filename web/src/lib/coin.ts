// The hero coin. One clock (gsap.ticker). Idle: slow turn + float. spin(): blur of both faces while the
// quantum result is on its way. collapse(0|1): settles on |0⟩ (heads) or |1⟩ (tails) with one overshoot.
import { gsap } from 'gsap';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type Coin = { spin: () => void; collapse: (r: 0 | 1) => Promise<void>; idle: () => void; destroy: () => void };

const TAU = Math.PI * 2;

function faceCanvas(kind: 0 | 1) {
  const s = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  const heads = kind === 0;
  // base
  const grad = g.createRadialGradient(s * 0.38, s * 0.32, s * 0.05, s / 2, s / 2, s * 0.55);
  if (heads) { grad.addColorStop(0, '#ffffff'); grad.addColorStop(0.55, '#dfe8f3'); grad.addColorStop(1, '#a9b8cc'); }
  else { grad.addColorStop(0, '#6f8fff'); grad.addColorStop(0.55, '#2f5bff'); grad.addColorStop(1, '#16308f'); }
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  const ink = heads ? '#0a0f1c' : '#eaf3ff';
  // rings
  g.strokeStyle = ink; g.globalAlpha = 0.9;
  g.lineWidth = 10; g.beginPath(); g.arc(s / 2, s / 2, s * 0.455, 0, TAU); g.stroke();
  g.lineWidth = 3; g.beginPath(); g.arc(s / 2, s / 2, s * 0.335, 0, TAU); g.stroke();
  // ring text
  g.globalAlpha = 0.85;
  g.fillStyle = ink;
  g.font = `600 ${s * 0.05}px "JetBrains Mono", ui-monospace, monospace`;
  const ring = heads ? 'HEADS · QFLIP · MEASURED ON IBM QUANTUM · ' : 'TAILS · QFLIP · MEASURED ON IBM QUANTUM · ';
  const r = s * 0.395;
  const chars = ring.split('');
  chars.forEach((ch, i) => {
    const a = (i / chars.length) * TAU - Math.PI / 2;
    g.save(); g.translate(s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r); g.rotate(a + Math.PI / 2);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, 0, 0); g.restore();
  });
  // ket
  g.globalAlpha = 1;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `900 ${s * 0.34}px "Big Shoulders Display", "Arial Narrow", sans-serif`;
  g.fillText(heads ? '|0⟩' : '|1⟩', s / 2, s / 2 + s * 0.015);
  return c;
}

function toTexture(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
const faceTexture = (kind: 0 | 1) => toTexture(faceCanvas(kind));

// superposition face for card / avatar art: diagonal split, "0" on the |0⟩ half, "1" on the |1⟩ half, big enough for 48 px
function splitTexture() {
  const s = 1024;
  const c = document.createElement('canvas'); c.width = c.height = s;
  const g = c.getContext('2d')!;
  const half = (heads: boolean) => {
    const gr = g.createRadialGradient(s * 0.38, s * 0.32, s * 0.05, s / 2, s / 2, s * 0.6);
    if (heads) { gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.6, '#e2eaf4'); gr.addColorStop(1, '#aebdd1'); }
    else { gr.addColorStop(0, '#7d98ff'); gr.addColorStop(0.55, '#2f5bff'); gr.addColorStop(1, '#1631a0'); }
    return gr;
  };
  g.fillStyle = half(true); g.fillRect(0, 0, s, s);
  g.save(); g.beginPath(); g.moveTo(s, 0); g.lineTo(s, s); g.lineTo(0, s); g.closePath(); g.clip();
  g.fillStyle = half(false); g.fillRect(0, 0, s, s); g.restore();
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `900 ${s * 0.42}px "Big Shoulders Display", "Arial Narrow", sans-serif`;
  g.fillStyle = '#0a0f1c'; g.fillText('0', s * 0.34, s * 0.37);
  g.fillStyle = '#eaf3ff'; g.fillText('1', s * 0.66, s * 0.65);
  g.lineWidth = s * 0.022; g.strokeStyle = '#0a0f1c'; g.globalAlpha = 0.85;
  g.beginPath(); g.arc(s / 2, s / 2, s * 0.465, 0, TAU); g.stroke();
  g.globalAlpha = 1;
  g.strokeStyle = '#bfe9ff'; g.lineWidth = s * 0.014; g.shadowColor = '#bfe9ff'; g.shadowBlur = s * 0.035;
  g.beginPath(); g.moveTo(s * 0.86, s * 0.14); g.lineTo(s * 0.14, s * 0.86); g.stroke();
  return toTexture(c);
}

export function glOk() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

export async function mountCoin(host: HTMLElement, opts: { reduced: boolean; split?: boolean; angle?: number }): Promise<Coin> {
  await Promise.all([
    document.fonts.load('900 100px "Big Shoulders Display"'),
    document.fonts.load('500 40px "JetBrains Mono"'),
  ]).catch(() => {});
  await document.fonts.ready;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'coin-canvas';
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  camera.position.set(0, 0, opts.split ? 4.3 : 5.1);

  const rim = new THREE.MeshStandardMaterial({ color: 0xc9d4e4, metalness: 1, roughness: 0.28 });
  const top = new THREE.MeshStandardMaterial({ map: opts.split ? splitTexture() : faceTexture(0), metalness: 0.55, roughness: 0.32 });
  const bot = new THREE.MeshStandardMaterial({ map: faceTexture(1), metalness: 0.55, roughness: 0.32 });
  const geo = new THREE.CylinderGeometry(1, 1, 0.13, 128, 1);
  const mesh = new THREE.Mesh(geo, [rim, top, bot]);
  // cylinder caps face ±Y; rotate so the "top" cap (|0⟩) faces the camera at angle 0
  const pivot = new THREE.Group();
  mesh.rotation.x = Math.PI / 2;
  // the bottom cap texture is mirrored when viewed from below: flip it back
  top.map!.center.set(0.5, 0.5); top.map!.rotation = Math.PI / 2;
  bot.map!.center.set(0.5, 0.5); bot.map!.rotation = -Math.PI / 2;
  pivot.add(mesh);
  const tilt = new THREE.Group();
  tilt.add(pivot);
  scene.add(tilt);
  scene.add(new THREE.AmbientLight(0xffffff, 0.35));
  const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(2, 3, 4); scene.add(key);
  const blue = new THREE.DirectionalLight(0x7fa8ff, 1.2); blue.position.set(-3, -1, 2); scene.add(blue);

  // state on one clock
  const st = { angle: opts.angle ?? -0.35, vel: opts.reduced ? 0 : 0.9, target: opts.reduced ? 0 : 0.9, mode: 'idle' as 'idle' | 'spin' | 'settle', t: 0, px: 0, py: 0 };
  // the angle turns around X (a real flip). angle ≡ 0 → |0⟩ faces camera, angle ≡ π → |1⟩.
  pivot.rotation.order = 'YXZ';

  let rendered: number | null = null;
  const resize = () => {
    const w = host.clientWidth, h = host.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    rendered = null;
  };
  const ro = new ResizeObserver(resize); ro.observe(host); resize();

  let visible = true;
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); io.observe(host);

  const onMove = (e: PointerEvent) => {
    const r = host.getBoundingClientRect();
    st.px = ((e.clientX - r.left) / r.width - 0.5) * 2;
    st.py = ((e.clientY - r.top) / r.height - 0.5) * 2;
  };
  if (!opts.reduced) addEventListener('pointermove', onMove, { passive: true });

  const tick = (_t: number, dt: number) => {
    if (!visible) return;
    const d = Math.min(dt, 50) / 1000;
    st.t += d;
    if (st.mode !== 'settle') {
      st.vel += (st.target - st.vel) * Math.min(1, d * 3);
      st.angle += st.vel * d;
    }
    pivot.rotation.x = st.angle;
    pivot.position.y = opts.reduced ? 0 : Math.sin(st.t * 1.3) * 0.06;
    if (!opts.reduced) {
      tilt.rotation.y += ((st.px * 0.35) - tilt.rotation.y) * Math.min(1, d * 4);
      tilt.rotation.x += ((st.py * 0.2) - tilt.rotation.x) * Math.min(1, d * 4);
      tilt.rotation.z = Math.sin(st.t * 0.7) * 0.05;
    } else if (rendered === st.angle) return; // reduced motion: a still coin, redrawn only when the face changes
    rendered = st.angle;
    renderer.render(scene, camera);
  };
  gsap.ticker.add(tick);

  return {
    spin() { st.mode = 'spin'; st.target = 28; },
    idle() { st.mode = 'idle'; st.target = opts.reduced ? 0 : 0.9; },
    collapse(r) {
      return new Promise((done) => {
        if (opts.reduced) { st.mode = 'settle'; st.angle = r === 0 ? 0 : Math.PI; st.vel = 0; done(); return; }
        st.mode = 'settle';
        const base = r === 0 ? 0 : Math.PI;
        // next landing angle at least ~1.5 turns ahead so the spin reads as continuous
        const ahead = st.angle + Math.max(3, st.vel * 0.35);
        const landing = Math.ceil((ahead - base) / TAU) * TAU + base;
        gsap.to(st, {
          angle: landing, duration: 1.1, ease: 'back.out(1.25)',
          onComplete: () => { st.vel = 0; st.target = 0; done(); },
        });
      });
    },
    destroy() {
      gsap.ticker.remove(tick);
      removeEventListener('pointermove', onMove);
      ro.disconnect(); io.disconnect();
      geo.dispose(); [rim, top, bot].forEach((m) => { m.map?.dispose(); m.dispose(); });
      pmrem.dispose(); renderer.dispose(); renderer.domElement.remove();
    },
  };
}
