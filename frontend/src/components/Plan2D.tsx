// Canvas renderer for the floor plan, hazards, routes and occupants.
import { useEffect, useRef, useState } from "react";
import { Grid } from "../engine/grid";
import { AgentStatus } from "../engine/sim";

export interface RouteDraw { path: number[]; color: string; width?: number; dashed?: boolean; alpha?: number; arrows?: boolean }

export interface PlanProps {
  grid: Grid;
  fire?: Float32Array;
  smoke?: Float32Array;
  eta?: Float32Array;
  etaHorizon?: number;
  agents?: { pos: number; status: AgentStatus }[];
  selected?: number | null;
  routes?: RouteDraw[];
  heat?: number[];
  heatColor?: string;
  blocked?: Set<number>;
  available?: Set<string>;
  markers?: { cell: number; label: string; color: string }[];
  labels?: boolean;
  onCell?: (i: number, e: React.MouseEvent) => void;
  onHover?: (i: number | null) => void;
  cursor?: string;
  padding?: number;
}

export default function Plan2D(p: PlanProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 400, h: 300 });
  const geo = useRef({ cs: 10, ox: 0, oy: 0 });

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = cv.current!;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr; c.height = size.h * dpr;
    c.style.width = size.w + "px"; c.style.height = size.h + "px";
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw(ctx, p, size, geo.current);
  });

  const cellAt = (e: React.MouseEvent) => {
    const r = cv.current!.getBoundingClientRect();
    const { cs, ox, oy } = geo.current;
    const x = Math.floor((e.clientX - r.left - ox) / cs), y = Math.floor((e.clientY - r.top - oy) / cs);
    if (x < 0 || y < 0 || x >= p.grid.W || y >= p.grid.H) return null;
    return y * p.grid.W + x;
  };

  return (
    <div ref={wrap} style={{ position: "absolute", inset: 0, cursor: p.cursor ?? "default" }}>
      <canvas ref={cv}
        onClick={(e) => { const i = cellAt(e); if (i !== null) p.onCell?.(i, e); }}
        onMouseMove={(e) => p.onHover?.(cellAt(e))}
        onMouseLeave={() => p.onHover?.(null)} />
    </div>
  );
}

const ROOM_TINTS = ["#141a22", "#161c25", "#131921", "#171d26"];

