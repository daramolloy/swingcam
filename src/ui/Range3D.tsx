// Three.js range: gradient sky, lit striped fairway, distance arcs with labels and target greens,
// a glowing ball trace with a fading tail, the bounce-and-roll to rest, earlier shots faintly, and
// three views: fly-along (camera chases the ball), tee (behind the golfer) and top-down dispersion.
// Phone budget: no shadow maps (a fake contact shadow), pixel ratio capped, low-poly tubes, one
// shader for every trace, and it only renders while something moves (never in the camera loop).
// All per-frame state lives in refs; React only re-renders when the shot or the view changes.
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { Flight } from '../core/rk4.ts';
import { YD } from '../core/rk4.ts';
import type { RollOut } from '../core/rollout.ts';

export type RangeView = 'fly' | 'tee' | 'top';
type Props = { flight: Flight | null; previous: Flight[]; units: 'yards' | 'metres'; roll?: RollOut | null; initialView?: RangeView };

// flight coordinates (x downrange, y up, z right) -> three (x right, y up, -z downrange)
const toV3 = (p: { x: number; y: number; z: number }, out = new THREE.Vector3()) => out.set(p.z, p.y, -p.x);

const SKY_TOP = new THREE.Color(0x0a1426), SKY_HORIZON = new THREE.Color(0x35597d), FOG = 0x2b4767;
const ACCENT = new THREE.Color(0x7cf2c8), ACCENT_HOT = new THREE.Color(0xfff6c9), PREV = new THREE.Color(0x9bb7d4);

function skyDome() {
  const geo = new THREE.SphereGeometry(1500, 24, 12);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { top: { value: SKY_TOP }, horizon: { value: SKY_HORIZON }, sun: { value: new THREE.Vector3(-0.45, 0.06, -1).normalize() } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 sun; varying vec3 vDir;
      void main(){ float h = clamp(vDir.y, 0.0, 1.0); vec3 c = mix(horizon, top, pow(h, 0.55));
        float s = max(dot(normalize(vDir), sun), 0.0); c += vec3(1.0,0.72,0.45) * (pow(s, 32.0) * 0.18 + pow(s, 1200.0) * 0.8);
        gl_FragColor = vec4(c, 1.0); }`,
  });
  return new THREE.Mesh(geo, mat);
}

function stripesTexture() {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#2f7a3a';
  ctx.fillRect(0, 0, 4, 64);
  ctx.fillStyle = '#3a8c44';
  ctx.fillRect(0, 0, 4, 32);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(200,255,235,0.6)');
  g.addColorStop(1, 'rgba(124,242,200,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function label(text: string, scale = 1) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(8,14,26,0.6)';
  ctx.beginPath();
  ctx.roundRect(4, 8, 120, 48, 12);
  ctx.fill();
  ctx.fillStyle = '#e8fff6';
  ctx.font = '600 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(10 * scale, 5 * scale, 1);
  s.renderOrder = 5;
  return s;
}

// one material for every trace: brightness along the path from the head backwards
//   along <= head: base + (1 - base) * exp(-(head - along) / tail), else hidden
const traceMaterial = (color: THREE.Color, opacity: number, base: number) =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { head: { value: 1 }, tail: { value: 0.12 }, base: { value: base }, color: { value: color }, hot: { value: ACCENT_HOT }, opacity: { value: opacity } },
    vertexShader: 'attribute float along; varying float vA; void main(){ vA = along; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform float head; uniform float tail; uniform float base; uniform vec3 color; uniform vec3 hot; uniform float opacity; varying float vA;
      void main(){ if (vA > head) discard; float k = exp(-(head - vA) / tail); float a = base + (1.0 - base) * k;
        gl_FragColor = vec4(mix(color, hot, k * k) * a * opacity, 1.0); }`,
  });

function traceTube(pts: THREE.Vector3[], radius: number, mat: THREE.ShaderMaterial, radial = 5) {
  const curve = new THREE.CatmullRomCurve3(pts);
  const seg = Math.min(220, Math.max(16, pts.length * 2));
  const geo = new THREE.TubeGeometry(curve, seg, radius, radial, false);
  const along = new Float32Array(geo.attributes.position.count);
  for (let i = 0; i <= seg; i++) for (let j = 0; j <= radial; j++) along[i * (radial + 1) + j] = i / seg;
  geo.setAttribute('along', new THREE.BufferAttribute(along, 1));
  return new THREE.Mesh(geo, mat);
}

function samplePath(f: Flight, every: number) {
  const pts = f.points.filter((_, i) => i % every === 0 || i === f.points.length - 1).map((p) => toV3(p));
  return pts.length >= 2 ? pts : null;
}

