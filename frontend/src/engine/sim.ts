// Fire/smoke hazard model and multi-agent evacuation (mirror of backend/app/simulation).
// All values are synthetic simulation parameters, not a certified fire model.
import { Blueprint, Grid } from "./grid";
import { MinHeap, mulberry32 } from "./heap";
import { hazardCost, search } from "./search";

export const SECONDS_PER_TICK = 1.2; // ~1.5 m cell at ~1.25 m/s walking speed

export interface SimSettings {
  seed: number;
  spreadP: number;     // ignition probability per neighbour per tick
  detectionDelay: number; // ticks the fire burns before the alarm
  maxPremove: number;  // max reaction time of occupants (ticks)
  margin: number;      // safety margin against the fire forecast (ticks)
  smokeLimit: number;  // smoke level treated as untenable
  available: string[]; // exits open at start
  script: boolean;     // play the scripted demonstration events
}

export interface ScriptEvent { at: number; kind: "closeExit" | "block" | "fire"; target: string | [number, number][]; label: string }

export const DEFAULT_SETTINGS: SimSettings = {
  seed: 42, spreadP: 0.2, detectionDelay: 18, maxPremove: 10, margin: 2, smokeLimit: 0.75, available: [], script: true,
};

export type AgentStatus = "waiting" | "evacuating" | "safe" | "trapped";
export interface Agent {
  id: string; pos: number; room: string; route: number[]; status: AgentStatus;
  exitId: string | null; replans: number; steps: number; delay: number; startPos: number;
  exitTick: number | null; trail: number[];
}

export interface SimEvent { tick: number; type: string; detail: string }

export interface Frame {
  tick: number;
  fire: Float32Array;
  smoke: Float32Array;
  agents: { pos: number; status: AgentStatus }[];
}

export class Simulation {
  readonly g: Grid;
  readonly bp: Blueprint;
  s: SimSettings;
  rng: () => number;
  fire: Float32Array;
  smoke: Float32Array;
  eta: Float32Array;
  blocked = new Set<number>();
  available: Set<string>;
  agents: Agent[];
  tick = 0;
  alarmTick = 0;
  version = 0;
  events: SimEvent[] = [];
  frames: Frame[] = [];
  done = false;
  script: ScriptEvent[] = [];
  scriptDone = new Set<number>();

  constructor(bp: Blueprint, settings: Partial<SimSettings> = {}) {
    this.bp = bp;
    this.g = new Grid(bp);
    this.s = { ...DEFAULT_SETTINGS, ...settings };
    if (!this.s.available.length) this.s.available = bp.exits.map((e) => e.id);
    this.available = new Set(this.s.available);
    this.rng = mulberry32(this.s.seed);
    const n = this.g.W * this.g.H;
    this.fire = new Float32Array(n);
    this.smoke = new Float32Array(n);
    this.eta = new Float32Array(n).fill(Infinity);
    const prng = mulberry32(this.s.seed + 1);
    this.agents = bp.occupants.map((o) => {
      const pos = this.g.idx(o.pos[0], o.pos[1]);
      return {
        id: o.id, pos, startPos: pos, room: this.g.roomName(pos), route: [], status: "waiting",
        exitId: null, replans: 0, steps: 0, delay: Math.floor(prng() * (this.s.maxPremove + 1)),
        exitTick: null, trail: [pos],
      };
    });
    const [fx, fy] = bp.fireOrigin;
    this.ignite(this.g.idx(fx, fy), 0.6);
    for (let k = 0; k < this.s.detectionDelay; k++) this.stepHazard();
    this.alarmTick = this.tick;
    this.log("ALARM", `Fire detected in ${this.g.roomName(this.g.idx(fx, fy))} after ${(this.s.detectionDelay * SECONDS_PER_TICK).toFixed(0)} s`);
    this.forecast();
    this.agents.forEach((a) => this.plan(a));
    if (this.s.script) this.script = buildScript(bp);
    this.record();
  }

  private runScript() {
    const t = this.tick - this.alarmTick;
    this.script.forEach((ev, k) => {
      if (this.scriptDone.has(k) || t < ev.at) return;
      this.scriptDone.add(k);
      if (ev.kind === "closeExit" && typeof ev.target === "string") {
        if (this.available.has(ev.target)) { this.available.delete(ev.target); this.changed(ev.label); }
      } else if (ev.kind === "block" && Array.isArray(ev.target)) {
        ev.target.forEach(([x, y]) => { const i = this.g.idx(x, y); if (this.g.walkable(i)) this.blocked.add(i); });
        this.changed(ev.label);
      } else if (ev.kind === "fire" && Array.isArray(ev.target)) {
        ev.target.forEach(([x, y]) => this.ignite(this.g.idx(x, y), 0.7));
        this.changed(ev.label);
      }
    });
  }

