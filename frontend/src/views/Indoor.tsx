// Indoor evacuation: live fire/smoke simulation, hazard-aware routing, 2D and 3D views.
import { useEffect, useMemo, useRef, useState } from "react";
import Indoor3D, { CamMode } from "../components/Indoor3D";
import Plan2D, { RouteDraw } from "../components/Plan2D";
import { Icon, Seg, Slider, Switch, fmtTime } from "../components/ui";
import { SECONDS_PER_TICK } from "../engine/sim";
import { addLog, bump, getState, resetSim, setState, useStore } from "../state/store";
import Intake from "./Intake";

type Tool = "inspect" | "fire" | "block" | "origin";
type ViewMode = "2d" | "3d" | "split";

export default function Indoor() {
  const bp = useStore((s) => s.blueprint);
  if (!bp) return <Intake />;
  return <IndoorSim />;
}

function IndoorSim() {
  const sim = useStore((s) => s.sim)!;
  const rev = useStore((s) => s.rev);
  const settings = useStore((s) => s.settings);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<"1" | "2" | "4">("1");
  const [tool, setTool] = useState<Tool>("inspect");
  const [view, setView] = useState<ViewMode>("split");
  const [cam, setCam] = useState<CamMode>("orbit");
  const [selected, setSelected] = useState<number | null>(null);
  const [frameIdx, setFrameIdx] = useState<number | null>(null);
  const [ov, setOv] = useState({ forecast: true, smoke: true, routes: true, labels: true });
  const [hover, setHover] = useState<number | null>(null);
  const tickMs = { "1": 450, "2": 220, "4": 110 }[speed];
  const g = sim.g;

  // playback loop
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const s = getState().sim!;
      if (s.done) { setPlaying(false); return; }
      s.step();
      bump();
    }, tickMs);
    return () => clearInterval(id);
  }, [playing, tickMs]);

  useEffect(() => { if (sim.done) addLog("Indoor", sim.events[sim.events.length - 1]?.detail ?? "Simulation complete"); }, [sim.done]);

  // default selection: the occupant with the longest route (most interesting to follow)
  useEffect(() => {
    let best: number | null = null, bl = -1;
    sim.agents.forEach((a, k) => { if (a.status !== "trapped" && a.route.length > bl) { bl = a.route.length; best = k; } });
    setSelected(best);
    setFrameIdx(null);
  }, [sim]);

  const live = frameIdx === null;
  const frame = live ? null : sim.frames[frameIdx];
  const fire = frame ? frame.fire : sim.fire;
  const smoke = frame ? frame.smoke : sim.smoke;
  const agents = frame ? frame.agents : sim.agents.map((a) => ({ pos: a.pos, status: a.status }));
  const counts = useMemo(() => {
    const c = { waiting: 0, evacuating: 0, safe: 0, trapped: 0 };
    agents.forEach((a) => c[a.status]++);
    return c;
  }, [agents]);
  const sel = selected !== null ? sim.agents[selected] : null;
  const selRoute = live && sel && sel.status !== "safe" ? [sel.pos, ...sel.route] : [];

  const routes2d: RouteDraw[] = [];
  if (live && ov.routes) sim.agents.forEach((a, k) => {
    if (k !== selected && a.route.length && a.status !== "safe") routes2d.push({ path: [a.pos, ...a.route], color: "#c6f36b", alpha: 0.22, width: 1.5, arrows: false });
  });
  if (!live && sel) routes2d.push({ path: sel.trail.slice(0, frameIdx! + 1), color: "#7aa2f7", width: 2, dashed: true, arrows: false });
  if (selRoute.length > 1) routes2d.push({ path: selRoute, color: "#c6f36b" });

  const burning = useMemo(() => { let n = 0; for (const v of fire) if (v >= 0.2) n++; return n; }, [fire]);
  const smoky = useMemo(() => { let n = 0; for (const v of smoke) if (v >= 0.3) n++; return n; }, [smoke]);
  const area = (cells: number) => Math.round(cells * (sim.bp.cellSizeMetres ?? 1.5) ** 2);
  const elapsed = sim.elapsedSeconds(frame ? frame.tick : sim.tick);
  const total = sim.agents.length;
  const exitUse = useMemo(() => {
    const m: Record<string, number> = {};
    sim.agents.forEach((a) => { if (a.status === "safe" && a.exitId) m[a.exitId] = (m[a.exitId] ?? 0) + 1; });
    return m;
  }, [rev]);
  const replans = sim.agents.reduce((s, a) => s + a.replans, 0);

  const onCell = (i: number) => {
    if (!live) return;
    if (tool === "inspect") {
      let best = -1, bd = 3;
      sim.agents.forEach((a, k) => {
        if (a.status === "safe") return;
        const [x, y] = g.xy(a.pos), [cx, cy] = g.xy(i);
        const d = Math.abs(x - cx) + Math.abs(y - cy);
        if (d < bd) { bd = d; best = k; }
      });
      setSelected(best >= 0 ? best : null);
    } else if (tool === "fire" && g.walkable(i) && !g.isExit(i)) {
      sim.addFire(i); addLog("Indoor", `Fire added in ${g.roomName(i)}`); bump();
    } else if (tool === "block" && g.walkable(i) && !g.isExit(i)) {
      sim.toggleBlock(i); bump();
    } else if (tool === "origin" && g.walkable(i) && !g.isExit(i)) {
      const bpNew = { ...sim.bp, fireOrigin: g.xy(i) };
      setState({ blueprint: bpNew });
      resetSimWith(bpNew);
      setPlaying(false);
    }
  };

  const resetSimWith = (bpNew = sim.bp) => {
    setState({ blueprint: bpNew });
    resetSim();
  };

  const plan = (
    <Plan2D grid={g} fire={fire} smoke={ov.smoke ? smoke : undefined} eta={ov.forecast && live ? sim.eta : undefined}
      etaHorizon={30} agents={agents} selected={selected} routes={routes2d} blocked={sim.blocked} available={sim.available}
      labels={ov.labels} onCell={onCell} onHover={setHover}
      cursor={tool === "inspect" ? "pointer" : "crosshair"} />
  );
  const three = (
    <Indoor3D grid={g} fire={fire} smoke={ov.smoke ? smoke : new Float32Array(fire.length)} agents={agents}
      route={selRoute} allRoutes={live && ov.routes ? sim.agents.filter((a, k) => k !== selected && a.status !== "safe" && a.route.length).map((a) => [a.pos, ...a.route]) : []}
      available={sim.available} blocked={sim.blocked} selected={selected} mode={cam} labels={ov.labels} tickMs={tickMs}
      onSelect={setSelected} />
  );

  return (
    <div className="sim-layout">
      {/* ------------------------------------------------ left: scenario */}
      <aside className="sim-left">
        <div className="section">
          <h4>Plan</h4>
          <div style={{ fontWeight: 600 }}>{sim.bp.name}</div>
          <div className="muted" style={{ fontSize: 12 }}>{g.W} x {g.H} cells, {(sim.bp.cellSizeMetres ?? 1.5)} m grid, {total} occupants</div>
          <button className="btn sm mt" onClick={() => { setPlaying(false); setState({ blueprint: null, sim: null }); }}>Change blueprint</button>
        </div>
        <div className="section">
          <h4>Tools</h4>
          <div className="tools">
            {([["inspect", "person", "Inspect"], ["fire", "fire", "Add fire"], ["block", "block", "Block passage"], ["origin", "target", "Move origin"]] as const).map(([id, ic, lb]) => (
              <button key={id} className={`tool ${tool === id ? "on" : ""}`} onClick={() => setTool(id)}><Icon name={ic} size={14} />{lb}</button>
            ))}
          </div>
          <p className="note" style={{ marginTop: 8 }}>
            {tool === "inspect" && "Click an occupant to see their route. In 3D, click a figure."}
            {tool === "fire" && "Click the plan to report a new fire. Affected routes are replanned at once."}
            {tool === "block" && "Click a cell to block or reopen a passage (debris, locked door)."}
            {tool === "origin" && "Click to move the fire origin. The scenario restarts."}
          </p>
        </div>
        <div className="section">
          <h4>Exits <span className="muted" style={{ textTransform: "none", letterSpacing: 0 }}>{sim.available.size}/{g.exits.length} open</span></h4>
          {g.exits.map((e) => (
            <div className="exit-row" key={e.id}>
              <span className="sw" style={{ background: sim.available.has(e.id) ? "var(--safe)" : "var(--danger)", width: 8, height: 8, borderRadius: 2 }} />
              <div className="name"><div>{e.id} &middot; {e.name}</div><div>{exitUse[e.id] ?? 0} evacuated, capacity {e.capacity ?? 3}/tick</div></div>
              <Switch checked={sim.available.has(e.id)} onChange={() => { sim.toggleExit(e.id); bump(); }} />
            </div>
          ))}
        </div>
        <div className="section">
          <h4>Scenario parameters</h4>
          <Slider label="Detection delay" value={settings.detectionDelay} min={0} max={40} fmt={(v) => `${Math.round(v * SECONDS_PER_TICK)} s`}
            onChange={(v) => { setPlaying(false); resetSim({ detectionDelay: v }); }} />
          <Slider label="Fire spread rate" value={settings.spreadP} min={0.06} max={0.35} step={0.01} fmt={(v) => v.toFixed(2)}
            onChange={(v) => { setPlaying(false); resetSim({ spreadP: v }); }} />
          <Slider label="Occupant reaction time" value={settings.maxPremove} min={0} max={30} fmt={(v) => `up to ${Math.round(v * SECONDS_PER_TICK)} s`}
            onChange={(v) => { setPlaying(false); resetSim({ maxPremove: v }); }} />
          <Slider label="Safety margin vs fire front" value={settings.margin} min={0} max={8} fmt={(v) => `${(v * SECONDS_PER_TICK).toFixed(1)} s`}
            onChange={(v) => { setPlaying(false); resetSim({ margin: v }); }} />
          <div className="toggle-row" style={{ marginBottom: 10 }}>
            <span className="dim" style={{ fontSize: 12 }}>Scripted demo events</span>
            <Switch checked={settings.script} onChange={(v) => { setPlaying(false); resetSim({ script: v }); }} />
          </div>
          {settings.script && sim.script.length > 0 && (
            <div className="note" style={{ marginBottom: 12 }}>
              {sim.script.map((e, k) => (
                <div key={k} style={{ color: sim.scriptDone.has(k) ? "var(--text-2)" : undefined }}>
                  <span className="num">+{Math.round(e.at * SECONDS_PER_TICK)}s</span> {e.label}{sim.scriptDone.has(k) ? " (done)" : ""}
                </div>
              ))}
            </div>
          )}
          <Slider label="Random seed" value={settings.seed} min={1} max={99} onChange={(v) => { setPlaying(false); resetSim({ seed: v }); }} />
          <p className="note">All values are simulation assumptions, not real-world guidance.</p>
        </div>
      </aside>

      {/* ------------------------------------------------ centre: stage */}
      <section className="sim-center">
        <div className="toolbar">
          <button className={`btn ${playing ? "" : "primary"}`} onClick={() => { setFrameIdx(null); setPlaying(!playing); }} disabled={sim.done && live}>
            <Icon name={playing ? "pause" : "play"} size={13} />{playing ? "Pause" : sim.tick > sim.alarmTick ? "Resume" : "Start evacuation"}
          </button>
          <button className="btn icon" title="Step one tick" onClick={() => { setFrameIdx(null); sim.step(); bump(); }} disabled={sim.done}><Icon name="step" size={13} /></button>
          <button className="btn icon" title="Reset" onClick={() => { setPlaying(false); resetSim(); }}><Icon name="reset" size={14} /></button>
          <Seg value={speed} onChange={setSpeed} options={[{ id: "1", label: "1x" }, { id: "2", label: "2x" }, { id: "4", label: "4x" }]} />
          <span className="sep" />
          <Seg value={view} onChange={setView} options={[{ id: "2d", label: "2D plan" }, { id: "3d", label: "3D interior" }, { id: "split", label: "Split" }]} />
          {view !== "2d" && <Seg value={cam} onChange={setCam} options={[{ id: "orbit", label: "Orbit" }, { id: "top", label: "Top" }, { id: "follow", label: "Follow occupant" }]} />}
          <span style={{ flex: 1 }} />
          <div className="row" style={{ gap: 12 }}>
            {(["forecast", "smoke", "routes", "labels"] as const).map((k) => (
              <label key={k} className="check"><input type="checkbox" checked={ov[k]} onChange={(e) => setOv({ ...ov, [k]: e.target.checked })} />
                {{ forecast: "Fire forecast", smoke: "Smoke", routes: "All routes", labels: "Labels" }[k]}</label>
            ))}
          </div>
        </div>
        <div className="stage">
          {view === "2d" && plan}
          {view === "3d" && three}
          {view === "split" && <div className="split"><div>{plan}</div><div>{three}</div></div>}
          <div className="hud">
            <span className="chip"><span className="num">T+{fmtTime(elapsed)}</span></span>
            {!live && <span className="chip warn">Replay: tick {frame?.tick}</span>}
            {hover !== null && <span className="chip">{g.roomName(hover)}{fire[hover] >= 0.2 ? " / burning" : smoke[hover] > 0.3 ? ` / smoke ${(smoke[hover] * 100).toFixed(0)}%` : ""}{live && Number.isFinite(sim.eta[hover]) && fire[hover] < 0.2 ? ` / fire in ~${Math.round(sim.eta[hover] * SECONDS_PER_TICK)} s` : ""}</span>}
          </div>
        </div>
        <div className="timeline">
          <span className="muted" style={{ fontSize: 11.5 }}>Timeline</span>
          <input type="range" min={0} max={Math.max(0, sim.frames.length - 1)} value={frameIdx ?? sim.frames.length - 1}
            onChange={(e) => { setPlaying(false); const v = +e.target.value; setFrameIdx(v >= sim.frames.length - 1 ? null : v); }} />
          <span className="num muted" style={{ fontSize: 11.5, width: 90, textAlign: "right" }}>{frameIdx ?? sim.frames.length - 1} / {sim.frames.length - 1}</span>
          {!live && <button className="btn sm" onClick={() => setFrameIdx(null)}>Back to live</button>}
          <span className="legend" style={{ marginLeft: 10 }}>
            <span><i className="sw" style={{ background: "#f26b3a" }} />Fire</span>
            <span><i className="sw" style={{ background: "rgba(242,184,75,0.45)" }} />Forecast</span>
            <span><i className="sw" style={{ background: "#8a929c" }} />Smoke</span>
            <span><i className="sw" style={{ background: "#c6f36b" }} />Route</span>
            <span><i className="sw" style={{ background: "#3ecf8e" }} />Exit</span>
          </span>
        </div>
      </section>

      {/* ------------------------------------------------ right: status */}
      <aside className="sim-right">
        <div className="section">
          <h4>Evacuation status {sim.done && <span className="chip safe">Complete</span>}</h4>
          <div className="row" style={{ alignItems: "baseline", gap: 6 }}>
            <span className="num" style={{ fontSize: 28 }}>{counts.safe}</span>
            <span className="muted">of {total} evacuated</span>
          </div>
          <div className="bar" style={{ margin: "8px 0 12px", display: "flex" }}>
            <i style={{ width: `${(counts.safe / total) * 100}%`, background: "var(--safe)", borderRadius: 0 }} />
            <i style={{ width: `${(counts.evacuating / total) * 100}%`, background: "var(--person)", borderRadius: 0 }} />
            <i style={{ width: `${(counts.waiting / total) * 100}%`, background: "#9dbbff", borderRadius: 0 }} />
            <i style={{ width: `${(counts.trapped / total) * 100}%`, background: "var(--danger)", borderRadius: 0 }} />
          </div>
          <div className="stat-grid">
            <div><div className="k">Moving</div><div className="v">{counts.evacuating}</div></div>
            <div><div className="k">Not yet moving</div><div className="v">{counts.waiting}</div></div>
            <div><div className="k">No valid route</div><div className="v" style={{ color: counts.trapped ? "var(--danger)" : undefined }}>{counts.trapped}</div></div>
            <div><div className="k">Replans</div><div className="v">{replans}</div></div>
            <div><div className="k">Fire area</div><div className="v">{area(burning)} m&sup2;</div></div>
            <div><div className="k">Smoke area</div><div className="v">{area(smoky)} m&sup2;</div></div>
          </div>
          <p className="note" style={{ marginTop: 10 }}>Scenario version v{sim.version}. Routes are recomputed whenever a change makes them unsafe.</p>
        </div>

        <div className="section">
          <h4>Selected occupant</h4>
          {sel ? (
            <>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <div><div style={{ fontWeight: 600 }}>{sel.id}</div><div className="muted" style={{ fontSize: 12 }}>Started in {sel.room}</div></div>
                <span className={`chip ${sel.status === "safe" ? "safe" : sel.status === "trapped" ? "danger" : "accent"}`}>
                  {{ waiting: "Reacting", evacuating: "Evacuating", safe: "Safe", trapped: "No valid route" }[sel.status]}</span>
              </div>
              <div className="stat-grid mt">
                <div><div className="k">Target exit</div><div className="v" style={{ fontSize: 14 }}>{sel.exitId ? `${sel.exitId}` : "-"}</div></div>
                <div><div className="k">Steps left</div><div className="v">{sel.route.length}</div></div>
                <div><div className="k">Time to exit</div><div className="v">{sel.status === "safe" ? "-" : `${Math.round((sel.route.length + Math.max(0, sel.delay)) * SECONDS_PER_TICK)} s`}</div></div>
                <div><div className="k">Reroutes</div><div className="v">{sel.replans}</div></div>
              </div>
              <div className="row mt">
                <button className="btn sm" onClick={() => { setCam("follow"); if (view === "2d") setView("split"); }}><Icon name="follow" size={13} />Follow in 3D</button>
                <button className="btn sm ghost" onClick={() => setSelected(null)}>Clear</button>
              </div>
            </>
          ) : <div className="muted">Use Inspect and click an occupant.</div>}
        </div>

        <div className="section">
          <h4>Exit usage</h4>
          {g.exits.map((e) => (
            <div key={e.id} style={{ marginBottom: 8 }}>
              <div className="row" style={{ justifyContent: "space-between", fontSize: 12 }}><span className="dim">{e.id} {e.name}</span><span className="num">{exitUse[e.id] ?? 0}</span></div>
              <div className="bar" style={{ marginTop: 4 }}><i style={{ width: `${((exitUse[e.id] ?? 0) / total) * 100}%`, background: sim.available.has(e.id) ? "var(--safe)" : "var(--danger)" }} /></div>
            </div>
          ))}
        </div>

        <div className="section">
          <h4>Event log <span className="muted" style={{ textTransform: "none", letterSpacing: 0 }}>{sim.events.length}</span></h4>
          <div className="log">
            {sim.events.slice(-40).reverse().map((e, k) => (
              <div className="log-item" key={k}>
                <span className="t">{fmtTime((e.tick - sim.alarmTick) * SECONDS_PER_TICK)}</span>
                <span><span className={`tag ${e.type}`}>{e.type.replace(/_/g, " ")}</span>{e.detail}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="section">
          <button className="btn w-full" onClick={() => setState({ view: "outdoor" })}>Open outdoor response view</button>
        </div>
      </aside>
    </div>
  );
}
