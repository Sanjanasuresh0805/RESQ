// Rescue allocation: CSP (backtracking + MRV + forward checking) and optimisers
// (hill climbing, simulated annealing, genetic algorithm). Mirror of backend.
import { mulberry32 } from "./heap";

export interface Team { id: string; name: string; capabilities: string[]; capacity: number; available: boolean; position: [number, number] }
export interface Task { id: string; name: string; required: string; priority: number; position: [number, number] }
export type Assignment = Record<string, string | null>;
export type Travel = Map<string, number>; // key `${team}|${task}`

export interface CspResult {
  method: string; assignment: Assignment; complete: boolean; backtracks: number; nodes: number;
  pruned: number; runtimeMs: number; domains: Record<string, string[]>; trace: string[]; cost: number;
}

const key = (a: string, b: string) => `${a}|${b}`;

export function buildDomains(teams: Team[], tasks: Task[], travel: Travel): Record<string, (string | null)[]> {
  const d: Record<string, (string | null)[]> = {};
  for (const t of tasks) {
    const vals = teams.filter((tm) => tm.available && tm.capabilities.includes(t.required) && travel.has(key(tm.id, t.id)))
      .map((tm) => tm.id); // natural team order: the CSP guarantees feasibility, the optimisers improve quality
    d[t.id] = [...vals, null];
  }
  return d;
}

export function solveCsp(teams: Team[], tasks: Task[], travel: Travel, forwardChecking = true): CspResult {
  const t0 = performance.now();
  const cap: Record<string, number> = Object.fromEntries(teams.map((t) => [t.id, t.capacity]));
  const prio: Record<string, number> = Object.fromEntries(tasks.map((t) => [t.id, t.priority]));
  const load: Record<string, number> = Object.fromEntries(teams.map((t) => [t.id, 0]));
  const domains = buildDomains(teams, tasks, travel);
  const res: CspResult = {
    method: forwardChecking ? "Backtracking + forward checking" : "Plain backtracking",
    assignment: {}, complete: false, backtracks: 0, nodes: 0, pruned: 0, runtimeMs: 0,
    domains: Object.fromEntries(Object.entries(domains).map(([k, v]) => [k, v.filter(Boolean) as string[]])),
    trace: [], cost: 0,
  };
  let best: Assignment = {};
  let minUn = tasks.length + 1;
  const trace = (m: string) => { if (res.trace.length < 80) res.trace.push(m); };

  const select = (assign: Assignment, doms: typeof domains) => {
    const free = Object.keys(doms).filter((v) => !(v in assign));
    free.sort((a, b) => doms[a].filter(Boolean).length - doms[b].filter(Boolean).length || prio[b] - prio[a]);
    return free[0];
  };

  const bt = (assign: Assignment, doms: typeof domains, un: number): boolean => {
    res.nodes++;
    if (un >= minUn) return false;
    if (Object.keys(assign).length === tasks.length) {
      minUn = un; best = { ...assign };
      return un === 0;
    }
    const v = select(assign, doms);
    for (const val of doms[v]) {
      if (val !== null && load[val] >= cap[val]) continue;
      assign[v] = val;
      if (val) load[val]++;
      trace(`${v} = ${val ?? "UNASSIGNED"}`);
      let nd = doms, ok = true;
      if (forwardChecking && val && load[val] >= cap[val]) {
        nd = {};
        for (const [k, d] of Object.entries(doms)) {
          if (k in assign) { nd[k] = d; continue; }
          const f = d.filter((x) => x !== val);
          res.pruned += d.length - f.length;
          nd[k] = f;
          if (!f.length) ok = false;
        }
        if (res.pruned) trace(`  forward check: removed ${val} from other domains`);
      }
      if (ok && bt(assign, nd, un + (val === null ? 1 : 0))) return true;
      res.backtracks++;
      trace(`  backtrack ${v}`);
      if (val) load[val]--;
      delete assign[v];
    }
    return false;
  };
  bt({}, domains, 0);
  res.assignment = Object.fromEntries(tasks.map((t) => [t.id, best[t.id] ?? null]));
  res.complete = Object.values(res.assignment).every((x) => x !== null);
  res.runtimeMs = +(performance.now() - t0).toFixed(3);
  res.cost = new Problem(teams, tasks, travel).cost(res.assignment);
  return res;
}

