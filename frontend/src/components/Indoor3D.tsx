// 3D interior view: extruded floor plan, particle fire and smoke, the
// evacuation route with moving chevrons, occupants and three camera modes.
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Grid } from "../engine/grid";
import { AgentStatus } from "../engine/sim";

export type CamMode = "orbit" | "top" | "follow";

interface Props {
  grid: Grid;
  fire: Float32Array;
  smoke: Float32Array;
  agents: { pos: number; status: AgentStatus }[];
  route: number[];          // highlighted route (selected occupant)
  allRoutes: number[][];    // faint routes for everyone
  available: Set<string>;
  blocked: Set<number>;
  selected: number | null;
  mode: CamMode;
  labels: boolean;
  tickMs: number;
  onSelect?: (k: number | null) => void;
}

const WALL_H = 1.5;

const FIRE_VS = `
uniform float uTime; uniform float uScale;
attribute float aSeed; attribute float aInt;
varying float vLife; varying float vInt;
void main() {
  float life = fract(uTime * 0.85 + aSeed);
  vec3 p = position;
  p.x += sin(aSeed * 43.0 + uTime * 3.1) * 0.14 * (1.0 - life);
  p.z += cos(aSeed * 17.0 + uTime * 2.7) * 0.14 * (1.0 - life);
  p.y += life * (0.5 + 1.2 * aInt);
  vLife = life; vInt = aInt;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = uScale * (0.5 + 0.55 * aInt) * (1.0 - life * 0.55) / -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const FIRE_FS = `
varying float vLife; varying float vInt;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.0, d) * (1.0 - vLife) * (0.55 + 0.45 * vInt);
  vec3 col = mix(vec3(1.0, 0.86, 0.5), vec3(0.93, 0.28, 0.08), smoothstep(0.0, 0.7, vLife));
  gl_FragColor = vec4(col, a);
}`;
const SMOKE_VS = `
uniform float uTime; uniform float uScale;
attribute float aSeed; attribute float aAlpha;
varying float vAlpha;
void main() {
  vec3 p = position;
  p.x += sin(uTime * 0.4 + aSeed * 20.0) * 0.25;
  p.z += cos(uTime * 0.35 + aSeed * 13.0) * 0.25;
  p.y += sin(uTime * 0.5 + aSeed * 7.0) * 0.08;
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = uScale * 1.7 / -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const SMOKE_FS = `
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  gl_FragColor = vec4(vec3(0.42, 0.44, 0.47), smoothstep(0.5, 0.05, d) * vAlpha);
}`;

export default function Indoor3D(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const ctx = useRef<ReturnType<typeof createScene> | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const c = createScene(host.current!, propsRef);
    ctx.current = c;
    return () => c.dispose();
  }, []);

  useEffect(() => { ctx.current?.buildStatic(props.grid); }, [props.grid]);
  useEffect(() => { ctx.current?.updateDynamic(); });
  useEffect(() => { ctx.current?.setMode(props.mode); }, [props.mode]);

  return <div ref={host} style={{ position: "absolute", inset: 0 }} />;
}