function draw(ctx: CanvasRenderingContext2D, p: PlanProps, size: { w: number; h: number }, geo: { cs: number; ox: number; oy: number }) {
  const g = p.grid;
  const pad = p.padding ?? 18;
  const cs = Math.max(2, Math.floor(Math.min((size.w - pad * 2) / g.W, (size.h - pad * 2) / g.H) * 4) / 4);
  const ox = Math.round((size.w - cs * g.W) / 2), oy = Math.round((size.h - cs * g.H) / 2);
  Object.assign(geo, { cs, ox, oy });
  ctx.clearRect(0, 0, size.w, size.h);
  ctx.fillStyle = "#0a0d12";
  ctx.fillRect(0, 0, size.w, size.h);
  const X = (i: number) => ox + (i % g.W) * cs, Y = (i: number) => oy + Math.floor(i / g.W) * cs;
  const n = g.W * g.H;

  // floor
  for (let i = 0; i < n; i++) {
    if (g.kinds[i] === 1) continue;
    const r = g.roomOfCell[i];
    ctx.fillStyle = r >= 0 ? ROOM_TINTS[r % ROOM_TINTS.length] : "#151b23";
    ctx.fillRect(X(i), Y(i), cs, cs);
  }
  // faint grid
  if (cs >= 9) {
    ctx.strokeStyle = "rgba(255,255,255,0.025)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= g.W; x++) { ctx.moveTo(ox + x * cs + 0.5, oy); ctx.lineTo(ox + x * cs + 0.5, oy + g.H * cs); }
    for (let y = 0; y <= g.H; y++) { ctx.moveTo(ox, oy + y * cs + 0.5); ctx.lineTo(ox + g.W * cs, oy + y * cs + 0.5); }
    ctx.stroke();
  }
  // search heat (Lab)
  if (p.heat?.length) {
    const L = p.heat.length;
    p.heat.forEach((i, k) => {
      ctx.fillStyle = hexA(p.heatColor ?? "#7aa2f7", 0.12 + 0.3 * (1 - k / L));
      ctx.fillRect(X(i), Y(i), cs, cs);
    });
  }
  // fire forecast band
  if (p.eta && p.etaHorizon) {
    for (let i = 0; i < n; i++) {
      const e = p.eta[i];
      if (!(e > 0 && e <= p.etaHorizon) || (p.fire && p.fire[i] >= 0.2)) continue;
      const a = 0.05 + 0.16 * (1 - e / p.etaHorizon);
      ctx.fillStyle = `rgba(242,184,75,${a})`;
      ctx.fillRect(X(i), Y(i), cs, cs);
    }
  }
  // smoke
  if (p.smoke) {
    for (let i = 0; i < n; i++) {
      const s = p.smoke[i];
      if (s < 0.04 || g.kinds[i] === 1) continue;
      ctx.fillStyle = `rgba(150,158,170,${Math.min(0.62, s * 0.7)})`;
      ctx.fillRect(X(i), Y(i), cs, cs);
    }
  }
  // fire
  if (p.fire) {
    const t = performance.now() / 300;
    for (let i = 0; i < n; i++) {
      const f = p.fire[i];
      if (f <= 0) continue;
      const flick = 0.85 + 0.15 * Math.sin(t + i * 1.7);
      ctx.fillStyle = `rgba(242,107,58,${(0.35 + 0.6 * f) * flick})`;
      ctx.fillRect(X(i), Y(i), cs, cs);
      if (f > 0.6 && cs > 6) {
        ctx.fillStyle = `rgba(255,200,90,${0.5 * f * flick})`;
        ctx.fillRect(X(i) + cs * 0.3, Y(i) + cs * 0.3, cs * 0.4, cs * 0.4);
      }
    }
  }
  // walls
  ctx.fillStyle = "#c3cbd6";
  for (let i = 0; i < n; i++) if (g.kinds[i] === 1) ctx.fillRect(X(i), Y(i), cs, cs);
  // blocked passages
  p.blocked?.forEach((i) => {
    ctx.fillStyle = "rgba(239,90,76,0.25)"; ctx.fillRect(X(i), Y(i), cs, cs);
    ctx.strokeStyle = "#ef5a4c"; ctx.lineWidth = Math.max(1.2, cs / 8);
    ctx.beginPath(); ctx.moveTo(X(i) + cs * 0.2, Y(i) + cs * 0.2); ctx.lineTo(X(i) + cs * 0.8, Y(i) + cs * 0.8);
    ctx.moveTo(X(i) + cs * 0.8, Y(i) + cs * 0.2); ctx.lineTo(X(i) + cs * 0.2, Y(i) + cs * 0.8); ctx.stroke();
  });
  // exits
  g.exits.forEach((e) => {
    const open = !p.available || p.available.has(e.id);
    e.cells.forEach(([x, y]) => {
      const i = y * g.W + x;
      ctx.fillStyle = open ? "#3ecf8e" : "#5a2a2a";
      ctx.fillRect(X(i), Y(i), cs, cs);
    });
    if (cs >= 7) {
      const [cx, cy] = centroid(e.cells);
      const tx = ox + (cx + 0.5) * cs, ty = oy + (cy + 0.5) * cs;
      const lx = cx < 1 ? tx + cs * 1.6 : cx > g.W - 2 ? tx - cs * 1.6 : tx;
      const ly = cy < 1 ? ty + cs * 1.6 : cy > g.H - 2 ? ty - cs * 1.6 : ty;
      ctx.font = `600 ${Math.max(9, cs * 0.75)}px ${getComputedStyle(document.body).fontFamily}`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = open ? "#3ecf8e" : "#ef5a4c";
      ctx.fillText(e.id, lx, ly);
    }
  });
  // room labels
  if (p.labels !== false && cs >= 9) {
    ctx.font = `${Math.min(11, cs * 0.62)}px ${getComputedStyle(document.body).fontFamily}`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(180,188,200,0.55)";
    g.rooms.forEach((r) => {
      if (/^COR|SPINE/.test(r.id)) return;
      const [x0, y0, x1, y1] = r.rect;
      ctx.fillText(r.name, ox + ((x0 + x1 + 1) * cs) / 2, oy + (y0 + 0.9) * cs);
    });
  }
  // routes
  const center = (i: number): [number, number] => [X(i) + cs / 2, Y(i) + cs / 2];
  p.routes?.forEach((r) => {
    if (r.path.length < 2) return;
    ctx.save();
    ctx.globalAlpha = r.alpha ?? 1;
    ctx.strokeStyle = r.color; ctx.lineWidth = r.width ?? Math.max(1.5, cs * 0.28);
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    if (r.dashed) ctx.setLineDash([cs * 0.5, cs * 0.4]);
    ctx.beginPath();
    r.path.forEach((i, k) => { const [x, y] = center(i); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
    ctx.setLineDash([]);
    if (r.arrows !== false) {
      const every = Math.max(4, Math.round(40 / cs));
      for (let k = every; k < r.path.length; k += every) arrow(ctx, center(r.path[k - 1]), center(r.path[k]), cs * 0.45, r.color);
      arrow(ctx, center(r.path[r.path.length - 2]), center(r.path[r.path.length - 1]), cs * 0.6, r.color);
    }
    ctx.restore();
  });
  // markers
  p.markers?.forEach((m) => {
    const [x, y] = center(m.cell);
    ctx.fillStyle = m.color; ctx.beginPath(); ctx.arc(x, y, Math.max(4, cs * 0.45), 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#0a0d12"; ctx.lineWidth = 2; ctx.stroke();
    ctx.font = `600 11px ${getComputedStyle(document.body).fontFamily}`;
    ctx.fillStyle = "#e3e6eb"; ctx.textAlign = "left"; ctx.fillText(m.label, x + cs * 0.7, y - cs * 0.6);
  });
  // agents
  p.agents?.forEach((a, k) => {
    if (a.status === "safe") return;
    const [x, y] = center(a.pos);
    const sel = p.selected === k;
    const r = Math.max(2.2, cs * (sel ? 0.42 : 0.3));
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = a.status === "trapped" ? "#ef5a4c" : a.status === "waiting" ? "#a9c4ff" : "#5b9dff";
    ctx.fill();
    ctx.lineWidth = sel ? 2.5 : 1.2; ctx.strokeStyle = sel ? "#ffffff" : "#0a0d12"; ctx.stroke();
  });
}

function arrow(ctx: CanvasRenderingContext2D, a: [number, number], b: [number, number], s: number, color: string) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  ctx.save(); ctx.translate(b[0], b[1]); ctx.rotate(ang);
  ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(s * 0.6, 0); ctx.lineTo(-s * 0.5, -s * 0.55); ctx.lineTo(-s * 0.5, s * 0.55); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function centroid(cells: [number, number][]): [number, number] {
  return [cells.reduce((s, c) => s + c[0], 0) / cells.length, cells.reduce((s, c) => s + c[1], 0) / cells.length];
}

function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