export class Problem {
  domains: Record<string, (string | null)[]>;
  order: string[];
  prio: Record<string, number>;
  constructor(public teams: Team[], public tasks: Task[], public travel: Travel) {
    this.domains = buildDomains(teams, tasks, travel);
    this.order = tasks.map((t) => t.id);
    this.prio = Object.fromEntries(tasks.map((t) => [t.id, t.priority]));
  }
  cost(a: Assignment): number {
    let travel = 0, wait = 0, un = 0;
    const load: Record<string, number> = Object.fromEntries(this.teams.map((t) => [t.id, 0]));
    const queue: Record<string, number> = Object.fromEntries(this.teams.map((t) => [t.id, 0]));
    for (const tid of [...this.order].sort((x, y) => this.prio[y] - this.prio[x])) {
      const tm = a[tid];
      if (!tm) { un++; continue; }
      const d = this.travel.get(key(tm, tid))!;
      travel += d; queue[tm] += d; wait += this.prio[tid] * queue[tm]; load[tm]++;
    }
    const vals = Object.values(load);
    const mean = vals.reduce((s, v) => s + v, 0) / (vals.length || 1);
    const sd = Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / (vals.length || 1));
    return +(travel + 0.6 * wait + 4 * sd + 1000 * un).toFixed(3);
  }
  valid(a: Assignment): boolean {
    const load: Record<string, number> = {};
    for (const t of this.tasks) {
      const tm = a[t.id];
      if (!tm) continue;
      const team = this.teams.find((x) => x.id === tm);
      if (!team || !team.capabilities.includes(t.required) || !team.available) return false;
      load[tm] = (load[tm] ?? 0) + 1;
      if (load[tm] > team.capacity) return false;
    }
    return true;
  }
  neighbours(a: Assignment, rng: () => number, k = 12): Assignment[] {
    const out: Assignment[] = [];
    for (let i = 0; i < k; i++) {
      const b = { ...a };
      if (rng() < 0.5) {
        const t = this.order[Math.floor(rng() * this.order.length)];
        const d = this.domains[t];
        b[t] = d[Math.floor(rng() * d.length)];
      } else if (this.order.length > 1) {
        const i1 = Math.floor(rng() * this.order.length);
        let i2 = Math.floor(rng() * (this.order.length - 1)); if (i2 >= i1) i2++;
        const t1 = this.order[i1], t2 = this.order[i2];
        [b[t1], b[t2]] = [b[t2], b[t1]];
      }
      if (this.valid(b)) out.push(b);
    }
    return out;
  }
}

export interface OptResult { method: string; assignment: Assignment; cost: number; history: number[]; runtimeMs: number; note: string; extra?: number[] }

export function hillClimbing(p: Problem, start: Assignment, iters = 200, seed = 7): OptResult {
  const t0 = performance.now(); const rng = mulberry32(seed);
  let cur = { ...start }, cc = p.cost(cur); const hist = [cc]; let stuck = -1;
  for (let i = 0; i < iters; i++) {
    const ns = p.neighbours(cur, rng);
    if (ns.length) {
      let bn = ns[0], bc = p.cost(ns[0]);
      for (const n of ns) { const c = p.cost(n); if (c < bc) { bc = c; bn = n; } }
      if (bc < cc) { cur = bn; cc = bc; } else if (stuck < 0) stuck = i;
    }
    hist.push(cc);
  }
  return { method: "Hill climbing", assignment: cur, cost: cc, history: hist, runtimeMs: +(performance.now() - t0).toFixed(2),
    note: stuck >= 0 ? `No better neighbour first seen at iteration ${stuck} (possible local optimum)` : "Improved every iteration" };
}