function createScene(el: HTMLDivElement, pr: React.MutableRefObject<Props>) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  el.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#0b0e13");
  scene.fog = new THREE.Fog("#0b0e13", 70, 140);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 400);
  camera.position.set(0, 38, 34);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.minDistance = 6;
  controls.maxDistance = 110;

  scene.add(new THREE.HemisphereLight("#dfe7f2", "#3a3328", 1.1));
  const sun = new THREE.DirectionalLight("#fff4e6", 1.6);
  sun.position.set(-20, 40, 18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 30, bottom: -30, near: 1, far: 120 });
  sun.shadow.bias = -0.0005;
  scene.add(sun);
  const fireLight = new THREE.PointLight("#ff7a3a", 0, 18, 1.6);
  scene.add(fireLight);

  const staticGroup = new THREE.Group();
  scene.add(staticGroup);
  let W = 1, H = 1;
  const wx = (i: number) => (i % W) - W / 2 + 0.5;
  const wz = (i: number) => Math.floor(i / W) - H / 2 + 0.5;

  // ---------- dynamic objects
  const MAXF = 9000, MAXS = 6000;
  const mkPoints = (max: number, vs: string, fs: string, blending: THREE.Blending, attr: string) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(max * 3), 3));
    geo.setAttribute("aSeed", new THREE.BufferAttribute(new Float32Array(max), 1));
    geo.setAttribute(attr, new THREE.BufferAttribute(new Float32Array(max), 1));
    geo.setDrawRange(0, 0);
    const mat = new THREE.ShaderMaterial({
      vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, blending,
      uniforms: { uTime: { value: 0 }, uScale: { value: 300 } },
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    scene.add(pts);
    return pts;
  };
  const firePts = mkPoints(MAXF, FIRE_VS, FIRE_FS, THREE.AdditiveBlending, "aInt");
  const smokePts = mkPoints(MAXS, SMOKE_VS, SMOKE_FS, THREE.NormalBlending, "aAlpha");
  smokePts.renderOrder = 2;

  const scorch = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.9 }), 2000);
  scorch.count = 0;
  scene.add(scorch);

  const capsule = new THREE.CapsuleGeometry(0.17, 0.42, 4, 10);
  capsule.translate(0, 0.38, 0);
  const people = new THREE.InstancedMesh(capsule, new THREE.MeshStandardMaterial({ roughness: 0.5 }), 600);
  people.castShadow = true;
  people.count = 0;
  scene.add(people);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.42, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.9 }));
  ring.visible = false;
  scene.add(ring);

  const routeMat = new THREE.MeshBasicMaterial({ color: "#c6f36b", transparent: true, opacity: 0.85 });
  let routeMesh: THREE.Mesh | null = null;
  const chevShape = new THREE.Shape();
  chevShape.moveTo(-0.16, -0.16); chevShape.lineTo(0, 0); chevShape.lineTo(-0.16, 0.16);
  chevShape.lineTo(-0.06, 0.16); chevShape.lineTo(0.1, 0); chevShape.lineTo(-0.06, -0.16); chevShape.closePath();
  const chevGeo = new THREE.ShapeGeometry(chevShape).rotateX(-Math.PI / 2);
  const chevrons = new THREE.InstancedMesh(chevGeo, new THREE.MeshBasicMaterial({ color: "#1b2a07" }), 400);
  chevrons.count = 0;
  chevrons.renderOrder = 3;
  scene.add(chevrons);
  let routePts: THREE.Vector3[] = [];
  let routeLen = 0;
  let allRoutesObj: THREE.LineSegments | null = null;
  const blockedGroup = new THREE.Group();
  scene.add(blockedGroup);
  const exitGroup = new THREE.Group();
  scene.add(exitGroup);
  const labelGroup = new THREE.Group();
  scene.add(labelGroup);

  // interpolation state for smooth walking
  let prevPos: Float32Array = new Float32Array(0);
  let nextPos: Float32Array = new Float32Array(0);
  let lastUpdate = performance.now();
  let lastAgentsKey = "";
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();

  // ---------- static build
  function buildStatic(g: Grid) {
    staticGroup.clear();
    W = g.W; H = g.H;
    // floor texture
    const px = 16;
    const cv = document.createElement("canvas");
    cv.width = W * px; cv.height = H * px;
    const c2 = cv.getContext("2d")!;
    for (let i = 0; i < W * H; i++) {
      const x = (i % W) * px, y = Math.floor(i / W) * px;
      const r = g.roomOfCell[i];
      const corridor = r >= 0 && /^COR|SPINE/.test(g.rooms[r].id);
      c2.fillStyle = g.kinds[i] === 2 ? "#3a9e6c" : corridor ? "#d9d2c4" : r >= 0 ? ["#cbc2b1", "#c7bead", "#cec5b5"][r % 3] : "#d0c8b9";
      c2.fillRect(x, y, px, px);
    }
    c2.strokeStyle = "rgba(0,0,0,0.05)";
    for (let x = 0; x <= W; x++) { c2.beginPath(); c2.moveTo(x * px, 0); c2.lineTo(x * px, H * px); c2.stroke(); }
    for (let y = 0; y <= H; y++) { c2.beginPath(); c2.moveTo(0, y * px); c2.lineTo(W * px, y * px); c2.stroke(); }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, H).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 }));
    floor.receiveShadow = true;
    staticGroup.add(floor);
    // base slab
    const slab = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 0.5, H + 0.6), new THREE.MeshStandardMaterial({ color: "#6f5d48", roughness: 1 }));
    slab.position.y = -0.26;
    slab.receiveShadow = true;
    staticGroup.add(slab);

    // walls: merge horizontal runs, then vertical runs of the remaining cells
    const used = new Uint8Array(W * H);
    const boxes: [number, number, number, number][] = [];
    for (let y = 0; y < H; y++) {
      let x = 0;
      while (x < W) {
        if (g.kinds[y * W + x] !== 1) { x++; continue; }
        let e = x;
        while (e + 1 < W && g.kinds[y * W + e + 1] === 1) e++;
        if (e > x) { boxes.push([x, y, e - x + 1, 1]); for (let k = x; k <= e; k++) used[y * W + k] = 1; }
        x = e + 1;
      }
    }
    for (let x = 0; x < W; x++) {
      let y = 0;
      while (y < H) {
        const i = y * W + x;
        if (g.kinds[i] !== 1 || used[i]) { y++; continue; }
        let e = y;
        while (e + 1 < H && g.kinds[(e + 1) * W + x] === 1 && !used[(e + 1) * W + x]) e++;
        boxes.push([x, y, 1, e - y + 1]);
        y = e + 1;
      }
    }
    const wallMat = new THREE.MeshStandardMaterial({ color: "#eceae6", roughness: 0.82 });
    const unit = new THREE.BoxGeometry(1, 1, 1);
    const walls = new THREE.InstancedMesh(unit, wallMat, boxes.length);
    boxes.forEach(([x, y, w, h], k) => {
      dummy.position.set(x + w / 2 - W / 2, WALL_H / 2, y + h / 2 - H / 2);
      dummy.scale.set(w, WALL_H, h);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      walls.setMatrixAt(k, dummy.matrix);
    });
    walls.castShadow = true;
    walls.receiveShadow = true;
    staticGroup.add(walls);
    // wall caps (darker top edge for a cut-model look)
    const caps = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#9aa0a8" }), boxes.length);
    boxes.forEach(([x, y, w, h], k) => {
      dummy.position.set(x + w / 2 - W / 2, WALL_H + 0.002, y + h / 2 - H / 2);
      dummy.scale.set(w, 1, h);
      dummy.updateMatrix();
      caps.setMatrixAt(k, dummy.matrix);
    });
    staticGroup.add(caps);

    labelGroup.clear();
    g.rooms.forEach((r) => {
      if (/^COR|SPINE/.test(r.id)) return;
      const [x0, y0, x1, y1] = r.rect;
      const s = textSprite(r.name, "#2a2f36", "rgba(255,255,255,0.82)", 0.9);
      s.position.set((x0 + x1 + 1) / 2 - W / 2, WALL_H + 0.9, (y0 + y1 + 1) / 2 - H / 2);
      labelGroup.add(s);
    });
    const span = Math.max(W, H);
    camera.position.set(0, span * 1.0, span * 0.88);
    controls.target.set(0, 0, 0);
    lastAgentsKey = "";
    setMode(pr.current.mode);
  }

  function buildExits() {
    exitGroup.clear();
    const g = pr.current.grid;
    g.exits.forEach((e) => {
      const open = pr.current.available.has(e.id);
      const color = open ? "#3ecf8e" : "#ef5a4c";
      const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.9 });
      e.cells.forEach(([x, y]) => {
        const tile = new THREE.Mesh(new THREE.BoxGeometry(1, 0.06, 1), mat);
        tile.position.set(x - W / 2 + 0.5, 0.03, y - H / 2 + 0.5);
        exitGroup.add(tile);
      });
      const cx = e.cells.reduce((s, c) => s + c[0], 0) / e.cells.length, cy = e.cells.reduce((s, c) => s + c[1], 0) / e.cells.length;
      const s = textSprite(open ? `EXIT  ${e.id}` : `${e.id} CLOSED`, "#ffffff", open ? "#1f9d63" : "#b8392d", 1.1);
      s.position.set(cx - W / 2 + 0.5, WALL_H + 1.1, cy - H / 2 + 0.5);
      exitGroup.add(s);
    });
  }

  // ---------- dynamic update
  let exitsKey = "";
  function updateDynamic() {
    const p = pr.current;
    const g = p.grid;
    if (g.W !== W || g.H !== H) return;
    const ek = [...p.available].sort().join(",");
    if (ek !== exitsKey) { exitsKey = ek; buildExits(); }
    labelGroup.visible = p.labels && p.mode !== "follow";

    // fire particles + scorch tiles
    const fpos = firePts.geometry.attributes.position.array as Float32Array;
    const fseed = firePts.geometry.attributes.aSeed.array as Float32Array;
    const fint = firePts.geometry.attributes.aInt.array as Float32Array;
    let nf = 0, sc = 0, cxs = 0, czs = 0, burning = 0;
    for (let i = 0; i < p.fire.length; i++) {
      const f = p.fire[i];
      if (f <= 0) continue;
      burning++; cxs += wx(i); czs += wz(i);
      const per = 3 + Math.round(f * 5);
      for (let k = 0; k < per && nf < MAXF; k++, nf++) {
        fpos[nf * 3] = wx(i) + (hash(i * 7 + k) - 0.5) * 0.8;
        fpos[nf * 3 + 1] = 0.05;
        fpos[nf * 3 + 2] = wz(i) + (hash(i * 13 + k * 3) - 0.5) * 0.8;
        fseed[nf] = hash(i * 31 + k * 17);
        fint[nf] = f;
      }
      if (sc < 2000) {
        dummy.position.set(wx(i), 0.012, wz(i)); dummy.scale.set(1, 1, 1); dummy.rotation.set(0, 0, 0); dummy.updateMatrix();
        scorch.setMatrixAt(sc, dummy.matrix);
        scorch.setColorAt(sc, col.set(f > 0.75 ? "#2a1a14" : "#7a2a12").lerp(new THREE.Color("#ff6a2a"), 0.25 * (1 - f)));
        sc++;
      }
    }
    firePts.geometry.setDrawRange(0, nf);
    firePts.geometry.attributes.position.needsUpdate = true;
    firePts.geometry.attributes.aSeed.needsUpdate = true;
    firePts.geometry.attributes.aInt.needsUpdate = true;
    scorch.count = sc;
    scorch.instanceMatrix.needsUpdate = true;
    if (scorch.instanceColor) scorch.instanceColor.needsUpdate = true;
    if (burning) {
      fireLight.position.set(cxs / burning, 1.4, czs / burning);
      fireLight.intensity = Math.min(40, 6 + burning * 0.6);
      fireLight.distance = 10 + Math.sqrt(burning) * 2.5;
    } else fireLight.intensity = 0;

    // smoke
    const spos = smokePts.geometry.attributes.position.array as Float32Array;
    const sseed = smokePts.geometry.attributes.aSeed.array as Float32Array;
    const salpha = smokePts.geometry.attributes.aAlpha.array as Float32Array;
    let ns = 0;
    for (let i = 0; i < p.smoke.length; i++) {
      const s = p.smoke[i];
      if (s < 0.05 || g.kinds[i] === 1) continue;
      for (let k = 0; k < 2 && ns < MAXS; k++, ns++) {
        spos[ns * 3] = wx(i) + (hash(i * 5 + k) - 0.5) * 0.6;
        spos[ns * 3 + 1] = 0.9 + hash(i * 3 + k * 11) * 0.8 + s * 0.2;
        spos[ns * 3 + 2] = wz(i) + (hash(i * 11 + k) - 0.5) * 0.6;
        sseed[ns] = hash(i * 19 + k);
        salpha[ns] = Math.min(0.55, s * 0.5);
      }
    }
    smokePts.geometry.setDrawRange(0, ns);
    smokePts.geometry.attributes.position.needsUpdate = true;
    smokePts.geometry.attributes.aSeed.needsUpdate = true;
    smokePts.geometry.attributes.aAlpha.needsUpdate = true;

    // agents (interpolated between ticks)
    const key = p.agents.map((a) => a.pos).join(",");
    if (key !== lastAgentsKey) {
      const n = p.agents.length;
      if (prevPos.length !== n * 2) { prevPos = new Float32Array(n * 2); nextPos = new Float32Array(n * 2); lastAgentsKey = ""; }
      const cur = currentPositions();
      p.agents.forEach((a, k) => {
        const fresh = lastAgentsKey === "";
        prevPos[k * 2] = fresh ? wx(a.pos) : cur[k * 2];
        prevPos[k * 2 + 1] = fresh ? wz(a.pos) : cur[k * 2 + 1];
        nextPos[k * 2] = wx(a.pos); nextPos[k * 2 + 1] = wz(a.pos);
      });
      lastAgentsKey = key;
      lastUpdate = performance.now();
    }

    // highlighted route ribbon + chevrons
    if (routeMesh) { scene.remove(routeMesh); routeMesh.geometry.dispose(); routeMesh = null; }
    routePts = p.route.map((i) => new THREE.Vector3(wx(i), 0.03, wz(i)));
    routeLen = 0;
    for (let k = 1; k < routePts.length; k++) routeLen += routePts[k].distanceTo(routePts[k - 1]);
    if (routePts.length > 1) {
      routeMesh = new THREE.Mesh(ribbon(routePts, 0.42), routeMat);
      routeMesh.renderOrder = 2;
      scene.add(routeMesh);
    }
    if (allRoutesObj) { scene.remove(allRoutesObj); allRoutesObj.geometry.dispose(); allRoutesObj = null; }
    if (p.allRoutes.length) {
      const v: number[] = [];
      p.allRoutes.forEach((r) => { for (let k = 1; k < r.length; k++) v.push(wx(r[k - 1]), 0.05, wz(r[k - 1]), wx(r[k]), 0.05, wz(r[k])); });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
      allRoutesObj = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: "#c6f36b", transparent: true, opacity: 0.28 }));
      scene.add(allRoutesObj);
    }

    // blocked passages
    blockedGroup.clear();
    p.blocked.forEach((i) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.9), new THREE.MeshStandardMaterial({ color: "#ef5a4c", emissive: "#5a1410" }));
      b.position.set(wx(i), 0.45, wz(i));
      blockedGroup.add(b);
    });
  }

  function currentPositions() {
    const a = Math.min(1, (performance.now() - lastUpdate) / Math.max(60, pr.current.tickMs));
    const out = new Float32Array(prevPos.length);
    for (let k = 0; k < prevPos.length; k++) out[k] = prevPos[k] + (nextPos[k] - prevPos[k]) * a;
    return out;
  }

  // ---------- camera
  let mode: CamMode = "orbit";
  let camGoal: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
  function setMode(m: CamMode) {
    mode = m;
    const span = Math.max(W, H);
    controls.enabled = m !== "follow";
    if (m === "top") camGoal = { pos: new THREE.Vector3(0, span * 1.25, 0.01), target: new THREE.Vector3(0, 0, 0) };
    if (m === "orbit") camGoal = { pos: new THREE.Vector3(0, span * 1.0, span * 0.88), target: new THREE.Vector3(0, 0, 0) };
  }
  const followDir = new THREE.Vector3(0, 0, -1);

  // ---------- picking
  const ray = new THREE.Raycaster();
  const onClick = (e: MouseEvent) => {
    const r = renderer.domElement.getBoundingClientRect();
    const m = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(m, camera);
    const hit = ray.intersectObject(people)[0];
    if (hit && hit.instanceId !== undefined) pr.current.onSelect?.(Number(people.userData.map?.[hit.instanceId] ?? hit.instanceId));
  };
  let down = { x: 0, y: 0 };
  renderer.domElement.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY }));
  renderer.domElement.addEventListener("pointerup", (e) => { if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) onClick(e); });

  // ---------- loop
  const clock = new THREE.Clock();
  let raf = 0;
  const loop = () => {
    raf = requestAnimationFrame(loop);
    const t = clock.getElapsedTime();
    const p = pr.current;
    const h = renderer.domElement.height;
    const scale = h / (2 * Math.tan((camera.fov * Math.PI) / 360));
    (firePts.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
    (firePts.material as THREE.ShaderMaterial).uniforms.uScale.value = scale;
    (smokePts.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
    (smokePts.material as THREE.ShaderMaterial).uniforms.uScale.value = scale;
    fireLight.intensity *= 0.97 + Math.random() * 0.06;

    // people
    const cur = currentPositions();
    let n = 0;
    const map: number[] = [];
    p.agents.forEach((a, k) => {
      if (a.status === "safe" || k * 2 >= cur.length) return;
      dummy.position.set(cur[k * 2], 0, cur[k * 2 + 1]);
      dummy.scale.set(1, 1, 1); dummy.rotation.set(0, 0, 0); dummy.updateMatrix();
      people.setMatrixAt(n, dummy.matrix);
      people.setColorAt(n, col.set(a.status === "trapped" ? "#ef5a4c" : k === p.selected ? "#ffffff" : a.status === "waiting" ? "#9dbbff" : "#4f8ff7"));
      map[n] = k;
      n++;
    });
    people.count = n;
    people.userData.map = map;
    people.instanceMatrix.needsUpdate = true;
    if (people.instanceColor) people.instanceColor.needsUpdate = true;
    const sel = p.selected;
    if (sel !== null && p.agents[sel] && p.agents[sel].status !== "safe" && sel * 2 < cur.length) {
      ring.visible = true;
      ring.position.set(cur[sel * 2], 0.04, cur[sel * 2 + 1]);
      ring.scale.setScalar(1 + 0.12 * Math.sin(t * 4));
    } else ring.visible = false;

    // chevrons along the route
    if (routePts.length > 1 && routeLen > 0) {
      const spacing = 0.9, count = Math.min(400, Math.floor(routeLen / spacing));
      const off = (t * 1.6) % spacing;
      for (let k = 0; k < count; k++) {
        const [pt, dir] = along(routePts, off + k * spacing);
        dummy.position.set(pt.x, 0.045, pt.z);
        dummy.rotation.set(0, Math.atan2(-dir.z, dir.x), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        chevrons.setMatrixAt(k, dummy.matrix);
      }
      chevrons.count = count;
      chevrons.instanceMatrix.needsUpdate = true;
    } else chevrons.count = 0;

    // camera
    if (mode === "follow") {
      const moving = (a?: { status: AgentStatus }) => !!a && (a.status === "evacuating" || a.status === "waiting");
      const k = sel !== null && moving(p.agents[sel]) ? sel : p.agents.findIndex(moving);
      if (k >= 0 && k * 2 < cur.length) {
        const pos = new THREE.Vector3(cur[k * 2], 0, cur[k * 2 + 1]);
        if (routePts.length > 1) {
          const ahead = routePts[Math.min(3, routePts.length - 1)];
          const d = new THREE.Vector3(ahead.x - pos.x, 0, ahead.z - pos.z);
          if (d.lengthSq() > 0.01) followDir.lerp(d.normalize(), 0.05).normalize();
        }
        const want = pos.clone().addScaledVector(followDir, -3.6).add(new THREE.Vector3(0, 3.4, 0));
        camera.position.lerp(want, 0.08);
        const look = pos.clone().addScaledVector(followDir, 3).add(new THREE.Vector3(0, 0.4, 0));
        controls.target.lerp(look, 0.12);
        camera.lookAt(controls.target);
      }
    } else {
      if (camGoal) {
        camera.position.lerp(camGoal.pos, 0.09);
        controls.target.lerp(camGoal.target, 0.09);
        if (camera.position.distanceTo(camGoal.pos) < 0.05) camGoal = null;
      }
      controls.update();
    }
    renderer.render(scene, camera);
  };
  loop();

  const ro = new ResizeObserver(() => {
    const w = el.clientWidth, h = el.clientHeight;
    renderer.setSize(w, h);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
  });
  ro.observe(el);

  return {
    buildStatic, updateDynamic, setMode,
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
    },
  };
}

function hash(n: number) { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s); }