type Anim = { flight: Flight; t0: number; flyS: number; rollS: number; done: boolean };
type St = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  dynamic: THREE.Group;
  ball: THREE.Mesh;
  glow: THREE.Sprite;
  shadow: THREE.Mesh;
  traceMats: THREE.ShaderMaterial[];
  anim: Anim | null;
  raf: number;
  view: RangeView;
  camPos: THREE.Vector3;
  camLook: THREE.Vector3;
  render: () => void;
};

function disposeTree(o: THREE.Object3D) {
  o.traverse((ch) => {
    const m = ch as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      (x as THREE.MeshBasicMaterial).map?.dispose();
      x.dispose();
    }
  });
}

const ease = (u: number) => (u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2);

/** Where the camera wants to be for a view (`ballPos` set while the ball is in the air). */
function cameraTarget(view: RangeView, aspect: number, f: Flight | null, prev: Flight[], ballPos: THREE.Vector3 | null, pos: THREE.Vector3, look: THREE.Vector3) {
  const end = f ? toV3(f.points[f.points.length - 1]) : new THREE.Vector3(0, 0, -150);
  if (view === 'top') {
    // dispersion: fit the landing points (this shot and the earlier ones) with some margin;
    // vertical fov 50 deg, so the visible half-height at distance h is about 0.47 h
    const lands = [...prev.slice(-30), ...(f ? [f] : [])].map((x) => toV3(x.points[x.points.length - 1]));
    const box = new THREE.Box3().setFromPoints(lands.length ? lands : [end]);
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const span = Math.max(size.z, size.x / Math.max(0.4, aspect)) + 30;
    const h = Math.max(40, span / 0.93);
    pos.set(c.x, h, c.z + h * 0.05);
    look.set(c.x, 0, c.z);
    return;
  }
  if (view === 'fly' && ballPos) {
    // behind and above the ball, looking a little ahead of it
    pos.set(ballPos.x * 0.85, Math.max(3, ballPos.y * 0.8 + 4), ballPos.z + 24);
    look.set(ballPos.x, ballPos.y * 0.9, ballPos.z - 30);
    return;
  }
  if (view === 'fly' && f) {
    // the ball is down: settle behind and above the landing spot
    pos.set(end.x * 0.9, 9, end.z + 32);
    look.set(end.x, 0, end.z - 6);
    return;
  }
  const apex = f ? f.apexM : 25;
  pos.set(0, 6 + apex * 0.2, 20);
  look.set(end.x * 0.5, apex * 0.35, end.z * 0.55);
}

