// Session report: indoor outcome, outdoor response, algorithm metrics and rescue plan.
import { useMemo } from "react";
import { LineChart } from "../components/charts";
import { Icon, Panel, fmtTime } from "../components/ui";
import { ALGO_LABEL } from "../engine/search";
import { SECONDS_PER_TICK } from "../engine/sim";
import { CITY, getState, useStore } from "../state/store";
import { download } from "./Intake";

export default function Reports() {
  const sim = useStore((s) => s.sim);
  const lab = useStore((s) => s.lab);
  const rescue = useStore((s) => s.rescue);
  const outdoor = useStore((s) => s.outdoor);
  const log = useStore((s) => s.log);
  useStore((s) => s.rev);

  const timeline = useMemo(() => {
    if (!sim) return null;
    const safe: number[] = [], inside: number[] = [], fire: number[] = [];
    sim.frames.forEach((f) => {
      let s = 0, i = 0, b = 0;
      f.agents.forEach((a) => (a.status === "safe" ? s++ : a.status !== "trapped" ? i++ : 0));
      for (const v of f.fire) if (v >= 0.2) b++;
      safe.push(s); inside.push(i); fire.push(b);
    });
    return { safe, inside, fire };
  }, [sim, sim?.frames.length]);

  const exportJson = () => {
    const s = getState();
    const data = {
      generated: new Date().toISOString(),
      note: "RESQ academic simulation. All values are synthetic.",
      indoor: s.sim && {
        plan: s.sim.bp.name, settings: s.sim.s, counts: s.sim.counts(), ticks: s.sim.tick - s.sim.alarmTick,
        seconds: s.sim.elapsedSeconds(), events: s.sim.events,
        occupants: s.sim.agents.map((a) => ({ id: a.id, room: a.room, status: a.status, exit: a.exitId, steps: a.steps, replans: a.replans, exitTick: a.exitTick })),
      },
      outdoor: { closedRoads: s.outdoor.closed, traffic: s.outdoor.traffic, greenCorridor: s.outdoor.green, units: s.outdoor.units.map((u) => ({ unit: u.unit, station: u.facility.name, etaMin: u.etaMin, km: u.distanceKm, roads: u.edges })) },
      algorithms: s.lab?.results.map((r) => ({ algorithm: ALGO_LABEL[r.algorithm], found: r.found, steps: r.steps, cost: r.cost, expanded: r.nodesExpanded, ms: r.runtimeMs })),
      rescue: s.rescue && { csp: { ...s.rescue.csp, trace: undefined }, optimisers: s.rescue.opt.map((o) => ({ method: o.method, cost: o.cost, assignment: o.assignment })) },
      log: s.log,
    };
    download(`RESQ_report_${Date.now()}.json`, URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })));
  };
  const exportCsv = () => {
    if (!sim) return;
    const rows = [["occupant", "start_room", "status", "exit", "steps", "replans", "exit_time_s"]];
    sim.agents.forEach((a) => rows.push([a.id, a.room, a.status, a.exitId ?? "", String(a.steps), String(a.replans), a.exitTick ? ((a.exitTick - sim.alarmTick) * SECONDS_PER_TICK).toFixed(1) : ""]));
    download("RESQ_occupants.csv", URL.createObjectURL(new Blob([rows.map((r) => r.join(",")).join("\n")], { type: "text/csv" })));
  };

  const c = sim?.counts();
  const exitTimes = sim?.agents.filter((a) => a.exitTick !== null).map((a) => (a.exitTick! - sim.alarmTick) * SECONDS_PER_TICK) ?? [];
  const avg = exitTimes.length ? exitTimes.reduce((s, v) => s + v, 0) / exitTimes.length : 0;

  return (
    <div className="page">
      <div className="row mb no-print">
        <button className="btn" onClick={exportJson}><Icon name="download" size={14} />Export JSON</button>
        <button className="btn" onClick={exportCsv} disabled={!sim}><Icon name="download" size={14} />Occupants CSV</button>
        <button className="btn" onClick={() => window.print()}><Icon name="print" size={14} />Print or save PDF</button>
        <span className="note" style={{ marginLeft: 8 }}>Every figure below comes from the current session and can be reproduced with the same seed.</span>
      </div>

      <div className="kpis mb" style={{ gridTemplateColumns: "repeat(5, 1fr)" }}>
        <div className="kpi"><div className="k">Evacuated</div><div className="v">{c ? `${c.safe}/${sim!.agents.length}` : "-"}</div><div className="s">{c ? `${Math.round((c.safe / sim!.agents.length) * 100)}% of occupants` : "indoor not run"}</div></div>
        <div className="kpi"><div className="k">Total evacuation time</div><div className="v">{sim?.done ? fmtTime(sim.elapsedSeconds()) : sim ? "running" : "-"}</div><div className="s">from alarm, simulated</div></div>
        <div className="kpi"><div className="k">Mean exit time</div><div className="v">{exitTimes.length ? fmtTime(avg) : "-"}</div><div className="s">per evacuated occupant</div></div>
        <div className="kpi"><div className="k">First unit on scene</div><div className="v">{outdoor.units.length ? fmtTime(Math.min(...outdoor.units.map((u) => u.etaMin)) * 60) : "-"}</div><div className="s">{outdoor.units.length} units dispatched</div></div>
        <div className="kpi"><div className="k">Route replans</div><div className="v">{sim ? sim.agents.reduce((s, a) => s + a.replans, 0) : "-"}</div><div className="s">dynamic replanning events</div></div>
      </div>

      <div className="grid-2" style={{ alignItems: "start" }}>
        <Panel title="Indoor evacuation" sub={sim?.bp.name}>
          {timeline ? <>
            <LineChart height={210} xLabel="tick (1.2 s)" yLabel="people / burning cells" series={[
              { name: "Evacuated", values: timeline.safe, color: "#3ecf8e" },
              { name: "Still inside", values: timeline.inside, color: "#5b9dff" },
              { name: "Burning cells", values: timeline.fire, color: "#f26b3a", dashed: true },
            ]} />
            <table className="t mt">
              <tbody>
                <tr><td>Detection delay</td><td className="n">{Math.round(sim!.s.detectionDelay * SECONDS_PER_TICK)} s</td><td>Fire spread rate</td><td className="n">{sim!.s.spreadP}</td></tr>
                <tr><td>Safety margin</td><td className="n">{(sim!.s.margin * SECONDS_PER_TICK).toFixed(1)} s</td><td>Seed</td><td className="n">{sim!.s.seed}</td></tr>
                <tr><td>No valid route</td><td className="n">{c!.trapped}</td><td>Scenario version</td><td className="n">v{sim!.version}</td></tr>
              </tbody>
            </table>
          </> : <div className="empty">Run the indoor simulation to populate this section.</div>}
        </Panel>

        <Panel title="Outdoor response" sub={CITY.incident.name} bodyClass="">
          <table className="t">
            <thead><tr><th>Unit</th><th>From</th><th className="n">km</th><th className="n">ETA</th></tr></thead>
            <tbody>{outdoor.units.map((u) => <tr key={u.type}><td>{u.unit}</td><td>{u.facility.name}</td><td className="n">{u.distanceKm}</td><td className="n">{u.etaMin.toFixed(1)} min</td></tr>)}</tbody>
          </table>
          <div className="panel-b note" style={{ borderTop: "1px solid var(--line)" }}>
            Traffic factor {outdoor.traffic}, {outdoor.closed.length} closed road{outdoor.closed.length === 1 ? "" : "s"}, green corridor {outdoor.green ? "on" : "off"}.
            {!outdoor.units.length && " Open the outdoor view to compute dispatch routes."}
          </div>
        </Panel>
      </div>

      <div className="grid-2 mt" style={{ alignItems: "start" }}>
        <Panel title="Search algorithm comparison" sub={lab?.engine} bodyClass="">
          {lab ? (
            <table className="t">
              <thead><tr><th>Algorithm</th><th className="n">Steps</th><th className="n">Cost</th><th className="n">Expanded</th><th className="n">ms</th></tr></thead>
              <tbody>{lab.results.map((r) => <tr key={r.algorithm}><td>{ALGO_LABEL[r.algorithm]}</td>{r.found ? <><td className="n">{r.steps}</td><td className="n">{r.cost}</td><td className="n">{r.nodesExpanded}</td><td className="n">{r.runtimeMs.toFixed(2)}</td></> : <td colSpan={4} style={{ color: "var(--danger)" }}>NO_VALID_ROUTE</td>}</tr>)}</tbody>
            </table>
          ) : <div className="empty">Run the Algorithm Lab to include a comparison.</div>}
        </Panel>
        <Panel title="Rescue allocation" sub={rescue?.engine} bodyClass="">
          {rescue ? (
            <table className="t">
              <thead><tr><th>Method</th><th className="n">Objective J</th><th className="n">ms</th></tr></thead>
              <tbody>
                <tr><td>{rescue.csp.method}</td><td className="n">{rescue.csp.cost}</td><td className="n">{rescue.csp.runtimeMs}</td></tr>
                {rescue.opt.map((o) => <tr key={o.method}><td>{o.method}</td><td className="n">{o.cost}</td><td className="n">{o.runtimeMs}</td></tr>)}
              </tbody>
            </table>
          ) : <div className="empty">Solve an allocation in Rescue coordination to include it here.</div>}
        </Panel>
      </div>

      <Panel title="Session log" className="mt" bodyClass="panel-b">
        <div className="log">
          {log.map((l, k) => <div key={k} className="log-item" style={{ gridTemplateColumns: "70px 90px 1fr" }}><span className="t">{l.at}</span><span className="muted">{l.area}</span><span>{l.text}</span></div>)}
          {!log.length && <div className="muted">Nothing recorded yet.</div>}
        </div>
      </Panel>
      <p className="note mt">RESQ is an academic decision-support simulation. Hazard behaviour, speeds, capacities and response times are synthetic assumptions and must not be used to direct people in a real emergency.</p>
    </div>
  );
}
