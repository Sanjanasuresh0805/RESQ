// Outdoor response routing on the road graph (mirror of backend/app/routing/roads.py).
import { MinHeap } from "./heap";

export interface CityNode { id: string; x: number; z: number }
export interface Road { id: string; a: string; b: string; name: string; length: number; speed: number; kind: string; congestion: number }
export interface Building { id: string; x: number; z: number; w: number; d: number; h: number; kind: string }
export interface Facility { id: string; type: "fire" | "hospital" | "police"; name: string; node: string; phone: string; units: string[] }
export interface City {
  id: string; name: string; nodes: CityNode[]; edges: Road[]; buildings: Building[]; facilities: Facility[];
  incident: { buildingId: string; name: string; address: string; floors: number; affectedFloor: number; accessNode: string; type: string };
}

export const SCALE_M = 4;

export interface RoadRoute {
  found: boolean; nodes: string[]; edges: string[]; etaMin: number; distanceKm: number; expanded: number; runtimeMs: number;
}
export interface DispatchUnit extends RoadRoute {
  type: Facility["type"]; facility: Facility; unit: string; alternatives: { facility: string; etaMin: number }[];
  baselineEta?: number;
}

export class RoadNetwork {
  pos = new Map<string, [number, number]>();
  edge = new Map<string, Road>();
  adj = new Map<string, [string, Road][]>();
  vmax: number;
  constructor(public city: City) {
    city.nodes.forEach((n) => { this.pos.set(n.id, [n.x, n.z]); this.adj.set(n.id, []); });
    city.edges.forEach((e) => { this.edge.set(e.id, e); this.adj.get(e.a)!.push([e.b, e]); this.adj.get(e.b)!.push([e.a, e]); });
    this.vmax = Math.max(...city.edges.map((e) => e.speed));
  }

  congestion(e: Road, traffic: number, corridor: Set<string>) {
    const c = Math.min(0.95, e.congestion * traffic);
    return corridor.has(e.id) ? c * 0.25 : c; // green corridor: signals pre-empted
  }

  minutes(e: Road, traffic: number, corridor: Set<string>) {
    const cong = this.congestion(e, traffic, corridor) * 0.6; // siren right-of-way
    return (e.length * SCALE_M) / (e.speed * (1000 / 60) * (1 - 0.7 * cong));
  }

  h(a: string, b: string) {
    const [ax, az] = this.pos.get(a)!, [bx, bz] = this.pos.get(b)!;
    return (Math.hypot(ax - bx, az - bz) * SCALE_M) / (this.vmax * (1000 / 60));
  }

  route(src: string, dst: string, closed: Set<string>, traffic = 1, corridor = new Set<string>()): RoadRoute {
    const t0 = performance.now();
    const g = new Map<string, number>([[src, 0]]);
    const parent = new Map<string, [string, string] | null>([[src, null]]);
    const done = new Set<string>();
    const heap = new MinHeap<string>();
    heap.push(this.h(src, dst), src);
    let expanded = 0;
    while (heap.size) {
      const [, cur] = heap.pop()!;
      if (done.has(cur)) continue;
      done.add(cur); expanded++;
      if (cur === dst) break;
      for (const [nx, e] of this.adj.get(cur)!) {
        if (closed.has(e.id)) continue;
        const ng = g.get(cur)! + this.minutes(e, traffic, corridor);
        if (ng < (g.get(nx) ?? Infinity)) { g.set(nx, ng); parent.set(nx, [cur, e.id]); heap.push(ng + this.h(nx, dst), nx); }
      }
    }
    const runtimeMs = +(performance.now() - t0).toFixed(3);
    if (!parent.has(dst)) return { found: false, nodes: [], edges: [], etaMin: Infinity, distanceKm: 0, expanded, runtimeMs };
    const nodes = [dst], edges: string[] = [];
    while (parent.get(nodes[nodes.length - 1])) {
      const [p, eid] = parent.get(nodes[nodes.length - 1])!;
      nodes.push(p); edges.push(eid);
    }
    nodes.reverse(); edges.reverse();
    const dist = edges.reduce((s, e) => s + this.edge.get(e)!.length, 0) * SCALE_M;
    return { found: true, nodes, edges, etaMin: +g.get(dst)!.toFixed(2), distanceKm: +(dist / 1000).toFixed(2), expanded, runtimeMs };
  }

  dispatch(closed: Set<string>, traffic = 1, greenCorridor = false): DispatchUnit[] {
    const target = this.city.incident.accessNode;
    const out: DispatchUnit[] = [];
    for (const type of ["fire", "hospital", "police"] as const) {
      const opts = this.city.facilities.filter((f) => f.type === type)
        .map((f) => ({ f, r: this.route(f.node, target, closed, traffic) }))
        .filter((o) => o.r.found).sort((a, b) => a.r.etaMin - b.r.etaMin);
      if (!opts.length) continue;
      let { f, r } = opts[0];
      let baselineEta: number | undefined;
      if (greenCorridor) {
        baselineEta = r.etaMin;
        r = this.route(f.node, target, closed, traffic, new Set(r.edges));
      }
      out.push({ ...r, type, facility: f, unit: f.units[0], baselineEta,
        alternatives: opts.slice(1).map((o) => ({ facility: o.f.name, etaMin: o.r.etaMin })) });
    }
    return out;
  }
}
