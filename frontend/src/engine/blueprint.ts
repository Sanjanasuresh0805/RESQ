// Blueprint intake: scan a floor-plan image into a grid, draw a blueprint image,
// and turn a simulation snapshot into knowledge-base facts.
import { Blueprint, Grid, rebuildExits } from "./grid";
import { Fact } from "./kb";

export interface ScanResult { bp: Blueprint; stats: { walls: number; floor: number; exits: number; fire: boolean } }

// Classifies each grid cell from the average colour of its pixels:
//   dark (luminance < 95) covering > 35% of the cell -> wall
//   green-dominant -> exit,  red-dominant -> reported fire origin,  otherwise floor.
// Thin light-grey text and drafting grid lines are ignored by the thresholds.
export async function scanImage(file: File, columns = 48): Promise<ScanResult> {
  const url = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url;
  });
  const cv = document.createElement("canvas");
  cv.width = img.naturalWidth; cv.height = img.naturalHeight;
  const ctx = cv.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  URL.revokeObjectURL(url);
  const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
  const lum = (i: number) => 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];

  // crop to the bounding box of wall-dark pixels (the building outline)
  let x0 = cv.width, y0 = cv.height, x1 = 0, y1 = 0;
  for (let y = 0; y < cv.height; y += 1) for (let x = 0; x < cv.width; x += 1) {
    const i = (y * cv.width + x) * 4;
    if (lum(i) < 95 && data[i + 3] > 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 <= x0 || y1 <= y0) throw new Error("No walls found. Use a plan with dark walls on a light background.");
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const W = Math.max(12, Math.min(96, columns));
  const H = Math.max(8, Math.round((W * bh) / bw));
  const cw = bw / W, ch = bh / H;
  const rows: string[] = [];
  let fire: [number, number] | null = null, walls = 0, exits = 0, floor = 0;
  for (let gy = 0; gy < H; gy++) {
    let row = "";
    for (let gx = 0; gx < W; gx++) {
      let dark = 0, green = 0, red = 0, n = 0;
      const sx0 = Math.floor(x0 + gx * cw), sx1 = Math.floor(x0 + (gx + 1) * cw);
      const sy0 = Math.floor(y0 + gy * ch), sy1 = Math.floor(y0 + (gy + 1) * ch);
      for (let y = sy0; y < sy1; y++) for (let x = sx0; x < sx1; x++) {
        const i = (y * cv.width + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        n++;
        if (lum(i) < 95) dark++;
        if (g > 120 && g > r * 1.35 && g > b * 1.2) green++;
        if (r > 160 && r > g * 1.8 && r > b * 1.8) red++;
      }
      n = Math.max(1, n);
      let c = ".";
      if (green / n > 0.3) { c = "E"; exits++; }
      else if (dark / n > 0.35) { c = "#"; walls++; }
      else { floor++; if (red / n > 0.12 && !fire) fire = [gx, gy]; }
      row += c;
    }
    rows.push(row);
  }
  const exitDefs = rebuildExits(rows);
  if (!exitDefs.length) throw new Error("No exits detected. Mark exits in green on the plan.");
  const bp: Blueprint = {
    id: "scanned-" + Date.now(), name: file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "),
    width: W, height: H, cellSizeMetres: 1.5, rows, exits: exitDefs, rooms: [],
    fireOrigin: fire ?? firstFloor(rows), occupants: [],
  };
  bp.occupants = scatterOccupants(bp, Math.round(floor / 18));
  return { bp, stats: { walls, floor, exits: exitDefs.length, fire: !!fire } };
}

function firstFloor(rows: string[]): [number, number] {
  const H = rows.length, W = rows[0].length;
  for (let y = Math.floor(H / 3); y < H; y++) for (let x = Math.floor(W / 3); x < W; x++) if (rows[y][x] === ".") return [x, y];
  return [1, 1];
}

export function scatterOccupants(bp: Blueprint, count: number, seed = 11): Blueprint["occupants"] {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const out: Blueprint["occupants"] = [];
  const taken = new Set<string>();
  let guard = 0;
  while (out.length < count && guard++ < count * 200) {
    const x = Math.floor(rnd() * bp.width), y = Math.floor(rnd() * bp.height);
    const k = `${x},${y}`;
    if (bp.rows[y][x] !== "." || taken.has(k)) continue;
    if (Math.abs(x - bp.fireOrigin[0]) + Math.abs(y - bp.fireOrigin[1]) < 3) continue;
    taken.add(k);
    out.push({ id: `P${String(out.length + 1).padStart(2, "0")}`, pos: [x, y] });
  }
  return out;
}

// Draws the plan as a printable blueprint image (same convention the scanner reads).
export function drawBlueprintPng(bp: Blueprint): string {
  const cs = 20, mt = 70, m = 40;
  const cv = document.createElement("canvas");
  cv.width = bp.width * cs + m * 2; cv.height = bp.height * cs + mt + m + 30;
  const c = cv.getContext("2d")!;
  c.fillStyle = "#fafaf7"; c.fillRect(0, 0, cv.width, cv.height);
  c.strokeStyle = "#e4e8ec"; c.lineWidth = 1;
  for (let x = 0; x <= bp.width; x++) { c.beginPath(); c.moveTo(m + x * cs + 0.5, mt); c.lineTo(m + x * cs + 0.5, mt + bp.height * cs); c.stroke(); }
  for (let y = 0; y <= bp.height; y++) { c.beginPath(); c.moveTo(m, mt + y * cs + 0.5); c.lineTo(m + bp.width * cs, mt + y * cs + 0.5); c.stroke(); }
  bp.rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === "#") { c.fillStyle = "#22262c"; c.fillRect(m + x * cs, mt + y * cs, cs, cs); }
    if (ch === "E") { c.fillStyle = "#2ea060"; c.fillRect(m + x * cs, mt + y * cs, cs, cs); }
  }));
  const [fx, fy] = bp.fireOrigin;
  c.fillStyle = "#d64030"; c.beginPath(); c.arc(m + fx * cs + cs / 2, mt + fy * cs + cs / 2, cs / 2 - 3, 0, Math.PI * 2); c.fill();
  c.fillStyle = "#969ea8"; c.font = "11px Segoe UI, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle";
  bp.rooms.filter((r) => !/^COR|SPINE/.test(r.id)).forEach((r) => {
    const [x0, y0, x1, y1] = r.rect;
    c.fillText(r.name, m + ((x0 + x1 + 1) * cs) / 2, mt + ((y0 + y1 + 1) * cs) / 2);
  });
  c.textAlign = "left"; c.font = "bold 20px Segoe UI, sans-serif"; c.fillText(bp.name.toUpperCase(), m, 32);
  c.font = "11px Segoe UI, sans-serif";
  c.fillText("Legend: dark = wall   green = exit   red dot = reported fire origin   grid = 1.5 m   synthetic plan for RESQ simulation",
    m, mt + bp.height * cs + 22);
  return cv.toDataURL("image/png");
}

