// 3D district map: buildings, road network, the affected building, response
// routes coloured by congestion and animated vehicles. Mouse: left-drag rotates,
// right-drag pans, wheel zooms (map-style controls).
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { City, DispatchUnit, Road } from "../engine/roads";
import { textSprite } from "./Indoor3D";

export type MapView = "tilt" | "top" | "side";
export const UNIT_COLOR: Record<string, string> = { fire: "#f26b3a", hospital: "#5b9dff", police: "#a78bfa" };
export const congColor = (c: number) => (c < 0.35 ? "#3ecf8e" : c < 0.6 ? "#f2b84b" : "#ef5a4c");

interface Props {
  city: City;
  units: DispatchUnit[];
  closed: Set<string>;
  traffic: number;
  trafficLayer: boolean;
  view: MapView;
  follow: string | null; // unit type
  progress: Record<string, number>; // unit type -> 0..1
  onRoadClick: (id: string) => void;
  onHover: (info: { x: number; y: number; text: string } | null) => void;
}

export default function City3D(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<ReturnType<typeof create> | null>(null);
  const pr = useRef(props);
  pr.current = props;
  useEffect(() => { const a = create(host.current!, pr); api.current = a; return () => a.dispose(); }, []);
  useEffect(() => { api.current?.updateRoutes(); }, [props.units, props.closed, props.traffic, props.trafficLayer]);
  useEffect(() => { api.current?.setView(props.view); }, [props.view]);
  return <div ref={host} style={{ position: "absolute", inset: 0 }} />;
}

