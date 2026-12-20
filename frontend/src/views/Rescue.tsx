// Rescue coordination: CSP allocation of teams to tasks, then optimisation.
import { useMemo, useState } from "react";
import { LineChart, SERIES } from "../components/charts";
import Plan2D from "../components/Plan2D";
import { Panel, Seg, Switch } from "../components/ui";
import { Grid } from "../engine/grid";
import { Assignment, CspResult, OptResult, Problem, Task, Team, Travel, geneticAlgorithm, hillClimbing, simulatedAnnealing, solveCsp } from "../engine/rescue";
import { search } from "../engine/search";
import { backendOnline, post } from "../services/api";
import { SAMPLE_BLUEPRINT, addLog, setState, useStore } from "../state/store";

const CAPS = ["suppression", "search", "medical", "ventilation", "hazmat"];
const CAP_LABEL: Record<string, string> = { suppression: "Suppression", search: "Search and rescue", medical: "Medical", ventilation: "Ventilation", hazmat: "Hazmat" };

function defaultTeams(bp: typeof SAMPLE_BLUEPRINT): Team[] {
  const at = (k: number): [number, number] => {
    const e = bp.exits[k % bp.exits.length];
    const [x, y] = e.cells[Math.floor(e.cells.length / 2)];
    // step one cell inside the building
    const W = bp.width, H = bp.height;
    return [Math.min(W - 2, Math.max(1, x)), Math.min(H - 2, Math.max(1, y))];
  };
  return [
    { id: "T1", name: "Engine FE-12", capabilities: ["suppression", "ventilation"], capacity: 3, available: true, position: at(0) },
    { id: "T2", name: "Ladder LT-3", capabilities: ["search", "ventilation"], capacity: 2, available: true, position: at(1) },
    { id: "T3", name: "Rescue Squad R-1", capabilities: ["search", "medical"], capacity: 3, available: true, position: at(2) },
    { id: "T4", name: "Ambulance ALS-21", capabilities: ["medical"], capacity: 3, available: true, position: at(3) },
    { id: "T5", name: "Engine FE-07", capabilities: ["suppression"], capacity: 2, available: true, position: at(1) },
    { id: "T6", name: "Hazmat Unit HZ-2", capabilities: ["hazmat", "suppression"], capacity: 1, available: false, position: at(0) },
  ];
}