function along(pts: THREE.Vector3[], d: number): [THREE.Vector3, THREE.Vector3] {
  for (let k = 1; k < pts.length; k++) {
    const seg = pts[k].distanceTo(pts[k - 1]);
    if (d <= seg) {
      const dir = pts[k].clone().sub(pts[k - 1]).normalize();
      return [pts[k - 1].clone().addScaledVector(dir, d), dir];
    }
    d -= seg;
  }
  const last = pts[pts.length - 1];
  return [last, pts[pts.length - 1].clone().sub(pts[pts.length - 2]).normalize()];
}

function ribbon(pts: THREE.Vector3[], width: number): THREE.BufferGeometry {
  const v: number[] = [], idx: number[] = [];
  for (let k = 0; k < pts.length; k++) {
    const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
    const dir = new THREE.Vector3().subVectors(b, a).normalize();
    const nrm = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(width / 2);
    v.push(pts[k].x + nrm.x, pts[k].y, pts[k].z + nrm.z, pts[k].x - nrm.x, pts[k].y, pts[k].z - nrm.z);
    if (k) { const o = (k - 1) * 2; idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  g.setIndex(idx);
  return g;
}

export function textSprite(text: string, color: string, bg: string, height = 1): THREE.Sprite {
  const fs = 44, padX = 22;
  const cv = document.createElement("canvas");
  const c = cv.getContext("2d")!;
  c.font = `600 ${fs}px Segoe UI, Inter, sans-serif`;
  const w = Math.ceil(c.measureText(text).width) + padX * 2;
  cv.width = w; cv.height = fs + 26;
  c.font = `600 ${fs}px Segoe UI, Inter, sans-serif`;
  c.fillStyle = bg;
  const r = 12;
  c.beginPath(); c.roundRect(0, 0, cv.width, cv.height, r); c.fill();
  c.fillStyle = color; c.textBaseline = "middle"; c.textAlign = "center";
  c.fillText(text, cv.width / 2, cv.height / 2 + 2);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set((height * cv.width) / cv.height, height, 1);
  s.renderOrder = 10;
  return s;
}