function create(el: HTMLDivElement, pr: React.MutableRefObject<Props>) {
  const city = pr.current.city;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#0a0d12");
  scene.fog = new THREE.Fog("#0a0d12", 700, 1400);
  const camera = new THREE.PerspectiveCamera(42, 1, 1, 4000);
  camera.position.set(300, 340, 420);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.46;
  controls.minDistance = 60;
  controls.maxDistance = 1200;
  controls.screenSpacePanning = false;

  scene.add(new THREE.HemisphereLight("#9fb3d1", "#151a22", 0.9));
  const dir = new THREE.DirectionalLight("#cfdcff", 0.9);
  dir.position.set(-300, 500, 200);
  scene.add(dir);

  // ground + grid
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: "#0f1319", roughness: 1 }));
  ground.position.y = -0.2;
  scene.add(ground);
  const grid = new THREE.GridHelper(1600, 80, "#151b23", "#131820");
  grid.position.y = -0.1;
  scene.add(grid);

  const pos = new Map(city.nodes.map((n) => [n.id, new THREE.Vector3(n.x, 0, n.z)]));
  // labels keep a constant on-screen size: world height scales with camera distance
  const labels: { s: THREE.Sprite; aspect: number; k: number; parentScale: number }[] = [];
  const REF = 620;
  const label = (s: THREE.Sprite, parentScale = 1) => {
    labels.push({ s, aspect: s.scale.x / s.scale.y, k: s.scale.y / REF, parentScale });
    return s;
  };
  const wp = new THREE.Vector3();

  // roads
  const roadMeshes: THREE.Mesh[] = [];
  const roadMat = new THREE.MeshStandardMaterial({ color: "#1c222c", roughness: 0.9 });
  const roadClosedMat = new THREE.MeshStandardMaterial({ color: "#4a1f1d", roughness: 0.9 });
  city.edges.forEach((e) => {
    const a = pos.get(e.a)!, b = pos.get(e.b)!;
    const len = a.distanceTo(b);
    const w = e.kind === "arterial" ? 14 : 10;
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.4, w), roadMat);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
    m.userData = { road: e };
    scene.add(m);
    roadMeshes.push(m);
    // centre line
    const line = new THREE.Mesh(new THREE.PlaneGeometry(len - 10, e.kind === "arterial" ? 0.8 : 0.5).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#3a4352" }));
    line.position.copy(m.position).setY(0.22);
    line.rotation.y = m.rotation.y;
    scene.add(line);
  });
  city.nodes.forEach((n) => {
    const j = new THREE.Mesh(new THREE.CylinderGeometry(8, 8, 0.42, 20), roadMat);
    j.position.set(n.x, 0, n.z);
    scene.add(j);
  });

  // buildings with window textures
  const winTex = windowTexture();
  const roofMat = new THREE.MeshStandardMaterial({ color: "#283140", roughness: 0.8 });
  const incident = city.buildings.find((b) => b.kind === "incident")!;
  const edgeVerts: number[] = [];
  city.buildings.forEach((b) => {
    if (b.kind === "park") {
      const park = new THREE.Mesh(new THREE.BoxGeometry(b.w, 0.6, b.d), new THREE.MeshStandardMaterial({ color: "#16271f" }));
      park.position.set(b.x, 0.3, b.z);
      scene.add(park);
      for (let k = 0; k < 9; k++) {
        const t = new THREE.Mesh(new THREE.ConeGeometry(3.2, 9, 7), new THREE.MeshStandardMaterial({ color: "#2a5a3e" }));
        t.position.set(b.x + ((k % 3) - 1) * b.w * 0.28, 5, b.z + (Math.floor(k / 3) - 1) * b.d * 0.28);
        scene.add(t);
      }
      return;
    }
    const geo = new THREE.BoxGeometry(b.w, b.h, b.d);
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let face = 0; face < 6; face++) {
      const along = face < 2 ? b.d : b.w;
      for (let v = 0; v < 4; v++) {
        const i = face * 4 + v;
        uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(along / 14)), uv.getY(i) * Math.max(1, Math.round(b.h / 9)));
      }
    }
    const isInc = b.kind === "incident";
    const side = new THREE.MeshStandardMaterial({
      map: winTex, emissiveMap: winTex, emissive: isInc ? "#ff6a4a" : "#ffffff",
      emissiveIntensity: isInc ? 0.5 : 0.55, color: isInc ? "#7a3b36" : "#4a5a74", transparent: true, opacity: isInc ? 0.96 : 0.82, roughness: 0.35, metalness: 0.1,
    });
    const mesh = new THREE.Mesh(geo, [side, side, isInc ? new THREE.MeshStandardMaterial({ color: "#5a2622" }) : roofMat, roofMat, side, side]);
    mesh.position.set(b.x, b.h / 2, b.z);
    scene.add(mesh);
    const hw = b.w / 2, hd = b.d / 2;
    const c = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
    for (let k = 0; k < 4; k++) {
      const [x1, z1] = c[k], [x2, z2] = c[(k + 1) % 4];
      edgeVerts.push(b.x + x1, b.h, b.z + z1, b.x + x2, b.h, b.z + z2);
      edgeVerts.push(b.x + x1, 0, b.z + z1, b.x + x1, b.h, b.z + z1);
    }
  });
  const edgeGeo = new THREE.BufferGeometry();
  edgeGeo.setAttribute("position", new THREE.Float32BufferAttribute(edgeVerts, 3));
  scene.add(new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial({ color: "#8296b4", transparent: true, opacity: 0.35 })));

  // incident: danger ring, fire and smoke plume, label
  const ringMat = new THREE.MeshBasicMaterial({ color: "#ef5a4c", transparent: true, opacity: 0.5, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(new THREE.RingGeometry(38, 41, 64).rotateX(-Math.PI / 2), ringMat);
  ring.position.set(incident.x, 0.5, incident.z);
  scene.add(ring);
  const zone = new THREE.Mesh(new THREE.CircleGeometry(40, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#ef5a4c", transparent: true, opacity: 0.08 }));
  zone.position.set(incident.x, 0.45, incident.z);
  scene.add(zone);
  const plume = plumePoints(incident.x, incident.z, incident.h, incident.w, incident.d);
  scene.add(plume.fire, plume.smoke);
  const incLabel = label(textSprite(`${city.incident.name}  /  ${city.incident.type}`, "#ffffff", "rgba(190,52,40,0.92)", 15));
  incLabel.position.set(incident.x, incident.h + 40, incident.z);
  scene.add(incLabel);
  const fireLight = new THREE.PointLight("#ff6a3a", 4000, 260, 1.8);
  fireLight.position.set(incident.x, incident.h * 0.5, incident.z + incident.d);
  scene.add(fireLight);

  // facilities
  city.facilities.forEach((f) => {
    const p = pos.get(f.node)!;
    const color = UNIT_COLOR[f.type];
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 26, 8), new THREE.MeshBasicMaterial({ color }));
    pole.position.set(p.x, 13, p.z);
    scene.add(pole);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 0.6, 32), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35 }));
    base.position.set(p.x, 0.5, p.z);
    scene.add(base);
    const s = label(textSprite(({ fire: "FIRE STATION", hospital: "HOSPITAL", police: "POLICE" } as const)[f.type], "#0b0f14", color, 13));
    s.position.set(p.x, 36, p.z);
    scene.add(s);
  });

  // dynamic route layers
  const routeGroup = new THREE.Group();
  scene.add(routeGroup);
  const trafficGroup = new THREE.Group();
  scene.add(trafficGroup);
  const closedGroup = new THREE.Group();
  scene.add(closedGroup);
  const vehicles = new Map<string, { obj: THREE.Group; pts: THREE.Vector3[]; len: number; beacon: THREE.Mesh }>();

  function segment(a: THREE.Vector3, b: THREE.Vector3, width: number, y: number, mat: THREE.Material) {
    const len = a.distanceTo(b);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(len + width * 0.5, width).rotateX(-Math.PI / 2), mat);
    m.position.copy(a).add(b).multiplyScalar(0.5).setY(y);
    m.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
    return m;
  }

  function updateRoutes() {
    const p = pr.current;
    roadMeshes.forEach((m) => (m.material = p.closed.has((m.userData.road as Road).id) ? roadClosedMat : roadMat));
    closedGroup.clear();
    p.closed.forEach((id) => {
      const e = city.edges.find((x) => x.id === id)!;
      const mid = pos.get(e.a)!.clone().add(pos.get(e.b)!).multiplyScalar(0.5);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(2, 5, 16), new THREE.MeshStandardMaterial({ color: "#ef5a4c", emissive: "#7a1a12" }));
      bar.position.copy(mid).setY(2.5);
      bar.rotation.y = -Math.atan2(pos.get(e.b)!.z - pos.get(e.a)!.z, pos.get(e.b)!.x - pos.get(e.a)!.x) + Math.PI / 2;
      closedGroup.add(bar);
      const s = textSprite("ROAD CLOSED", "#ffffff", "#b8392d", 9);
      s.userData.closedLabel = true;
      s.position.copy(mid).setY(14);
      closedGroup.add(s);
    });
    trafficGroup.clear();
    if (p.trafficLayer) city.edges.forEach((e) => {
      if (p.closed.has(e.id)) return;
      const c = Math.min(0.95, e.congestion * p.traffic);
      trafficGroup.add(segment(pos.get(e.a)!, pos.get(e.b)!, 3, 0.35, new THREE.MeshBasicMaterial({ color: congColor(c), transparent: true, opacity: 0.35 })));
    });
    routeGroup.clear();
    const seen = new Set<string>();
    p.units.forEach((u) => {
      const color = UNIT_COLOR[u.type];
      u.edges.forEach((eid, k) => {
        const e = city.edges.find((x) => x.id === eid)!;
        const a = pos.get(u.nodes[k])!, b = pos.get(u.nodes[k + 1])!;
        if (!seen.has(eid)) {
          const c = Math.min(0.95, e.congestion * p.traffic);
          routeGroup.add(segment(a, b, 12, 0.5, new THREE.MeshBasicMaterial({ color: congColor(c), transparent: true, opacity: 0.5 })));
          seen.add(eid);
        }
        routeGroup.add(segment(a, b, 3.6, 0.8 + 0.05 * Object.keys(UNIT_COLOR).indexOf(u.type), new THREE.MeshBasicMaterial({ color })));
      });
      // vehicle
      const pts = u.nodes.map((n) => pos.get(n)!.clone());
      let len = 0;
      for (let k = 1; k < pts.length; k++) len += pts[k].distanceTo(pts[k - 1]);
      let v = vehicles.get(u.type);
      if (!v) {
        const obj = vehicle(u.type);
        scene.add(obj);
        const tag = label(textSprite(u.unit, "#0b0f14", color, 11), 2);
        tag.position.y = 13;
        obj.add(tag);
        v = { obj, pts, len, beacon: obj.userData.beacon };
        vehicles.set(u.type, v);
      }
      v.pts = pts; v.len = len;
      // start marker
      const start = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 1, 24), new THREE.MeshBasicMaterial({ color }));
      start.position.copy(pts[0]).setY(0.9);
      routeGroup.add(start);
    });
    for (const [k, v] of vehicles) if (!p.units.some((u) => u.type === k)) { scene.remove(v.obj); vehicles.delete(k); }
  }

  // views
  let goal: { p: THREE.Vector3; t: THREE.Vector3 } | null = null;
  function setView(v: MapView) {
    const T = new THREE.Vector3(incident.x * 0.3, 0, incident.z * 0.3);
    if (v === "tilt") goal = { p: new THREE.Vector3(300, 340, 420), t: T };
    if (v === "top") goal = { p: new THREE.Vector3(T.x, 820, T.z + 1), t: T };
    if (v === "side") goal = { p: new THREE.Vector3(incident.x - 40, 40, incident.z + 300), t: new THREE.Vector3(incident.x, 25, incident.z) };
  }

  // picking
  const ray = new THREE.Raycaster();
  const mouse = new THREE.Vector2();
  const pick = (e: MouseEvent) => {
    const r = renderer.domElement.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(mouse, camera);
    const hit = ray.intersectObjects(roadMeshes)[0];
    return { hit: hit ? (hit.object.userData.road as Road) : null, x: e.clientX - r.left, y: e.clientY - r.top };
  };
  let down = { x: 0, y: 0 };
  const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
  const onUp = (e: PointerEvent) => {
    if (e.button !== 0 || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
    const { hit } = pick(e);
    if (hit) pr.current.onRoadClick(hit.id);
  };
  const onMove = (e: PointerEvent) => {
    const { hit, x, y } = pick(e);
    if (!hit) { pr.current.onHover(null); renderer.domElement.style.cursor = "grab"; return; }
    renderer.domElement.style.cursor = "pointer";
    const c = Math.min(0.95, hit.congestion * pr.current.traffic);
    const closed = pr.current.closed.has(hit.id);
    pr.current.onHover({ x, y, text: `${hit.name}  |  ${Math.round(hit.length * 4)} m  |  traffic ${Math.round(c * 100)}%  |  ${closed ? "closed, click to reopen" : "click to close"}` });
  };
  renderer.domElement.addEventListener("pointerdown", onDown);
  renderer.domElement.addEventListener("pointerup", onUp);
  renderer.domElement.addEventListener("pointermove", onMove);

  const clock = new THREE.Clock();
  let raf = 0;
  const loop = () => {
    raf = requestAnimationFrame(loop);
    const t = clock.getElapsedTime();
    const p = pr.current;
    const s = 1 + ((t * 0.6) % 1) * 0.6;
    ring.scale.set(s, 1, s);
    ringMat.opacity = 0.55 * (1 - ((t * 0.6) % 1));
    fireLight.intensity = 3500 + Math.sin(t * 9) * 500 + Math.random() * 400;
    plume.tick(t, renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360)));
    for (const [type, v] of vehicles) {
      const prog = Math.min(1, p.progress[type] ?? 0);
      const [pt, d] = along(v.pts, prog * v.len);
      v.obj.position.set(pt.x, 0, pt.z);
      v.obj.rotation.y = -Math.atan2(d.z, d.x);
      (v.beacon.material as THREE.MeshBasicMaterial).color.set(Math.floor(t * 6) % 2 ? "#ff3b30" : type === "fire" ? "#ffd166" : "#3b82ff");
    }
    if (p.follow && vehicles.get(p.follow)) {
      const v = vehicles.get(p.follow)!.obj;
      const want = v.position.clone().add(new THREE.Vector3(-90, 110, 140));
      camera.position.lerp(want, 0.05);
      controls.target.lerp(v.position, 0.1);
      goal = null;
    } else if (goal) {
      camera.position.lerp(goal.p, 0.08);
      controls.target.lerp(goal.t, 0.08);
      if (camera.position.distanceTo(goal.p) < 0.5) goal = null;
    }
    controls.update();
    const all = [...labels];
    closedGroup.children.forEach((c) => { if ((c as THREE.Sprite).isSprite) all.push({ s: c as THREE.Sprite, aspect: c.userData.aspect ??= c.scale.x / c.scale.y, k: 9 / REF, parentScale: 1 }); });
    for (const l of all) {
      if (!l.s.parent) continue;
      l.s.getWorldPosition(wp);
      const h = Math.min(40, Math.max(3, camera.position.distanceTo(wp) * l.k)) / l.parentScale;
      l.s.scale.set(h * l.aspect, h, 1);
    }
    renderer.render(scene, camera);
  };
  loop();
  setView("tilt");

  const ro = new ResizeObserver(() => {
    renderer.setSize(el.clientWidth, el.clientHeight);
    camera.aspect = el.clientWidth / Math.max(1, el.clientHeight);
    camera.updateProjectionMatrix();
  });
  ro.observe(el);

  return {
    updateRoutes, setView,
    dispose() { cancelAnimationFrame(raf); ro.disconnect(); controls.dispose(); renderer.dispose(); el.removeChild(renderer.domElement); },
  };
}