  log(type: string, detail: string) { this.events.push({ tick: this.tick, type, detail }); }

  ignite(i: number, v = 0.5) {
    if (this.g.walkable(i) && !this.g.isExit(i)) this.fire[i] = Math.max(this.fire[i], v);
  }

  // ---------------------------------------------------------------- hazard
  stepHazard() {
    const { g } = this;
    const n = this.fire.length;
    const nf = new Float32Array(this.fire);
    for (let i = 0; i < n; i++) {
      const v = this.fire[i];
      if (v <= 0) continue;
      nf[i] = Math.min(1, v + 0.07);
      if (v < 0.3) continue;
      for (const j of g.nbr[i]) {
        if (g.isExit(j) || this.fire[j] > 0 || this.blocked.has(j)) continue;
        if (this.rng() < this.s.spreadP) nf[j] = Math.max(nf[j], 0.25);
      }
    }
    const src = new Float32Array(this.smoke);
    for (let i = 0; i < n; i++) if (nf[i] > 0) src[i] = Math.min(1, src[i] + 0.35 * nf[i]);
    const ns = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (g.kinds[i] === 1) continue;
      const nb = g.nbr[i];
      if (!nb.length) continue;
      let sum = 0;
      for (const j of nb) sum += src[j];
      const here = src[i];
      if (here === 0 && sum === 0) continue;
      let v = here + 0.22 * (sum / nb.length - here) - 0.004;
      if (g.isExit(i)) v *= 0.5;
      ns[i] = v > 0.01 ? Math.min(1, v) : 0;
    }
    this.fire = nf;
    this.smoke = ns;
    this.tick++;
  }

  // Expected fire arrival per cell: multi-source Dijkstra, 1/spreadP ticks per cell.
  forecast() {
    const { g } = this;
    const delay = 1 / this.s.spreadP;
    const eta = new Float32Array(this.fire.length).fill(Infinity);
    const heap = new MinHeap<number>();
    for (let i = 0; i < this.fire.length; i++) if (this.fire[i] >= 0.2) { eta[i] = 0; heap.push(0, i); }
    while (heap.size) {
      const [d, c] = heap.pop()!;
      if (d > eta[c]) continue;
      for (const j of g.nbr[c]) {
        if (g.isExit(j) || this.blocked.has(j)) continue;
        const nd = d + delay;
        if (nd < eta[j]) { eta[j] = nd; heap.push(nd, j); }
      }
    }
    this.eta = eta;
  }

  // ---------------------------------------------------------------- agents
  plan(a: Agent) {
    const goals = this.g.goals(this.available);
    const r = search(this.g, "hazard", a.pos, goals, this.blocked,
      hazardCost(this.eta, this.smoke, this.s.margin, 6, this.s.smokeLimit));
    if (r.found) {
      a.route = r.path.slice(1);
      a.exitId = r.exitId;
      if (a.status === "trapped") a.status = "evacuating";
    } else {
      a.route = [];
      if (a.status !== "trapped") this.log("NO_VALID_ROUTE", `${a.id} in ${this.g.roomName(a.pos)}: no valid route in the model`);
      a.status = "trapped";
    }
  }

  routeInvalid(a: Agent): boolean {
    if (!a.exitId || !this.available.has(a.exitId)) return true;
    for (let t = 0; t < a.route.length; t++) {
      const c = a.route[t];
      if (this.blocked.has(c) || this.eta[c] <= t + 1 + this.s.margin * 0.5 || this.smoke[c] >= this.s.smokeLimit) return true;
    }
    return false;
  }

  step() {
    if (this.done) return;
    const burningBefore = this.countBurning();
    this.stepHazard();
    if (this.countBurning() !== burningBefore) this.version++;
    this.forecast();
    this.runScript();
    const capacity: Record<string, number> = {};
    this.bp.exits.forEach((e) => (capacity[e.id] = e.capacity ?? 3));
    const admitted: Record<string, number> = {};
    const occ = new Map<number, number>();
    for (const a of this.agents) if (a.status === "evacuating" || a.status === "waiting") occ.set(a.pos, (occ.get(a.pos) ?? 0) + 1);

    for (const a of this.agents) {
      if (a.status === "safe") continue;
      if (this.fire[a.pos] >= 0.2) {
        if (a.status !== "trapped") this.log("CAUGHT_BY_HAZARD", `${a.id} overtaken by simulated fire in ${this.g.roomName(a.pos)}`);
        a.status = "trapped"; a.route = []; continue;
      }
      if (a.status === "trapped") {
        // trapped agents keep re-checking: a route may open up again
        if (this.tick % 4 === 0) { this.plan(a); if (a.status !== "trapped") this.log("ROUTE_RESTORED", `${a.id} found a route to ${a.exitId}`); }
        continue;
      }
      if (a.status === "waiting") {
        if (a.delay-- > 0) continue;
        a.status = "evacuating";
      }
      if (!a.route.length || this.routeInvalid(a)) {
        const before = a.route.length, oldExit = a.exitId;
        this.plan(a);
        a.replans++;
        if (a.status === "evacuating") this.log("REPLANNED", `${a.id} rerouted ${oldExit ?? "-"} to ${a.exitId} (${before} to ${a.route.length} steps)`);
        continue;
      }
      const nxt = a.route[0];
      const ek = this.g.exitOfCell[nxt];
      const eid = ek >= 0 ? this.g.exits[ek].id : null;
      if (eid) {
        if ((admitted[eid] ?? 0) >= capacity[eid]) continue;
        admitted[eid] = (admitted[eid] ?? 0) + 1;
      }
      if ((occ.get(nxt) ?? 0) >= 2) continue;
      occ.set(a.pos, (occ.get(a.pos) ?? 1) - 1);
      occ.set(nxt, (occ.get(nxt) ?? 0) + 1);
      a.pos = nxt;
      a.trail.push(nxt);
      a.route.shift();
      a.steps++;
      if (eid) {
        a.status = "safe";
        a.exitTick = this.tick;
        const name = this.bp.exits.find((e) => e.id === eid)?.name ?? eid;
        this.log("EVACUATED", `${a.id} left through ${name}`);
      }
    }
    this.record();
    if (!this.agents.some((a) => a.status === "evacuating" || a.status === "waiting")) {
      this.done = true;
      const c = this.counts();
      this.log("COMPLETE", `Evacuation finished: ${c.safe} safe, ${c.trapped} without a valid route`);
    }
  }

  record() {
    this.frames.push({
      tick: this.tick, fire: new Float32Array(this.fire), smoke: new Float32Array(this.smoke),
      agents: this.agents.map((a) => ({ pos: a.pos, status: a.status })),
    });
  }

  countBurning() { let c = 0; for (const v of this.fire) if (v >= 0.2) c++; return c; }

  counts() {
    const c = { waiting: 0, evacuating: 0, safe: 0, trapped: 0 };
    this.agents.forEach((a) => c[a.status]++);
    return c;
  }

  // ---------------------------------------------------------------- live interventions
  changed(what: string) {
    this.version++;
    this.forecast();
    this.log("SCENARIO_CHANGE", `${what} (scenario v${this.version})`);
    for (const a of this.agents) if (a.status === "evacuating" || a.status === "waiting" || a.status === "trapped") {
      if (a.status === "trapped" || this.routeInvalid(a)) { this.plan(a); a.replans++; }
    }
  }
  addFire(i: number) { this.ignite(i, 0.7); this.changed(`New fire reported in ${this.g.roomName(i)}`); }
  toggleBlock(i: number) {
    if (this.blocked.has(i)) { this.blocked.delete(i); this.changed(`Passage reopened in ${this.g.roomName(i)}`); }
    else { this.blocked.add(i); this.changed(`Passage blocked in ${this.g.roomName(i)}`); }
  }
  toggleExit(id: string) {
    if (this.available.has(id)) this.available.delete(id); else this.available.add(id);
    const name = this.bp.exits.find((e) => e.id === id)?.name ?? id;
    this.changed(`${name} ${this.available.has(id) ? "reopened" : "closed"}`);
  }

  elapsedSeconds(tick = this.tick) { return (tick - this.alarmTick) * SECONDS_PER_TICK; }
}

// Demonstration events for the sample building (scripted, deterministic).
// Only events whose targets exist in the loaded plan are used.
export function buildScript(bp: Blueprint): ScriptEvent[] {
  if (bp.id !== "block-c-floor-2") return [];
  return [
    { at: 7, kind: "closeExit", target: "E1", label: "Smoke reported in the West Stairwell, E1 closed" },
    { at: 13, kind: "block", target: [[22, 20], [23, 20], [24, 20]], label: "Ceiling debris blocks the central spine" },
    { at: 19, kind: "fire", target: [[31, 25], [32, 25]], label: "Secondary fire in the Cafeteria kitchen" },
  ];
}
