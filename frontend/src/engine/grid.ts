// Grid environment model (mirror of backend/app/core/grid.py).
// '#' wall, '.' floor, 'E' exit. Cells are addressed by index i = y * W + x.

export type Cell = [number, number];

export interface ExitDef { id: string; name: string; cells: Cell[]; capacity?: number }
export interface RoomDef { id: string; name: string; rect: [number, number, number, number] }
export interface Occupant { id: string; pos: Cell; room?: string }

export interface Blueprint {
  id: string;
  name: string;
  width: number;
  height: number;
  cellSizeMetres?: number;
  rows: string[];
  exits: ExitDef[];
  rooms: RoomDef[];
  fireOrigin: Cell;
  occupants: Occupant[];
  note?: string;
}

export const DIRS: Cell[] = [[0, -1], [1, 0], [0, 1], [-1, 0]];

export class Grid {
  readonly W: number;
  readonly H: number;
  readonly kinds: Uint8Array; // 0 floor, 1 wall, 2 exit
  readonly exitOfCell: Int16Array; // index into exits, -1 if none
  readonly roomOfCell: Int16Array;
  readonly exits: ExitDef[];
  readonly rooms: RoomDef[];
  readonly nbr: Int32Array[]; // walkable neighbours per cell, fixed N E S W order

  constructor(bp: Blueprint) {
    this.W = bp.width;
    this.H = bp.height;
    this.exits = bp.exits;
    this.rooms = bp.rooms;
    const n = this.W * this.H;
    this.kinds = new Uint8Array(n);
    this.exitOfCell = new Int16Array(n).fill(-1);
    this.roomOfCell = new Int16Array(n).fill(-1);
    for (let y = 0; y < this.H; y++) {
      const row = bp.rows[y] ?? "";
      for (let x = 0; x < this.W; x++) {
        const c = row[x] ?? "#";
        this.kinds[y * this.W + x] = c === "#" ? 1 : c === "E" ? 2 : 0;
      }
    }
    bp.exits.forEach((e, k) => e.cells.forEach(([x, y]) => (this.exitOfCell[y * this.W + x] = k)));
    bp.rooms.forEach((r, k) => {
      const [x0, y0, x1, y1] = r.rect;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const i = y * this.W + x;
        if (this.roomOfCell[i] === -1) this.roomOfCell[i] = k;
      }
    });
    this.nbr = [];
    for (let i = 0; i < n; i++) {
      const x = i % this.W, y = (i / this.W) | 0;
      const list: number[] = [];
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue;
        const j = ny * this.W + nx;
        if (this.kinds[j] !== 1) list.push(j);
      }
      this.nbr.push(Int32Array.from(list));
    }
  }

  idx(x: number, y: number) { return y * this.W + x; }
  xy(i: number): Cell { return [i % this.W, (i / this.W) | 0]; }
  walkable(i: number) { return i >= 0 && i < this.kinds.length && this.kinds[i] !== 1; }
  isExit(i: number) { return this.kinds[i] === 2; }

  roomName(i: number): string {
    const r = this.roomOfCell[i];
    if (r >= 0) return this.rooms[r].name;
    const e = this.exitOfCell[i];
    if (e >= 0) return this.exits[e].name;
    const [x, y] = this.xy(i);
    return `Sector ${String.fromCharCode(65 + Math.floor(y / 8))}${Math.floor(x / 8) + 1}`;
  }
  roomId(i: number): string {
    const r = this.roomOfCell[i];
    if (r >= 0) return this.rooms[r].id;
    const e = this.exitOfCell[i];
    if (e >= 0) return this.exits[e].id;
    const [x, y] = this.xy(i);
    return `S${String.fromCharCode(65 + Math.floor(y / 8))}${Math.floor(x / 8) + 1}`;
  }

  goals(available: Set<string>): Set<number> {
    const s = new Set<number>();
    this.exits.forEach((e) => {
      if (available.has(e.id)) e.cells.forEach(([x, y]) => s.add(this.idx(x, y)));
    });
    return s;
  }
}

// Builds exits by grouping connected 'E' cells; used for scanned / edited plans.
export function rebuildExits(rows: string[], prev: ExitDef[] = []): ExitDef[] {
  const H = rows.length, W = rows[0]?.length ?? 0;
  const seen = new Set<number>();
  const out: ExitDef[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (rows[y][x] !== "E" || seen.has(i)) continue;
    const cells: Cell[] = [];
    const stack = [i];
    seen.add(i);
    while (stack.length) {
      const c = stack.pop()!;
      const cx = c % W, cy = (c / W) | 0;
      cells.push([cx, cy]);
      for (const [dx, dy] of DIRS) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (!seen.has(j) && rows[ny][nx] === "E") { seen.add(j); stack.push(j); }
      }
    }
    const match = prev.find((p) => p.cells.some(([px, py]) => cells.some(([qx, qy]) => px === qx && py === qy)));
    out.push(match ? { ...match, cells } : { id: `E${out.length + 1}`, name: describeExit(cells, W, H), cells, capacity: 3 });
  }
  // keep ids unique
  const used = new Set<string>();
  out.forEach((e, k) => { if (used.has(e.id)) e.id = `E${k + 1}x`; used.add(e.id); });
  return out;
}

function describeExit(cells: Cell[], W: number, H: number): string {
  const cx = cells.reduce((a, c) => a + c[0], 0) / cells.length;
  const cy = cells.reduce((a, c) => a + c[1], 0) / cells.length;
  const side = cy < H * 0.2 ? "North" : cy > H * 0.8 ? "South" : cx < W * 0.2 ? "West" : cx > W * 0.8 ? "East" : "Central";
  return `${side} Exit`;
}