export default function Rescue() {
  const bp = useStore((s) => s.blueprint) ?? SAMPLE_BLUEPRINT;
  const sim = useStore((s) => s.sim);
  const rescue = useStore((s) => s.rescue);
  useStore((s) => s.rev);
  const grid = useMemo(() => (sim ? sim.g : new Grid(bp)), [bp, sim]);
  const [teams, setTeams] = useState<Team[]>(() => defaultTeams(bp).map((t) => ({ ...t, position: fixPos(new Grid(bp), t.position) })));
  const [optimizer, setOptimizer] = useState<"compare" | "hill" | "annealing" | "genetic">("compare");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // tasks derived from the live incident
  const tasks: Task[] = useMemo(() => {
    const out: Task[] = [];
    const fireRooms = new Map<string, number>();
    const fire = sim?.fire;
    if (fire) for (let i = 0; i < fire.length; i++) if (fire[i] >= 0.2 && !fireRooms.has(grid.roomName(i))) fireRooms.set(grid.roomName(i), i);
    if (!fireRooms.size) { const [x, y] = bp.fireOrigin; fireRooms.set(grid.roomName(grid.idx(x, y)), grid.idx(x, y)); }
    [...fireRooms].slice(0, 3).forEach(([room, i], k) => out.push({ id: `K${out.length + 1}`, name: `Suppress fire, ${room}`, required: "suppression", priority: k === 0 ? 5 : 4, position: grid.xy(i) }));
    const trapped = sim?.agents.filter((a) => a.status === "trapped") ?? [];
    const searchTargets = trapped.length ? trapped.slice(0, 3).map((a) => a.pos) : [grid.idx(...bp.fireOrigin)];
    searchTargets.forEach((i) => out.push({ id: `K${out.length + 1}`, name: `Search and rescue, ${grid.roomName(i)}`, required: "search", priority: 5, position: grid.xy(nearestFloor(grid, i)) }));
    const busiest = bp.exits[0];
    out.push({ id: `K${out.length + 1}`, name: `Triage point, ${busiest.name}`, required: "medical", priority: 3, position: fixPos(grid, busiest.cells[1] ?? busiest.cells[0]) });
    out.push({ id: `K${out.length + 1}`, name: "Smoke ventilation, corridor", required: "ventilation", priority: 2, position: grid.xy(nearestFloor(grid, grid.idx(Math.floor(grid.W / 2), Math.floor(grid.H / 2)))) });
    if (trapped.length) out.push({ id: `K${out.length + 1}`, name: "Treat smoke inhalation", required: "medical", priority: 4, position: grid.xy(nearestFloor(grid, trapped[0].pos)) });
    out.push({ id: `K${out.length + 1}`, name: "Check electrical room", required: "hazmat", priority: 2, position: grid.xy(nearestFloor(grid, grid.idx(grid.W - 4, grid.H - 3))) });
    return out;
  }, [sim, sim?.tick, grid]);

  const travel: Travel = useMemo(() => {
    const m: Travel = new Map();
    for (const tm of teams) for (const tk of tasks) {
      const r = search(grid, "bfs", grid.idx(...tm.position), new Set([grid.idx(...tk.position)]));
      if (r.found) m.set(`${tm.id}|${tk.id}`, r.steps);
    }
    return m;
  }, [teams, tasks, grid]);

  const run = async () => {
    setBusy(true); setErr("");
    try {
      let csp: CspResult, cspPlain: CspResult, opt: OptResult[];
      let engine = "Browser engine";
      if (backendOnline()) {
        const body = { blueprint: bp, teams, tasks, forward_checking: true, seed: 7 };
        const which = optimizer === "compare" ? ["hill", "annealing", "genetic"] : [optimizer];
        const resps = await Promise.all(which.map((o) => post<any>("/rescue/allocate", { ...body, optimizer: o })));
        const plain = await post<any>("/rescue/allocate", { ...body, forward_checking: false, optimizer: "none" });
        const conv = (c: any) => ({ method: c.method, assignment: c.assignment, complete: c.complete, backtracks: c.backtracks, nodes: c.nodes, pruned: c.pruned, runtimeMs: c.runtime_ms, domains: c.domains, trace: c.trace, cost: c.cost });
        csp = conv(resps[0].csp); cspPlain = conv(plain.csp);
        opt = resps.map((r) => ({ method: r.optimizer.method, assignment: r.optimizer.assignment, cost: r.optimizer.cost, history: r.optimizer.history,
          runtimeMs: r.optimizer.runtime_ms, note: r.optimizer.local_optimum_at != null ? `No better neighbour from iteration ${r.optimizer.local_optimum_at}` : r.optimizer.seed != null ? `Seed ${r.optimizer.seed}` : "" }));
        engine = "Python backend";
      } else {
        csp = solveCsp(teams, tasks, travel, true);
        cspPlain = solveCsp(teams, tasks, travel, false);
        const p = new Problem(teams, tasks, travel);
        const fns = { hill: hillClimbing, annealing: simulatedAnnealing, genetic: geneticAlgorithm };
        opt = (optimizer === "compare" ? (["hill", "annealing", "genetic"] as const) : [optimizer]).map((k) => fns[k](p, csp.assignment));
      }
      setState({ rescue: { csp, cspPlain, opt, engine } });
      const best = [...opt].sort((a, b) => a.cost - b.cost)[0];
      addLog("Rescue", `Allocated ${tasks.length} tasks to ${teams.filter((t) => t.available).length} teams; CSP cost ${csp.cost}, best ${best.method} ${best.cost}`);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };

  const best = rescue ? [...rescue.opt].sort((a, b) => a.cost - b.cost)[0] : null;
  const final: Assignment | null = best?.assignment ?? rescue?.csp.assignment ?? null;
  const teamName = (id: string | null) => teams.find((t) => t.id === id)?.name ?? "Unassigned";

  return (
    <div className="page">
      <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr", alignItems: "start" }}>
        <Panel title="Response teams" sub="capabilities and capacity" bodyClass="">
          <table className="t">
            <thead><tr><th>Team</th><th>Capabilities</th><th className="n">Capacity</th><th>Available</th></tr></thead>
            <tbody>
              {teams.map((t, k) => (
                <tr key={t.id}>
                  <td><span className="num muted" style={{ marginRight: 8 }}>{t.id}</span>{t.name}</td>
                  <td>{t.capabilities.map((c) => <span key={c} className="chip" style={{ marginRight: 4 }}>{CAP_LABEL[c]}</span>)}</td>
                  <td className="n">
                    <select className="input" style={{ width: 54, height: 26 }} value={t.capacity}
                      onChange={(e) => setTeams(teams.map((x, j) => (j === k ? { ...x, capacity: +e.target.value } : x)))}>
                      {[1, 2, 3].map((n) => <option key={n}>{n}</option>)}
                    </select>
                  </td>
                  <td><Switch checked={t.available} onChange={(v) => setTeams(teams.map((x, j) => (j === k ? { ...x, available: v } : x)))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel title="Rescue tasks" sub={sim ? "derived from the live indoor scenario" : "derived from the sample plan"} bodyClass="">
          <table className="t">
            <thead><tr><th>Task</th><th>Needs</th><th className="n">Priority</th><th>Domain</th></tr></thead>
            <tbody>
              {tasks.map((t) => {
                const dom = teams.filter((tm) => tm.available && tm.capabilities.includes(t.required) && travel.has(`${tm.id}|${t.id}`)).map((tm) => tm.id);
                return (
                  <tr key={t.id}>
                    <td><span className="num muted" style={{ marginRight: 8 }}>{t.id}</span>{t.name}</td>
                    <td>{CAP_LABEL[t.required]}</td>
                    <td className="n">{"P" + t.priority}</td>
                    <td className="code">{dom.length ? `{${dom.join(", ")}}` : <span style={{ color: "var(--danger)" }}>empty</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>
      </div>

      <Panel className="mt" title="Allocation" right={<>
        <span className="muted" style={{ fontSize: 12 }}>Optimiser</span>
        <Seg value={optimizer} onChange={setOptimizer} options={[{ id: "compare", label: "Compare all" }, { id: "hill", label: "Hill climbing" }, { id: "annealing", label: "Annealing" }, { id: "genetic", label: "Genetic" }]} />
        <button className="btn primary" onClick={run} disabled={busy}>{busy ? "Solving..." : "Solve CSP and optimise"}</button>
      </>}>
        <div className="note">
          Variables: one per task. Domains: available teams with the required capability and a path to the task, plus UNASSIGNED.
          Hard constraints: capability match and team capacity. Objective J = travel + 0.6 x priority-weighted waiting + 4 x workload imbalance + 1000 x unassigned.
        </div>
        {err && <div className="err">{err}</div>}
      </Panel>

      {rescue && final && (
        <>
          <div className="grid-3 mt">
            <Panel title="Constraint search" sub={rescue.engine}>
              <table className="t">
                <thead><tr><th></th><th className="n">With FC</th><th className="n">Plain</th></tr></thead>
                <tbody>
                  <tr><td>Nodes visited</td><td className="n">{rescue.csp.nodes}</td><td className="n">{rescue.cspPlain?.nodes}</td></tr>
                  <tr><td>Backtracks</td><td className="n">{rescue.csp.backtracks}</td><td className="n">{rescue.cspPlain?.backtracks}</td></tr>
                  <tr><td>Values pruned</td><td className="n">{rescue.csp.pruned}</td><td className="n">0</td></tr>
                  <tr><td>Runtime (ms)</td><td className="n">{rescue.csp.runtimeMs}</td><td className="n">{rescue.cspPlain?.runtimeMs}</td></tr>
                  <tr><td>Objective J</td><td className="n">{rescue.csp.cost}</td><td className="n">{rescue.cspPlain?.cost}</td></tr>
                </tbody>
              </table>
              <div className="note" style={{ marginTop: 8 }}>{rescue.csp.complete ? "Every task received a compatible team." : "Some tasks have no compatible free team and are reported as unassigned."}</div>
            </Panel>
            <Panel title="Optimisation history" sub="best objective so far" className="" bodyClass="panel-b">
              <LineChart series={rescue.opt.map((o, k) => ({ name: o.method, values: o.history, color: SERIES[k] }))} height={190} xLabel="iteration" yLabel="J" />
              <div className="legend">{rescue.opt.map((o, k) => <span key={o.method}><i className="sw" style={{ background: SERIES[k] }} />{o.method}: {o.cost}</span>)}</div>
            </Panel>
            <Panel title="Search trace" sub="first steps of backtracking" bodyClass="panel-b">
              <div className="code" style={{ maxHeight: 230, overflow: "auto", lineHeight: 1.7 }}>
                {rescue.csp.trace.map((l, k) => <div key={k} style={{ color: l.includes("backtrack") ? "var(--warn)" : l.includes("forward") ? "var(--accent)" : undefined }}>{l}</div>)}
              </div>
            </Panel>
          </div>

          <div className="grid-2 mt" style={{ gridTemplateColumns: "1.2fr 1fr" }}>
            <Panel title="Final assignment" sub={best ? `${best.method}, J = ${best.cost} (CSP start ${rescue.csp.cost})` : ""} bodyClass="">
              <table className="t">
                <thead><tr><th>Task</th><th>Team</th><th className="n">Travel</th><th>Change</th></tr></thead>
                <tbody>
                  {tasks.map((t) => {
                    const tm = final[t.id];
                    const changed = tm !== rescue.csp.assignment[t.id];
                    return (
                      <tr key={t.id}>
                        <td>{t.name}</td>
                        <td style={{ color: tm ? undefined : "var(--danger)" }}>{teamName(tm)}</td>
                        <td className="n">{tm ? `${travel.get(`${tm}|${t.id}`)} cells` : "-"}</td>
                        <td>{changed ? <span className="chip accent">reassigned</span> : <span className="muted">-</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {best?.note && <div className="panel-b note" style={{ borderTop: "1px solid var(--line)" }}>{best.note}. Stochastic methods report the best plan found, not a guaranteed global optimum.</div>}
            </Panel>
            <Panel title="Task map" bodyClass="">
              <div style={{ position: "relative", height: 300 }}>
                <Plan2D grid={grid} fire={sim?.fire} smoke={sim?.smoke} labels={false}
                  routes={tasks.filter((t) => final[t.id]).map((t, k) => {
                    const tm = teams.find((x) => x.id === final[t.id])!;
                    const r = search(grid, "astar", grid.idx(...tm.position), new Set([grid.idx(...t.position)]));
                    return { path: r.path, color: SERIES[teams.indexOf(tm) % SERIES.length], width: 2, arrows: true };
                  })}
                  markers={tasks.map((t) => ({ cell: grid.idx(...t.position), label: t.id, color: "#e3e6eb" }))} />
              </div>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

function nearestFloor(g: Grid, i: number): number {
  if (g.walkable(i) && !g.isExit(i)) return i;
  for (let r = 1; r < 6; r++) for (const j of g.nbr[i] ?? []) if (g.walkable(j) && !g.isExit(j)) return j;
  return i;
}
function fixPos(g: Grid, p: [number, number]): [number, number] {
  const i = g.idx(p[0], p[1]);
  if (g.walkable(i) && !g.isExit(i)) return p;
  for (const j of g.nbr[i]) if (!g.isExit(j)) return g.xy(j);
  const q = [i], seen = new Set([i]);
  while (q.length) { const c = q.shift()!; for (const j of g.nbr[c]) { if (seen.has(j)) continue; if (!g.isExit(j)) return g.xy(j); seen.add(j); q.push(j); } }
  return p;
}
