// Algorithm lab: run BFS, DFS, Greedy, A* and hazard-aware A* on the same plan and compare.
import { useMemo, useState } from "react";
import { BarChart } from "../components/charts";
import Plan2D from "../components/Plan2D";
import { Panel, Seg } from "../components/ui";
import { Grid } from "../engine/grid";
import { ALGO_LABEL, AlgoId, RouteResult, hazardCost, search } from "../engine/search";
import { backendOnline, post } from "../services/api";
import { SAMPLE_BLUEPRINT, addLog, setState, useStore } from "../state/store";

export const ALGO_COLOR: Record<AlgoId, string> = { bfs: "#7aa2f7", dfs: "#e07a9b", greedy: "#f2b84b", astar: "#3ecf8e", hazard: "#c6f36b" };
const IDS: AlgoId[] = ["bfs", "dfs", "greedy", "astar", "hazard"];
const NAME_TO_ID: Record<string, AlgoId> = { BFS: "bfs", DFS: "dfs", Greedy: "greedy", "A*": "astar", "A* (hazard-aware)": "hazard" };

export default function Lab() {
  const bp = useStore((s) => s.blueprint) ?? SAMPLE_BLUEPRINT;
  const sim = useStore((s) => s.sim);
  const lab = useStore((s) => s.lab);
  useStore((s) => s.rev);
  const grid = useMemo(() => (sim ? sim.g : new Grid(bp)), [bp, sim]);
  const [start, setStart] = useState<number>(() => lab?.start ?? grid.idx(...(bp.occupants[0]?.pos ?? [2, 2])));
  const [algos, setAlgos] = useState<Set<AlgoId>>(new Set(IDS));
  const [useHazard, setUseHazard] = useState(true);
  const [show, setShow] = useState<AlgoId>("astar");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const fire = sim && useHazard ? sim.fire : new Float32Array(grid.W * grid.H);
  const smoke = sim && useHazard ? sim.smoke : new Float32Array(grid.W * grid.H);
  const available = sim ? sim.available : new Set(bp.exits.map((e) => e.id));

  const run = async () => {
    setErr(""); setBusy(true);
    const goals = grid.goals(available);
    const blocked = new Set<number>(sim?.blocked ?? []);
    for (let i = 0; i < fire.length; i++) if (fire[i] >= 0.2) blocked.add(i);
    const list = IDS.filter((a) => algos.has(a));
    let results: RouteResult[] = [];
    let engine = "Browser engine";
    try {
      if (backendOnline()) {
        const fireList: number[][] = [], smokeList: number[][] = [];
        for (let i = 0; i < fire.length; i++) {
          if (fire[i] > 0) fireList.push([i % grid.W, Math.floor(i / grid.W), fire[i]]);
          if (smoke[i] > 0.01) smokeList.push([i % grid.W, Math.floor(i / grid.W), smoke[i]]);
        }
        const r = await post<{ results: any[] }>("/routes/compare", {
          blueprint: { ...bp, rows: bp.rows }, start: grid.xy(start), exits: [...available], include_trace: true,
          blocked: [...(sim?.blocked ?? [])].map((i) => grid.xy(i)), fire: fireList, smoke: smokeList, algorithms: list.map((a) => a),
          margin: sim?.s.margin ?? 2, spread_p: sim?.s.spreadP ?? 0.16,
        });
        results = r.results.map((x) => ({
          algorithm: NAME_TO_ID[x.algorithm] ?? "astar", found: x.found, path: x.path.map(([px, py]: number[]) => grid.idx(px, py)),
          cost: x.cost, steps: x.steps, nodesExpanded: x.nodes_expanded, peakFrontier: x.peak_frontier, runtimeMs: x.runtime_ms,
          expanded: (x.expanded_order ?? []).map(([px, py]: number[]) => grid.idx(px, py)), exitId: x.exit,
        }));
        engine = "Python backend";
      } else {
        results = list.map((a) => a === "hazard"
          ? search(grid, "hazard", start, goals, blocked, hazardCost(sim?.eta ?? new Float32Array(fire.length).fill(Infinity), smoke, sim?.s.margin ?? 2))
          : search(grid, a, start, goals, blocked));
      }
      setState({ lab: { start, results, engine } });
      if (!list.includes(show)) setShow(list[0]);
      const best = results.filter((r) => r.found).sort((a, b) => a.cost - b.cost)[0];
      addLog("Lab", `Compared ${list.length} algorithms from ${grid.roomName(start)} (${engine})${best ? `; lowest cost ${best.cost} by ${ALGO_LABEL[best.algorithm]}` : ""}`);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };

  const results = lab?.results ?? [];
  const shown = results.find((r) => r.algorithm === show);
  const optimal = results.find((r) => r.algorithm === "astar");
  const bfsR = results.find((r) => r.algorithm === "bfs");

  return (
    <div className="page">
      <div className="grid-2" style={{ gridTemplateColumns: "1.35fr 1fr", alignItems: "start" }}>
        <Panel title="Search space" sub={`${grid.roomName(start)} to nearest open exit`} bodyClass=""
          right={results.length > 0 && <Seg value={show} onChange={setShow} options={results.map((r) => ({ id: r.algorithm, label: ALGO_LABEL[r.algorithm].replace(" best-first", "").replace(" hazard-aware", " hazard") }))} />}>
          <div style={{ position: "relative", height: 430 }}>
            <Plan2D grid={grid} fire={fire} smoke={smoke} available={available} blocked={sim?.blocked}
              heat={shown?.expanded} heatColor={ALGO_COLOR[show]} labels
              routes={results.filter((r) => r.found).map((r) => ({ path: r.path, color: ALGO_COLOR[r.algorithm], width: r.algorithm === show ? 3.5 : 1.6, alpha: r.algorithm === show ? 1 : 0.6, arrows: r.algorithm === show }))}
              markers={[{ cell: start, label: "Start", color: "#ffffff" }]} cursor="crosshair"
              onCell={(i) => grid.walkable(i) && setStart(i)} />
          </div>
          <div className="panel-b" style={{ borderTop: "1px solid var(--line)" }}>
            <div className="legend">
              {results.map((r) => <span key={r.algorithm}><i className="sw" style={{ background: ALGO_COLOR[r.algorithm] }} />{ALGO_LABEL[r.algorithm]}</span>)}
              {!results.length && <span className="muted">Click the plan to choose a start cell, then run the comparison.</span>}
            </div>
            {shown && <div className="note" style={{ marginTop: 6 }}>Shaded cells: the {shown.nodesExpanded} nodes {ALGO_LABEL[show]} expanded, darker = earlier.</div>}
          </div>
        </Panel>

        <div style={{ display: "grid", gap: 14 }}>
          <Panel title="Run comparison" right={<span className={`chip ${backendOnline() ? "safe" : ""}`}>{backendOnline() ? "Python backend" : "Browser engine"}</span>}>
            <div className="label">Algorithms</div>
            <div className="row wrap" style={{ gap: 14, marginBottom: 12 }}>
              {IDS.map((a) => (
                <label key={a} className="check">
                  <input type="checkbox" checked={algos.has(a)} onChange={(e) => { const s = new Set(algos); e.target.checked ? s.add(a) : s.delete(a); setAlgos(s); }} />
                  {ALGO_LABEL[a]}
                </label>
              ))}
            </div>
            <label className="check" style={{ marginBottom: 12 }}>
              <input type="checkbox" checked={useHazard} disabled={!sim} onChange={(e) => setUseHazard(e.target.checked)} />
              Use current fire, smoke and closures from the indoor simulation {sim ? "" : "(load a plan first)"}
            </label>
            <button className="btn primary" disabled={busy || !algos.size} onClick={run}>{busy ? "Running..." : "Run on this start cell"}</button>
            {err && <div className="err">{err}</div>}
            <p className="note mt">Conservative mode: burning cells are removed from the graph, never just penalised. The hazard-aware
              variant also excludes cells the fire forecast reaches before the occupant would.</p>
          </Panel>

          {results.length > 0 && (
            <Panel title="Results" sub={lab?.engine} bodyClass="">
              <table className="t">
                <thead><tr><th>Algorithm</th><th className="n">Steps</th><th className="n">Cost</th><th className="n">Expanded</th><th className="n">Frontier</th><th className="n">ms</th><th>Exit</th></tr></thead>
                <tbody>
                  {results.map((r) => (
                    <tr key={r.algorithm} className={r.algorithm === show ? "hl" : ""} onClick={() => setShow(r.algorithm)} style={{ cursor: "pointer" }}>
                      <td><i className="sw" style={{ background: ALGO_COLOR[r.algorithm], marginRight: 8 }} />{ALGO_LABEL[r.algorithm]}</td>
                      {r.found ? <>
                        <td className="n">{r.steps}</td><td className="n">{r.cost}</td><td className="n">{r.nodesExpanded}</td>
                        <td className="n">{r.peakFrontier}</td><td className="n">{r.runtimeMs.toFixed(2)}</td><td>{r.exitId}</td>
                      </> : <td colSpan={6} style={{ color: "var(--danger)" }}>NO_VALID_ROUTE{r.algorithm === "hazard" ? " (every path meets the forecast fire front)" : ""}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
              {optimal && bfsR && optimal.found && (
                <div className="panel-b note" style={{ borderTop: "1px solid var(--line)" }}>
                  A* matched BFS on path length ({optimal.steps} vs {bfsR.steps} steps) while expanding {bfsR.nodesExpanded - optimal.nodesExpanded} fewer
                  nodes ({Math.round((1 - optimal.nodesExpanded / Math.max(1, bfsR.nodesExpanded)) * 100)}% less work), as expected from an admissible heuristic.
                </div>
              )}
            </Panel>
          )}
        </div>
      </div>

      {results.length > 0 && (
        <div className="grid-3 mt">
          <Panel title="Nodes expanded" sub="search effort"><BarChart data={results.map((r) => ({ label: short(r.algorithm), value: r.nodesExpanded, color: ALGO_COLOR[r.algorithm] }))} /></Panel>
          <Panel title="Path cost" sub="lower is better"><BarChart data={results.filter((r) => r.found).map((r) => ({ label: short(r.algorithm), value: r.cost, color: ALGO_COLOR[r.algorithm] }))} /></Panel>
          <Panel title="Runtime" sub="milliseconds"><BarChart data={results.map((r) => ({ label: short(r.algorithm), value: r.runtimeMs, color: ALGO_COLOR[r.algorithm] }))} /></Panel>
        </div>
      )}

      <Panel title="Properties" sub="b = branching factor (4), d = depth of shallowest goal, m = maximum depth" className="mt" bodyClass="">
        <table className="t">
          <thead><tr><th>Algorithm</th><th>Frontier</th><th>Complete</th><th>Optimal</th><th>Time</th><th>Space</th><th>Role in RESQ</th></tr></thead>
          <tbody>
            <tr><td>BFS</td><td>FIFO queue</td><td>Yes (finite graph)</td><td>Yes, equal step costs</td><td className="code">O(b^d)</td><td className="code">O(b^d)</td><td>Baseline shortest route</td></tr>
            <tr><td>DFS</td><td>LIFO stack</td><td>Yes with visited set</td><td>No</td><td className="code">O(b^m)</td><td className="code">O(bm)</td><td>Exploration comparison</td></tr>
            <tr><td>Greedy best-first</td><td>Priority h(n)</td><td>Yes with closed set</td><td>No</td><td className="code">O(b^m)</td><td className="code">O(b^m)</td><td>Fast heuristic guess</td></tr>
            <tr><td>A*</td><td>Priority g(n)+h(n)</td><td>Yes</td><td>Yes, admissible h</td><td className="code">O(b^d)</td><td className="code">O(b^d)</td><td>Main route planner</td></tr>
            <tr><td>A* hazard-aware</td><td>Priority g(n)+h(n)</td><td>Yes in model</td><td>Yes for its cost model</td><td className="code">O(b^d)</td><td className="code">O(b^d)</td><td>Live evacuation routing</td></tr>
          </tbody>
        </table>
      </Panel>
    </div>
  );
}

const short = (a: AlgoId) => ({ bfs: "BFS", dfs: "DFS", greedy: "Greedy", astar: "A*", hazard: "A* haz." }[a]);