function along(pts: THREE.Vector3[], d: number): [THREE.Vector3, THREE.Vector3] {
  for (let k = 1; k < pts.length; k++) {
    const seg = pts[k].distanceTo(pts[k - 1]);
    const dir = pts[k].clone().sub(pts[k - 1]).normalize();
    if (d <= seg) return [pts[k - 1].clone().addScaledVector(dir, d), dir];
    d -= seg;
  }
  const n = pts.length;
  return [pts[n - 1], n > 1 ? pts[n - 1].clone().sub(pts[n - 2]).normalize() : new THREE.Vector3(1, 0, 0)];
}

function vehicle(type: string) {
  const g = new THREE.Group();
  const body = type === "fire" ? "#d8412f" : type === "hospital" ? "#f2f4f7" : "#2f4fa3";
  const stripe = type === "fire" ? "#f5f5f5" : type === "hospital" ? "#d8412f" : "#f5f5f5";
  const m = (c: string) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5 });
  const len = type === "fire" ? 15 : 11;
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(len, 4.5, 5.4), m(body));
  chassis.position.y = 3.2;
  g.add(chassis);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(3.6, 3.6, 5.2), m(body));
  cab.position.set(len / 2 + 1.6, 2.8, 0);
  g.add(cab);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.8, 4.4), new THREE.MeshStandardMaterial({ color: "#1a2433", roughness: 0.2 }));
  glass.position.set(len / 2 + 3.45, 3.4, 0);
  g.add(glass);
  const band = new THREE.Mesh(new THREE.BoxGeometry(len + 0.1, 0.8, 5.5), m(stripe));
  band.position.y = 3.2;
  g.add(band);
  const beacon = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.8, 3.8), new THREE.MeshBasicMaterial({ color: "#ff3b30" }));
  beacon.position.set(len / 2 + 1.4, 5, 0);
  g.add(beacon);
  g.userData.beacon = beacon;
  g.scale.setScalar(2);
  return g;
}