// Room-level facts for the knowledge base from the current simulation state.
export function factsFromState(g: Grid, fire: Float32Array, smoke: Float32Array, agentCells: number[],
  available: Set<string>, blocked: Set<number>): Fact[] {
  const facts: Fact[] = [];
  const add = (f: Fact) => { if (!facts.some((x) => x.join("|") === f.join("|"))) facts.push(f); };
  const fireRooms = new Set<string>();
  const smokeMax = new Map<string, number>();
  const unnamed = (i: number) => g.rooms.length > 0 && g.roomOfCell[i] < 0 && g.exitOfCell[i] < 0;
  for (let i = 0; i < fire.length; i++) {
    if (g.kinds[i] === 1 || unnamed(i)) continue;
    const r = g.roomId(i);
    if (fire[i] >= 0.2) fireRooms.add(r);
    if (smoke[i] > (smokeMax.get(r) ?? 0)) smokeMax.set(r, smoke[i]);
  }
  fireRooms.forEach((r) => add(["Fire", r]));
  smokeMax.forEach((v, r) => { if (v >= 0.6 && !g.exits.some((e) => e.id === r)) add(["HeavySmoke", r]); });
  blocked.forEach((i) => { if (!unnamed(i)) add(["Blocked", g.roomId(i)]); });
  agentCells.forEach((i) => { if (!unnamed(i)) add(["Occupied", g.roomId(i)]); });
  g.exits.forEach((e) => { add(["Exit", e.id]); if (available.has(e.id)) add(["Available", e.id]); });
  const adj = new Set<string>();
  // rooms are adjacent when a door cell joins them (look through one unnamed cell)
  for (let i = 0; i < g.kinds.length; i++) {
    if (g.kinds[i] === 1 || unnamed(i)) continue;
    const a = g.roomId(i);
    for (const j of g.nbr[i]) {
      const cands = unnamed(j) ? [...g.nbr[j]].filter((k) => !unnamed(k)) : [j];
      for (const k of cands) { const b = g.roomId(k); if (b !== a) adj.add(`${a}|${b}`); }
    }
  }
  [...adj].sort().forEach((k) => { const [a, b] = k.split("|"); add(["Adjacent", a, b]); add(["Connected", a, b]); });
  g.exits.forEach((e) => e.cells.forEach(([x, y]) => {
    const i = g.idx(x, y);
    if (fire[i] >= 0.2) add(["Fire", e.id]);
    for (const j of g.nbr[i]) if (fire[j] >= 0.2) add(["Fire", e.id]);
  }));
  return facts;
}