export function Range3D({ flight, previous, units, roll = null, initialView = 'fly' }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stRef = useRef<St | null>(null);
  const [view, setView] = useState<RangeView>(initialView);

  // static scene, once per unit system
  useEffect(() => {
    const host = hostRef.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      const dpr = window.devicePixelRatio || 1;
      renderer = new THREE.WebGLRenderer({ antialias: dpr < 2, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(1.75, dpr));
    } catch {
      host.textContent = 'WebGL is not available for the 3D range.';
      return;
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    host.prepend(renderer.domElement);
    renderer.domElement.dataset.testid = 'range-canvas';
    renderer.domElement.style.display = 'block';
    const scene = new THREE.Scene();
    scene.background = SKY_HORIZON.clone();
    scene.fog = new THREE.Fog(FOG, 220, 900);
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 4000);
    scene.add(skyDome());
    scene.add(new THREE.HemisphereLight(0xbfd8ff, 0x1d3b22, 1.3));
    const sun = new THREE.DirectionalLight(0xffe2b8, 1.6);
    sun.position.set(-120, 160, 80);
    scene.add(sun);

    const unit = units === 'yards' ? YD : 1;
    const rough = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), new THREE.MeshLambertMaterial({ color: 0x1f5a2a }));
    rough.rotation.x = -Math.PI / 2;
    rough.position.z = -500;
    scene.add(rough);
    const stripes = stripesTexture();
    stripes.repeat.set(1, 380 / 12);
    const fairway = new THREE.Mesh(new THREE.PlaneGeometry(46, 380), new THREE.MeshLambertMaterial({ map: stripes }));
    fairway.rotation.x = -Math.PI / 2;
    fairway.position.set(0, 0.02, -190);
    scene.add(fairway);
    const tee = new THREE.Mesh(new THREE.PlaneGeometry(6, 4), new THREE.MeshLambertMaterial({ color: 0x4caf50 }));
    tee.rotation.x = -Math.PI / 2;
    tee.position.set(0, 0.03, 0);
    scene.add(tee);

    // distance arcs every 50 (yd or m) with labels; target greens with flags at 100/150/200/250
    const markerMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false });
    for (let d = 50; d <= 350; d += 50) {
      const r = d * unit;
      const arcM = new THREE.Mesh(new THREE.RingGeometry(r - 0.25, r + 0.25, 64, 1, Math.PI / 2 - 0.22, 0.44), markerMat);
      arcM.rotation.x = -Math.PI / 2;
      arcM.position.y = 0.05;
      scene.add(arcM);
      const l = label(`${d}`, 0.9 + d / 400);
      l.position.set(-26 - d * 0.04, 3.5, -r);
      scene.add(l);
      if (d >= 100 && d <= 250) {
        const side = ((d / 50) % 2 ? 1 : -1) * 12;
        const green = new THREE.Mesh(new THREE.CircleGeometry(7, 24), new THREE.MeshLambertMaterial({ color: 0x55c46a }));
        green.rotation.x = -Math.PI / 2;
        green.position.set(side, 0.04, -r);
        scene.add(green);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.2, 5), new THREE.MeshBasicMaterial({ color: 0xffffff }));
        pole.position.set(side, 1.6, -r);
        scene.add(pole);
        const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.9), new THREE.MeshBasicMaterial({ color: d % 100 ? 0xfacc15 : 0xef4444, side: THREE.DoubleSide }));
        flag.position.set(side + 0.7, 2.75, -r);
        scene.add(flag);
      }
    }

    const dynamic = new THREE.Group();
    scene.add(dynamic);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    glow.scale.set(4, 4, 1);
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.6, 12), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    ball.visible = glow.visible = shadow.visible = false;
    scene.add(ball, glow, shadow);

    const st: St = {
      renderer, scene, camera, dynamic, ball, glow, shadow, traceMats: [], anim: null, raf: 0, view: initialView,
      camPos: new THREE.Vector3(0, 6, 14), camLook: new THREE.Vector3(0, 0, -120),
      render: () => {
        renderer.render(scene, camera);
        const d = renderer.domElement.dataset, i = renderer.info.render;
        d.calls = String(i.calls);
        d.triangles = String(i.triangles);
        d.frames = String(Number(d.frames ?? 0) + 1);
      },
    };
    camera.position.copy(st.camPos);
    camera.lookAt(st.camLook);
    stRef.current = st;
    const resize = () => {
      const w = host.clientWidth || 320, h = host.clientHeight || 180;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      st.render();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();
    return () => {
      ro.disconnect();
      cancelAnimationFrame(st.raf);
      disposeTree(scene);
      renderer.dispose();
      renderer.domElement.remove();
      stRef.current = null;
    };
  }, [units]); // eslint-disable-line react-hooks/exhaustive-deps

  // the shot: build traces, then animate the ball, the trace head and the camera
  useEffect(() => {
    const st = stRef.current;
    if (!st) return;
    cancelAnimationFrame(st.raf);
    for (const ch of [...st.dynamic.children]) {
      st.dynamic.remove(ch);
      disposeTree(ch);
    }
    st.traceMats = [];
    // earlier shots: one faint static trace each and a landing dot
    const prevMat = traceMaterial(PREV, 0.35, 1);
    const dotGeo = new THREE.CircleGeometry(0.9, 10);
    const dotMat = new THREE.MeshBasicMaterial({ color: PREV, transparent: true, opacity: 0.7, depthWrite: false });
    for (const f of previous.slice(-30)) {
      if (f === flight) continue;
      const pts = samplePath(f, 6);
      if (pts) st.dynamic.add(traceTube(pts, 0.12, prevMat, 3));
      const dot = new THREE.Mesh(dotGeo, dotMat);
      dot.rotation.x = -Math.PI / 2;
      toV3(f.points[f.points.length - 1], dot.position).setY(0.06);
      st.dynamic.add(dot);
    }
    if (!flight) {
      st.anim = null;
      st.ball.visible = st.glow.visible = st.shadow.visible = false;
      cameraTarget(st.view, st.camera.aspect, null, previous, null, st.camPos, st.camLook);
      st.camera.position.copy(st.camPos);
      st.camera.lookAt(st.camLook);
      st.render();
      return;
    }
    const pts = samplePath(flight, 2);
    if (pts) {
      const core = traceMaterial(ACCENT, 1, 0.55), halo = traceMaterial(ACCENT, 0.35, 0.25);
      st.dynamic.add(traceTube(pts, 0.18, core), traceTube(pts, 0.7, halo));
      st.traceMats.push(core, halo);
    }
    const land = toV3(flight.points[flight.points.length - 1]);
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.4, 2.0, 32), new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(land).setY(0.07);
    ring.visible = false;
    st.dynamic.add(ring);
    let rest: THREE.Vector3 | null = null;
    let rollLine: THREE.Line | null = null;
    if (roll && Math.abs(roll.rollM) > 0.3) {
      rest = toV3({ x: roll.restX, y: 0, z: roll.restZ });
      const g = new THREE.BufferGeometry().setFromPoints([land.clone().setY(0.1), rest.clone().setY(0.1)]);
      rollLine = new THREE.Line(g, new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 1.2, gapSize: 0.8, transparent: true, opacity: 0.8 }));
      rollLine.computeLineDistances();
      rollLine.visible = false;
      st.dynamic.add(rollLine);
    }
    const flyS = Math.min(4, Math.max(1.6, flight.flightS * 0.55));
    const anim: Anim = { flight, t0: performance.now(), flyS, rollS: rest ? 0.9 : 0, done: false };
    st.anim = anim;
    st.ball.visible = st.glow.visible = st.shadow.visible = true;
    const ballPos = new THREE.Vector3(), wantPos = new THREE.Vector3(), wantLook = new THREE.Vector3();
    const n = flight.points.length - 1;
    const step = () => {
      const el = (performance.now() - anim.t0) / 1000;
      const u = Math.min(1, el / anim.flyS);
      // ball position: interpolate the flight points at progress u (real time scaled)
      const fi = u * n, i0 = Math.floor(fi), i1 = Math.min(n, i0 + 1);
      const p0 = flight.points[i0], p1 = flight.points[i1], k = fi - i0;
      ballPos.set(p0.z + (p1.z - p0.z) * k, p0.y + (p1.y - p0.y) * k, -(p0.x + (p1.x - p0.x) * k));
      if (u >= 1 && rest && rollLine) {
        const r = Math.min(1, (el - anim.flyS) / anim.rollS);
        ballPos.lerpVectors(land, rest, 1 - (1 - r) ** 2);
        rollLine.visible = true;
      }
      for (const m of st.traceMats) m.uniforms.head.value = u;
      ring.visible = u >= 1;
      st.ball.position.copy(ballPos);
      st.glow.position.copy(ballPos);
      st.shadow.position.set(ballPos.x, 0.06, ballPos.z);
      (st.shadow.material as THREE.MeshBasicMaterial).opacity = 0.35 / (1 + ballPos.y * 0.08);
      cameraTarget(st.view, st.camera.aspect, flight, previous, u < 1 ? ballPos : null, wantPos, wantLook);
      const blend = st.view === 'fly' ? 0.12 : 0.2;
      st.camPos.lerp(wantPos, blend);
      st.camLook.lerp(wantLook, blend);
      st.camera.position.copy(st.camPos);
      st.camera.lookAt(st.camLook);
      st.render();
      anim.done = el >= anim.flyS + anim.rollS && st.camPos.distanceTo(wantPos) < 0.05;
      if (!anim.done) st.raf = requestAnimationFrame(step);
    };
    // every shot starts from the tee view
    cameraTarget('tee', st.camera.aspect, flight, previous, null, st.camPos, st.camLook);
    st.raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(st.raf);
  }, [flight, previous, roll]);

  // switching views: glide the camera, rendering only until it settles
  useEffect(() => {
    const st = stRef.current;
    if (!st || st.view === view) return;
    st.view = view;
    if (st.anim && !st.anim.done) return; // the running animation picks the new view up
    cancelAnimationFrame(st.raf);
    const wantPos = new THREE.Vector3(), wantLook = new THREE.Vector3();
    cameraTarget(view, st.camera.aspect, st.anim?.flight ?? null, previous, null, wantPos, wantLook);
    const t0 = performance.now(), from = st.camPos.clone(), fromLook = st.camLook.clone();
    const glide = () => {
      const u = Math.min(1, (performance.now() - t0) / 700);
      st.camPos.lerpVectors(from, wantPos, ease(u));
      st.camLook.lerpVectors(fromLook, wantLook, ease(u));
      st.camera.position.copy(st.camPos);
      st.camera.lookAt(st.camLook);
      st.render();
      if (u < 1) st.raf = requestAnimationFrame(glide);
    };
    st.raf = requestAnimationFrame(glide);
  }, [view, previous]);

  const btn = (v: RangeView, text: string) => (
    <button
      data-testid={`range-view-${v}`}
      aria-pressed={view === v}
      onClick={() => setView(v)}
      className={`px-2 py-0.5 rounded-full text-[11px] backdrop-blur ${view === v ? 'bg-emerald-300/30 text-emerald-100' : 'bg-black/30 text-white/80'}`}
    >
      {text}
    </button>
  );
  return (
    <div ref={hostRef} data-testid="range" className="relative w-full aspect-video rounded-lg overflow-hidden bg-slate-900">
      <div className="absolute top-1.5 right-1.5 flex gap-1">
        {btn('fly', 'Fly')}
        {btn('tee', 'Tee')}
        {btn('top', 'Top')}
      </div>
    </div>
  );
}
