// BFS, DFS, Greedy best-first and A* (mirror of backend/app/algorithms).
import { Grid } from "./grid";
import { MinHeap } from "./heap";

export type AlgoId = "bfs" | "dfs" | "greedy" | "astar" | "hazard";
export const ALGO_LABEL: Record<AlgoId, string> = {
  bfs: "BFS", dfs: "DFS", greedy: "Greedy best-first", astar: "A*", hazard: "A* hazard-aware",
};

// Cost of entering cell i at step t, or null when the cell may not be entered.
export type StepCost = (i: number, t: number) => number | null;
export const unitCost: StepCost = () => 1;

export interface RouteResult {
  algorithm: AlgoId;
  found: boolean;
  path: number[];
  cost: number;
  steps: number;
  nodesExpanded: number;
  peakFrontier: number;
  runtimeMs: number;
  expanded: number[];
  exitId: string | null;
}

function heuristic(g: Grid, i: number, goals: number[]): number {
  const x = i % g.W, y = (i / g.W) | 0;
  let best = Infinity;
  for (const k of goals) {
    const d = Math.abs(x - (k % g.W)) + Math.abs(y - ((k / g.W) | 0));
    if (d < best) best = d;
  }
  return best;
}

function rebuild(parent: Map<number, number>, end: number): number[] {
  const p = [end];
  while (parent.get(p[p.length - 1]) !== -1) p.push(parent.get(p[p.length - 1])!);
  return p.reverse();
}

function finish(g: Grid, algorithm: AlgoId, t0: number, path: number[] | null, expanded: number[],
  peak: number, cost: StepCost): RouteResult {
  let total = 0;
  if (path) for (let t = 1; t < path.length; t++) total += cost(path[t], t) ?? Infinity;
  const end = path ? path[path.length - 1] : -1;
  return {
    algorithm, found: !!path, path: path ?? [], cost: Math.round(total * 1000) / 1000,
    steps: path ? path.length - 1 : 0, nodesExpanded: expanded.length, peakFrontier: peak,
    runtimeMs: Math.round((performance.now() - t0) * 1000) / 1000, expanded,
    exitId: path && g.exitOfCell[end] >= 0 ? g.exits[g.exitOfCell[end]].id : null,
  };
}

export function search(g: Grid, algo: AlgoId, start: number, goals: Set<number>,
  blocked: Set<number> = new Set(), cost: StepCost = unitCost): RouteResult {
  const t0 = performance.now();
  const expanded: number[] = [];
  let peak = 0;
  const goalList = [...goals];
  if (!goals.size || !g.walkable(start) || blocked.has(start)) return finish(g, algo, t0, null, expanded, 0, cost);

  const parent = new Map<number, number>([[start, -1]]);
  const depth = new Map<number, number>([[start, 0]]);

  if (algo === "bfs") {
    const q = [start];
    let head = 0;
    while (head < q.length) {
      peak = Math.max(peak, q.length - head);
      const cur = q[head++];
      expanded.push(cur);
      if (goals.has(cur)) return finish(g, algo, t0, rebuild(parent, cur), expanded, peak, cost);
      for (const n of g.nbr[cur]) {
        if (parent.has(n) || blocked.has(n) || cost(n, depth.get(cur)! + 1) === null) continue;
        parent.set(n, cur); depth.set(n, depth.get(cur)! + 1); q.push(n);
      }
    }
    return finish(g, algo, t0, null, expanded, peak, cost);
  }

  if (algo === "dfs") {
    const stack = [start];
    const visited = new Set<number>();
    while (stack.length) {
      peak = Math.max(peak, stack.length);
      const cur = stack.pop()!;
      if (visited.has(cur)) continue;
      visited.add(cur);
      expanded.push(cur);
      if (goals.has(cur)) return finish(g, algo, t0, rebuild(parent, cur), expanded, peak, cost);
      const ns = g.nbr[cur];
      for (let k = ns.length - 1; k >= 0; k--) {
        const n = ns[k];
        if (visited.has(n) || blocked.has(n) || cost(n, depth.get(cur)! + 1) === null) continue;
        parent.set(n, cur); depth.set(n, depth.get(cur)! + 1); stack.push(n);
      }
    }
    return finish(g, algo, t0, null, expanded, peak, cost);
  }

  // greedy / A* / hazard-aware A*
  const useG = algo !== "greedy";
  const gScore = new Map<number, number>([[start, 0]]);
  const closed = new Set<number>();
  const heap = new MinHeap<number>();
  heap.push(heuristic(g, start, goalList), start);
  while (heap.size) {
    peak = Math.max(peak, heap.size);
    const [, cur] = heap.pop()!;
    if (closed.has(cur)) continue;
    closed.add(cur);
    expanded.push(cur);
    if (goals.has(cur)) return finish(g, algo, t0, rebuild(parent, cur), expanded, peak, cost);
    for (const n of g.nbr[cur]) {
      if (closed.has(n) || blocked.has(n)) continue;
      const step = cost(n, depth.get(cur)! + 1);
      if (step === null) continue;
      if (!useG) {
        if (parent.has(n)) continue;
        parent.set(n, cur); depth.set(n, depth.get(cur)! + 1);
        heap.push(heuristic(g, n, goalList), n);
        continue;
      }
      const ng = gScore.get(cur)! + step;
      if (ng < (gScore.get(n) ?? Infinity)) {
        gScore.set(n, ng); parent.set(n, cur); depth.set(n, depth.get(cur)! + 1);
        heap.push(ng + heuristic(g, n, goalList), n);
      }
    }
  }
  return finish(g, algo, t0, null, expanded, peak, cost);
}

// Conservative RESQ cost: exclude cells the fire forecast reaches before t + margin
// and cells with untenable smoke; other smoky cells cost more.
export function hazardCost(eta: Float32Array, smoke: Float32Array, margin = 2, smokeWeight = 6,
  smokeLimit = 0.75): StepCost {
  return (i, t) => {
    if (eta[i] <= t + margin) return null;
    const s = smoke[i];
    if (s >= smokeLimit) return null;
    return 1 + smokeWeight * s;
  };
}