function windowTexture() {
  const cv = document.createElement("canvas");
  cv.width = 64; cv.height = 64;
  const c = cv.getContext("2d")!;
  cv.width = 128; cv.height = 128;
  c.fillStyle = "#0e141d"; c.fillRect(0, 0, 128, 128);
  let s = 3;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  // a 2 x 2 bay of curtain-wall panels; most dark, a few lit
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const lit = rnd() < 0.16;
    c.fillStyle = lit ? (rnd() < 0.6 ? "#e8d6a0" : "#bcd4f5") : rnd() < 0.5 ? "#1a2433" : "#16202d";
    c.fillRect(x * 32 + 3, y * 32 + 5, 26, 22);
  }
  c.fillStyle = "#2b3a50"; // mullions
  for (let k = 0; k <= 4; k++) { c.fillRect(k * 32, 0, 2, 128); c.fillRect(0, k * 32, 128, 2); }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function plumePoints(x: number, z: number, h: number, w: number, d: number) {
  const N = 700, M = 500;
  const mk = (n: number, vs: string, fs: string, blending: THREE.Blending) => {
    const pos = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = x + (Math.random() - 0.5) * w * 0.9;
      pos[i * 3 + 1] = h * (0.25 + Math.random() * 0.2);
      pos[i * 3 + 2] = z + (Math.random() - 0.5) * d * 0.9;
      seed[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, blending,
      uniforms: { uTime: { value: 0 }, uScale: { value: 300 }, uH: { value: h } } });
    const p = new THREE.Points(g, mat);
    p.frustumCulled = false;
    return p;
  };
  const fire = mk(N, `uniform float uTime; uniform float uScale; attribute float aSeed; varying float vL;
    void main(){ float l = fract(uTime*0.7 + aSeed); vec3 p = position; p.y += l*18.0; p.x += sin(aSeed*40.0+uTime*3.0)*1.5;
      vL = l; vec4 mv = modelViewMatrix*vec4(p,1.0); gl_PointSize = uScale*5.0*(1.0-l*0.6)/-mv.z; gl_Position = projectionMatrix*mv; }`,
  `varying float vL; void main(){ float d = length(gl_PointCoord-0.5); if(d>0.5) discard;
      vec3 c = mix(vec3(1.0,0.85,0.45), vec3(0.95,0.25,0.07), vL); gl_FragColor = vec4(c, smoothstep(0.5,0.0,d)*(1.0-vL)); }`, THREE.AdditiveBlending);
  const smoke = mk(M, `uniform float uTime; uniform float uScale; uniform float uH; attribute float aSeed; varying float vL;
    void main(){ float l = fract(uTime*0.08 + aSeed); vec3 p = position; p.y = uH + l*150.0; p.x += l*l*70.0 + sin(aSeed*20.0+uTime*0.5)*6.0*l;
      p.z += cos(aSeed*13.0)*14.0*l; vL = l; vec4 mv = modelViewMatrix*vec4(p,1.0);
      gl_PointSize = uScale*(10.0+l*34.0)/-mv.z; gl_Position = projectionMatrix*mv; }`,
  `varying float vL; void main(){ float d = length(gl_PointCoord-0.5); if(d>0.5) discard;
      gl_FragColor = vec4(vec3(0.32,0.33,0.36), smoothstep(0.5,0.1,d)*0.22*(1.0-vL)); }`, THREE.NormalBlending);
  return {
    fire, smoke,
    tick(t: number, scale: number) {
      for (const p of [fire, smoke]) {
        const u = (p.material as THREE.ShaderMaterial).uniforms;
        u.uTime.value = t; u.uScale.value = scale;
      }
    },
  };
}
