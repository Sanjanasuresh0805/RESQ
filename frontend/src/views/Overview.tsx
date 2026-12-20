// Overview dashboard and entry point to both simulations.
import { useMemo } from "react";
import Plan2D from "../components/Plan2D";
import { Panel, fmtTime } from "../components/ui";
import { Grid } from "../engine/grid";
import { SECONDS_PER_TICK } from "../engine/sim";
import { CITY, SAMPLE_BLUEPRINT, View, loadBlueprint, setState, useStore } from "../state/store";

export default function Overview() {
  const sim = useStore((s) => s.sim);
  const outdoor = useStore((s) => s.outdoor);
  const log = useStore((s) => s.log);
  useStore((s) => s.rev);
  const bp = sim?.bp ?? SAMPLE_BLUEPRINT;
  const grid = useMemo(() => sim?.g ?? new Grid(SAMPLE_BLUEPRINT), [sim]);
  const go = (v: View) => setState({ view: v });
  const c = sim?.counts();
  const burning = sim ? sim.countBurning() : 0;

  return (
    <div className="page">
      <div className="kpis mb" style={{ gridTemplateColumns: "repeat(5, 1fr)" }}>
        <div className="kpi"><div className="k">Occupants modelled</div><div className="v">{bp.occupants.length}</div><div className="s">{bp.name.split(" - ")[0]}</div></div>
        <div className="kpi"><div className="k">Exits open</div><div className="v">{sim ? sim.available.size : bp.exits.length}/{bp.exits.length}</div><div className="s">capacity {bp.exits.reduce((s, e) => s + (e.capacity ?? 3), 0)} people per tick</div></div>
        <div className="kpi"><div className="k">Active fire cells</div><div className="v" style={{ color: burning ? "var(--fire)" : undefined }}>{burning}</div><div className="s">{sim ? `${Math.round(burning * 2.25)} m\u00B2 burning` : "no incident running"}</div></div>
        <div className="kpi"><div className="k">Evacuated</div><div className="v">{c ? c.safe : 0}</div><div className="s">{c ? `${c.trapped} without a valid route` : "start the indoor simulation"}</div></div>
        <div className="kpi"><div className="k">Response units</div><div className="v">{CITY.facilities.length}</div><div className="s">{outdoor.units.length ? `${outdoor.units.length} dispatched` : "fire, medical, police"}</div></div>
      </div>

      <div className="grid-2" style={{ alignItems: "stretch" }}>
        <div className="panel launch" onClick={() => { if (!sim) loadBlueprint(structuredClone(SAMPLE_BLUEPRINT)); go("indoor"); }}>
          <div className="preview" style={{ position: "relative" }}>
            <Plan2D grid={grid} fire={sim?.fire} smoke={sim?.smoke} labels={false} padding={10}
              agents={sim ? sim.agents.map((a) => ({ pos: a.pos, status: a.status })) : bp.occupants.map((o) => ({ pos: grid.idx(o.pos[0], o.pos[1]), status: "waiting" as const }))}
              markers={sim ? [] : [{ cell: grid.idx(...bp.fireOrigin), label: "", color: "#f26b3a" }]} />
          </div>
          <div className="h">Indoor evacuation</div>
          <div className="d">Load a blueprint, start a fire and watch smoke spread. Hazard-aware A* keeps every occupant ahead of the forecast fire front, replanning when exits close or passages are blocked. Includes a 3D walkthrough.</div>
          <div className="go">{sim ? `Resume at T+${fmtTime(sim.elapsedSeconds())}` : "Open with the sample blueprint"}</div>
        </div>
        <div className="panel launch" onClick={() => go("outdoor")}>
          <div className="preview" style={{ position: "relative", background: "#0a0d12" }}>
            <CityThumb />
          </div>
          <div className="h">Outdoor response</div>
          <div className="d">A 3D district map of the affected building. Fire engines, ambulances and police are routed with time-based A* through live traffic. Close roads, switch on a green corridor and see the ETA change.</div>
          <div className="go">{outdoor.units.length ? `First unit ETA ${Math.min(...outdoor.units.map((u) => u.etaMin)).toFixed(1)} min` : "Open the district map"}</div>
        </div>
      </div>

      <div className="grid-3 mt">
        <Panel title="Classical AI in this build">
          <table className="t"><tbody>
            <tr><td>Search</td><td className="dim">BFS, DFS, Greedy, A*, hazard-aware A*</td></tr>
            <tr><td>Agents</td><td className="dim">Evacuation, monitoring, rescue (PEAS)</td></tr>
            <tr><td>Knowledge</td><td className="dim">Forward and backward chaining</td></tr>
            <tr><td>CSP</td><td className="dim">Backtracking, MRV, forward checking</td></tr>
            <tr><td>Optimisation</td><td className="dim">Hill climbing, annealing, genetic</td></tr>
          </tbody></table>
        </Panel>
        <Panel title="Recent activity" bodyClass="panel-b">
          <div className="log">
            {(sim ? sim.events.slice(-6).reverse().map((e, k) => (
              <div className="log-item" key={k}><span className="t">{fmtTime((e.tick - sim.alarmTick) * SECONDS_PER_TICK)}</span><span><span className={`tag ${e.type}`}>{e.type.replace(/_/g, " ")}</span>{e.detail}</span></div>
            )) : log.slice(0, 6).map((l, k) => <div className="log-item" key={k}><span className="t">{l.at.slice(0, 5)}</span><span>{l.text}</span></div>))}
            {!sim && !log.length && <div className="muted">No activity yet.</div>}
          </div>
        </Panel>
        <Panel title="Scope">
          <p className="note" style={{ marginTop: 0 }}>
            RESQ is an academic simulation and decision-support prototype. Fire spread, smoke, walking speed, exit capacity and traffic are
            synthetic, configurable assumptions. It does not connect to sensors or emergency services and must not be used to direct people in a real incident.
          </p>
          <div className="row wrap" style={{ gap: 6 }}>
            <button className="btn sm" onClick={() => go("lab")}>Algorithm lab</button>
            <button className="btn sm" onClick={() => go("rescue")}>Rescue planning</button>
            <button className="btn sm" onClick={() => go("knowledge")}>Knowledge base</button>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function CityThumb() {
  const xs = CITY.nodes.map((n) => n.x), zs = CITY.nodes.map((n) => n.z);
  const minX = Math.min(...xs) - 40, maxX = Math.max(...xs) + 40, minZ = Math.min(...zs) - 30, maxZ = Math.max(...zs) + 30;
  const pos = new Map(CITY.nodes.map((n) => [n.id, n]));
  return (
    <svg viewBox={`${minX} ${minZ} ${maxX - minX} ${maxZ - minZ}`} width="100%" height="100%" preserveAspectRatio="xMidYMid meet">
      {CITY.buildings.map((b) => <rect key={b.id} x={b.x - b.w / 2} y={b.z - b.d / 2} width={b.w} height={b.d}
        fill={b.kind === "incident" ? "#ef5a4c" : b.kind === "park" ? "#173024" : "#253041"} opacity={b.kind === "generic" ? 0.5 + Math.min(0.5, b.h / 120) : 1} />)}
      {CITY.edges.map((e) => { const a = pos.get(e.a)!, b = pos.get(e.b)!; return <line key={e.id} x1={a.x} y1={a.z} x2={b.x} y2={b.z} stroke="#2c3542" strokeWidth={e.kind === "arterial" ? 9 : 6} />; })}
      {CITY.facilities.map((f) => { const n = pos.get(f.node)!; return <circle key={f.id} cx={n.x} cy={n.z} r={10} fill={{ fire: "#f26b3a", hospital: "#5b9dff", police: "#a78bfa" }[f.type]} />; })}
    </svg>
  );
}