export function simulatedAnnealing(p: Problem, start: Assignment, iters = 400, tStart = 60, alpha = 0.985, seed = 7): OptResult {
  const t0 = performance.now(); const rng = mulberry32(seed);
  let cur = { ...start }, cc = p.cost(cur), best = { ...cur }, bc = cc, temp = tStart, worse = 0;
  const hist = [bc], temps = [temp];
  for (let i = 0; i < iters; i++) {
    const ns = p.neighbours(cur, rng, 1);
    if (ns.length) {
      const c = p.cost(ns[0]), d = c - cc;
      if (d < 0 || rng() < Math.exp(-d / Math.max(temp, 1e-6))) {
        if (d > 0) worse++;
        cur = ns[0]; cc = c;
        if (c < bc) { bc = c; best = { ...cur }; }
      }
    }
    temp *= alpha; hist.push(bc); temps.push(temp);
  }
  return { method: "Simulated annealing", assignment: best, cost: bc, history: hist, extra: temps,
    runtimeMs: +(performance.now() - t0).toFixed(2), note: `Accepted ${worse} worse moves while cooling from ${tStart} (seed ${seed})` };
}

export function geneticAlgorithm(p: Problem, start: Assignment, gens = 60, popSize = 30, mutation = 0.2, seed = 7): OptResult {
  const t0 = performance.now(); const rng = mulberry32(seed);
  const capOf: Record<string, number> = Object.fromEntries(p.teams.map((t) => [t.id, t.capacity]));
  const repair = (a: Assignment) => {
    const load: Record<string, number> = {};
    for (const tid of [...p.order].sort((x, y) => p.prio[y] - p.prio[x])) {
      let tm = a[tid];
      if (!tm || !p.domains[tid].includes(tm)) { a[tid] = null; continue; }
      if ((load[tm] ?? 0) >= capOf[tm]) {
        const alt = p.domains[tid].find((x) => x && (load[x] ?? 0) < capOf[x]);
        a[tid] = alt ?? null; tm = a[tid];
      }
      if (tm) load[tm] = (load[tm] ?? 0) + 1;
    }
    return a;
  };
  const pick = <T,>(arr: T[]) => arr[Math.floor(rng() * arr.length)];
  let pop: Assignment[] = [{ ...start }];
  while (pop.length < popSize) pop.push(repair(Object.fromEntries(p.order.map((t) => [t, pick(p.domains[t])]))));
  const bestH: number[] = [], avgH: number[] = [];
  for (let g = 0; g < gens; g++) {
    const scored = pop.map((a) => ({ a, c: p.cost(a) })).sort((x, y) => x.c - y.c);
    bestH.push(scored[0].c);
    avgH.push(+(scored.reduce((s, x) => s + x.c, 0) / scored.length).toFixed(2));
    const next = [scored[0].a, scored[1].a];
    const tour = () => { let b = pick(scored); for (let k = 0; k < 2; k++) { const c = pick(scored); if (c.c < b.c) b = c; } return b.a; };
    while (next.length < popSize) {
      const a = tour(), b = tour();
      const cut = 1 + Math.floor(rng() * Math.max(1, p.order.length - 1));
      const child: Assignment = {};
      p.order.forEach((t, i) => (child[t] = (i < cut ? a : b)[t]));
      for (const t of p.order) if (rng() < mutation) child[t] = pick(p.domains[t]);
      next.push(repair(child));
    }
    pop = next;
  }
  let best = pop[0]; for (const a of pop) if (p.cost(a) < p.cost(best)) best = a;
  return { method: "Genetic algorithm", assignment: best, cost: p.cost(best), history: bestH, extra: avgH,
    runtimeMs: +(performance.now() - t0).toFixed(2), note: `Population ${popSize}, ${gens} generations, tournament selection, elitism 2 (seed ${seed})` };
}
