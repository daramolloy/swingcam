// Three.js range: flat green, yardage flags, a glowing arc for the shot and the earlier shots
// faintly. Renders on demand (shot change, resize, ball animation), never in the camera loop.
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { Flight } from '../core/rk4.ts';
import { YD } from '../core/rk4.ts';

type Props = { flight: Flight | null; previous: Flight[]; units: 'yards' | 'metres' };

// flight coordinates (x downrange, y up, z right) -> three (x right, y up, -z downrange)
const toV3 = (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.z, p.y, -p.x);

function label(text: string) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 34px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 34);
  const tex = new THREE.CanvasTexture(c);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  s.scale.set(8, 4, 1);
  return s;
}

function arc(f: Flight, color: number, radius: number, opacity: number) {
  const pts = f.points.filter((_, i) => i % 3 === 0 || i === f.points.length - 1).map(toV3);
  if (pts.length < 2) return null;
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, Math.min(400, pts.length * 2), radius, 8, false);
  const mat = new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 });
  return new THREE.Mesh(geo, mat);
}

export function Range3D({ flight, previous, units }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; dynamic: THREE.Group; ball: THREE.Mesh } | null>(null);

  // static scene, once
  useEffect(() => {
    const host = hostRef.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    } catch {
      host.textContent = 'WebGL is not available for the 3D range.';
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    host.appendChild(renderer.domElement);
    renderer.domElement.dataset.testid = 'range-canvas';
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x9fd3f5);
    scene.fog = new THREE.Fog(0x9fd3f5, 250, 600);
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.5, 2000);
    camera.position.set(0, 6, 14);
    camera.lookAt(0, 0, -120);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 800), new THREE.MeshBasicMaterial({ color: 0x3f8f3a }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.z = -350;
    scene.add(ground);
    const fairway = new THREE.Mesh(new THREE.PlaneGeometry(40, 800), new THREE.MeshBasicMaterial({ color: 0x57b04d }));
    fairway.rotation.x = -Math.PI / 2;
    fairway.position.set(0, 0.01, -350);
    scene.add(fairway);
    const unit = units === 'yards' ? YD : 1;
    for (let d = 50; d <= 300; d += 50) {
      const z = -d * unit;
      const line = new THREE.Mesh(new THREE.PlaneGeometry(120, 0.4), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 }));
      line.rotation.x = -Math.PI / 2;
      line.position.set(0, 0.02, z);
      scene.add(line);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      pole.position.set(0, 1.5, z);
      scene.add(pole);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.9), new THREE.MeshBasicMaterial({ color: d % 100 ? 0xfacc15 : 0xef4444, side: THREE.DoubleSide }));
      flag.position.set(0.7, 2.5, z);
      scene.add(flag);
      const l = label(`${d}`);
      l.position.set(-6, 3, z);
      scene.add(l);
    }
    const dynamic = new THREE.Group();
    scene.add(dynamic);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    ball.visible = false;
    scene.add(ball);
    stateRef.current = { renderer, scene, camera, dynamic, ball };
    const resize = () => {
      const w = host.clientWidth || 320, h = host.clientHeight || 180;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();
    return () => {
      ro.disconnect();
      renderer.dispose();
      host.removeChild(renderer.domElement);
      stateRef.current = null;
    };
  }, [units]);

  // the shot arcs, then a short ball animation
  useEffect(() => {
    const st = stateRef.current;
    if (!st) return;
    const { dynamic, renderer, scene, camera, ball } = st;
    for (const ch of [...dynamic.children]) {
      dynamic.remove(ch);
      const m = ch as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material)?.dispose();
    }
    for (const f of previous.slice(-10)) {
      const a = arc(f, 0xffffff, 0.15, 0.35);
      if (a) dynamic.add(a);
    }
    if (!flight) {
      renderer.render(scene, camera);
      return;
    }
    const glow = arc(flight, 0xfde047, 0.9, 0.25);
    const core = arc(flight, 0xfff7c2, 0.3, 1);
    if (glow) dynamic.add(glow);
    if (core) dynamic.add(core);
    const land = new THREE.Mesh(new THREE.RingGeometry(1.2, 1.8, 32), new THREE.MeshBasicMaterial({ color: 0xfde047, side: THREE.DoubleSide }));
    land.rotation.x = -Math.PI / 2;
    const end = flight.points[flight.points.length - 1];
    land.position.copy(toV3(end)).setY(0.05);
    dynamic.add(land);
    // frame the shot: camera behind the tee, looking at the landing area
    camera.position.set(0, 4 + flight.apexM * 0.15, 16);
    camera.lookAt(end.z * 0.5, flight.apexM * 0.3, -end.x * 0.6);
    let raf = 0;
    const t0 = performance.now();
    const dur = Math.max(1.2, flight.flightS * 0.4) * 1000;
    ball.visible = true;
    const step = () => {
      const u = Math.min(1, (performance.now() - t0) / dur);
      const idx = Math.min(flight.points.length - 1, Math.floor(u * (flight.points.length - 1)));
      ball.position.copy(toV3(flight.points[idx]));
      renderer.render(scene, camera);
      if (u < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [flight, previous]);

  return <div ref={hostRef} data-testid="range" className="w-full aspect-video rounded-lg overflow-hidden bg-sky-200" />;
}
