// Outdoor response: routes fire, ambulance and police units to the affected building.
import { useEffect, useMemo, useRef, useState } from "react";
import City3D, { MapView, UNIT_COLOR, congColor } from "../components/City3D";
import { Icon, Seg, Switch, fmtTime } from "../components/ui";
import { RoadNetwork } from "../engine/roads";
import { CITY, addLog, setState, useStore } from "../state/store";

const PLAYBACK = 15; // simulated seconds per real second
const CONTACTS = [
  { no: "112", name: "National Emergency Number", sub: "Police, fire and ambulance" },
  { no: "101", name: "Fire and Rescue Services", sub: "Fire control room" },
  { no: "108", name: "Emergency Ambulance", sub: "Medical response" },
  { no: "100", name: "Police Control Room", sub: "Traffic and cordon" },
  { no: "1077", name: "District Disaster Control", sub: "Coordination and relief" },
];
const BADGE: Record<string, string> = { fire: "FIRE", hospital: "AMB", police: "POL" };
const TRAFFIC = { low: 0.55, normal: 1, peak: 1.5 } as const;

export default function Outdoor() {
  const net = useMemo(() => new RoadNetwork(CITY), []);
  const outdoor = useStore((s) => s.outdoor);
  const sim = useStore((s) => s.sim);
  useStore((s) => s.rev);
  const [view, setView] = useState<MapView>("tilt");
  const [follow, setFollow] = useState<string | null>(null);
  const [trafficLayer, setTrafficLayer] = useState(true);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [simSec, setSimSec] = useState(0);
  const [running, setRunning] = useState(true);
  const [alarmAt] = useState(() => new Date());
  const last = useRef(performance.now());
  const trafficKey = (Object.keys(TRAFFIC) as (keyof typeof TRAFFIC)[]).find((k) => TRAFFIC[k] === outdoor.traffic) ?? "normal";
  const closed = useMemo(() => new Set(outdoor.closed), [outdoor.closed]);

  // routing (A*) whenever conditions change
  useEffect(() => {
    const units = net.dispatch(closed, outdoor.traffic, outdoor.green);
    setState((s) => ({ outdoor: { ...s.outdoor, units } }));
  }, [closed, outdoor.traffic, outdoor.green]);

  // simulated response clock
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const now = performance.now();
      if (running) setSimSec((s) => s + ((now - last.current) / 1000) * PLAYBACK);
      last.current = now;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  const progress = Object.fromEntries(outdoor.units.map((u) => [u.type, simSec / 60 / u.etaMin]));
  const hospitals = useMemo(() => CITY.facilities.filter((f) => f.type === "hospital").map((f) => ({
    f, r: net.route(CITY.incident.accessNode, f.node, closed, outdoor.traffic),
  })).sort((a, b) => a.r.etaMin - b.r.etaMin), [closed, outdoor.traffic]);

  const toggleRoad = (id: string) => {
    const road = net.edge.get(id)!;
    const next = closed.has(id) ? outdoor.closed.filter((x) => x !== id) : [...outdoor.closed, id];
    setState((s) => ({ outdoor: { ...s.outdoor, closed: next } }));
    addLog("Outdoor", `${road.name} ${closed.has(id) ? "reopened" : "closed"}; routes recomputed`);
  };
  const redispatch = () => { setSimSec(0); setRunning(true); addLog("Outdoor", "Units dispatched"); };

  const counts = sim?.counts();
  const first = [...outdoor.units].sort((a, b) => a.etaMin - b.etaMin)[0];
  const fireUnit = outdoor.units.find((u) => u.type === "fire");
  const saved = outdoor.units.reduce((s, u) => s + (u.baselineEta ? u.baselineEta - u.etaMin : 0), 0);
  const nodes = outdoor.units.reduce((s, u) => s + u.expanded, 0);
  const runtime = outdoor.units.reduce((s, u) => s + u.runtimeMs, 0);

  return (
    <div className="out-layout">
      <section className="sim-center">
        <div className="toolbar">
          <button className="btn primary" onClick={redispatch}><Icon name="play" size={12} />Dispatch units</button>
          <button className="btn" onClick={() => setRunning(!running)}>{running ? "Pause clock" : "Resume clock"}</button>
          <span className="sep" />
          <span className="muted" style={{ fontSize: 12 }}>Traffic</span>
          <Seg value={trafficKey} onChange={(k) => setState((s) => ({ outdoor: { ...s.outdoor, traffic: TRAFFIC[k] } }))}
            options={[{ id: "low", label: "Off-peak" }, { id: "normal", label: "Normal" }, { id: "peak", label: "Peak hour" }]} />
          <span className="sep" />
          <label className="check" title="Pre-empt traffic signals along the chosen route">
            <Switch checked={outdoor.green} onChange={(v) => { setState((s) => ({ outdoor: { ...s.outdoor, green: v } })); addLog("Outdoor", `Green corridor ${v ? "on" : "off"}`); }} />
            Green corridor
          </label>
          <label className="check"><Switch checked={trafficLayer} onChange={setTrafficLayer} />Traffic layer</label>
          <span style={{ flex: 1 }} />
          {outdoor.closed.length > 0 && <button className="btn sm danger" onClick={() => setState((s) => ({ outdoor: { ...s.outdoor, closed: [] } }))}>Reopen {outdoor.closed.length} road{outdoor.closed.length > 1 ? "s" : ""}</button>}
        </div>
        <div className="stage">
          <City3D city={CITY} units={outdoor.units} closed={closed} traffic={outdoor.traffic} trafficLayer={trafficLayer}
            view={view} follow={follow} progress={progress} onRoadClick={toggleRoad} onHover={setTip} />
          <div className="hud">
            <span className="chip"><span className="num">Response clock {fmtTime(simSec)}</span></span>
            <span className="chip">Playback {PLAYBACK}x</span>
            {first && <span className="chip safe">First on scene in {fmtTime(first.etaMin * 60)}</span>}
          </div>
          <div className="map-controls">
            <div className="seg">
              {(["tilt", "top", "side"] as MapView[]).map((v) => (
                <button key={v} className={view === v && !follow ? "on" : ""} onClick={() => { setFollow(null); setView(v); }}>
                  {{ tilt: "3D view", top: "Top view", side: "Side view" }[v]}</button>
              ))}
            </div>
            <div className="seg">
              {outdoor.units.map((u) => (
                <button key={u.type} className={follow === u.type ? "on" : ""} onClick={() => setFollow(follow === u.type ? null : u.type)}>
                  Follow {BADGE[u.type].toLowerCase()}</button>
              ))}
            </div>
          </div>
          <div className="map-legend">
            <div className="label">Route traffic</div>
            <div className="legend" style={{ marginBottom: 8 }}>
              <span><i className="sw" style={{ background: congColor(0.1) }} />Clear</span>
              <span><i className="sw" style={{ background: congColor(0.5) }} />Slow</span>
              <span><i className="sw" style={{ background: congColor(0.8) }} />Heavy</span>
            </div>
            <div className="legend">
              <span><i className="sw" style={{ background: UNIT_COLOR.fire }} />Fire</span>
              <span><i className="sw" style={{ background: UNIT_COLOR.hospital }} />Ambulance</span>
              <span><i className="sw" style={{ background: UNIT_COLOR.police }} />Police</span>
            </div>
            <div className="note" style={{ marginTop: 8 }}>Click a road to close or reopen it. Drag to rotate, right-drag to pan, scroll to zoom.</div>
          </div>
          {tip && <div className="map-tip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>}
        </div>
      </section>

      <aside className="sim-right">
        <div className="incident-head">
          <div className="tag"><span className="pulse" />Active incident &middot; {CITY.incident.type}</div>
          <h2>{CITY.incident.name}</h2>
          <div className="muted" style={{ fontSize: 12 }}>{CITY.incident.address}</div>
          <div className="row wrap" style={{ marginTop: 10, gap: 6 }}>
            <span className="chip">{CITY.incident.floors} floors</span>
            <span className="chip danger">Fire on floor {CITY.incident.affectedFloor}</span>
            <span className="chip">Alarm {alarmAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
          </div>
        </div>

        <div className="section">
          <h4>People inside (from indoor model)</h4>
          {counts ? (
            <div className="stat-grid" style={{ gridTemplateColumns: "repeat(3,1fr)" }}>
              <div><div className="k">Evacuated</div><div className="v" style={{ color: "var(--safe)" }}>{counts.safe}</div></div>
              <div><div className="k">Inside</div><div className="v">{counts.evacuating + counts.waiting}</div></div>
              <div><div className="k">Need rescue</div><div className="v" style={{ color: counts.trapped ? "var(--danger)" : undefined }}>{counts.trapped}</div></div>
            </div>
          ) : (
            <div className="note">Run the indoor simulation to link occupant numbers here.
              <button className="btn sm" style={{ marginLeft: 6 }} onClick={() => setState({ view: "indoor" })}>Open indoor</button></div>
          )}
        </div>

        <div className="section">
          <h4>Dispatched units {outdoor.green && saved > 0.05 && <span className="chip safe">Green corridor saves {fmtTime(saved * 60)}</span>}</h4>
          {outdoor.units.map((u) => {
            const p = Math.min(1, progress[u.type] ?? 0);
            const remain = Math.max(0, u.etaMin * 60 - simSec);
            const via = [...new Set(u.edges.map((e) => net.edge.get(e)!.name))];
            return (
              <div className="unit" key={u.type}>
                <div className="unit-top">
                  <div className="unit-badge" style={{ background: UNIT_COLOR[u.type] }}>{BADGE[u.type]}</div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{u.unit}</div>
                    <div className="muted" style={{ fontSize: 11.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{u.facility.name}</div>
                  </div>
                  <div className="eta">
                    <div className="v">{p >= 1 ? "On scene" : fmtTime(remain)}</div>
                    <div className="s">{u.distanceKm} km &middot; ETA {u.etaMin.toFixed(1)} min</div>
                  </div>
                </div>
                <div className="bar" style={{ marginTop: 8 }}><i style={{ width: `${p * 100}%`, background: UNIT_COLOR[u.type] }} /></div>
                <div className="note" style={{ marginTop: 6 }}>Via {via.slice(0, 3).join(", ")}{via.length > 3 ? ` +${via.length - 3}` : ""}</div>
                {u.alternatives.length > 0 && <div className="note">Next best: {u.alternatives[0].facility} ({u.alternatives[0].etaMin.toFixed(1)} min)</div>}
              </div>
            );
          })}
          {!outdoor.units.length && <div className="err">No unit can reach the incident with the current closures.</div>}
          {fireUnit && (
            <div className="note mt">Response target 8:00 for the first fire unit:
              <b style={{ color: fireUnit.etaMin <= 8 ? "var(--safe)" : "var(--warn)" }}> {fireUnit.etaMin <= 8 ? "within target" : "over target"}</b></div>
          )}
        </div>

        <div className="section">
          <h4>Emergency contacts</h4>
          {CONTACTS.map((c) => (
            <div className="contact" key={c.no}>
              <Icon name="phone" size={14} color="#7c8696" />
              <div className="nm"><div>{c.name}</div><div>{c.sub}</div></div>
              <span className="no">{c.no}</span>
            </div>
          ))}
        </div>

        <div className="section">
          <h4>Receiving hospitals</h4>
          {hospitals.map(({ f, r }) => (
            <div className="contact" key={f.id}>
              <span className="sw" style={{ background: UNIT_COLOR.hospital }} />
              <div className="nm"><div>{f.name}</div><div>{f.phone}</div></div>
              <span className="no" style={{ fontSize: 12.5 }}>{r.found ? `${r.etaMin.toFixed(1)} min` : "no route"}</span>
            </div>
          ))}
        </div>

        <div className="section">
          <h4>Routing engine</h4>
          <div className="stat-grid">
            <div><div className="k">Algorithm</div><div className="v" style={{ fontSize: 14 }}>A* (time)</div></div>
            <div><div className="k">Nodes expanded</div><div className="v">{nodes}</div></div>
            <div><div className="k">Closed roads</div><div className="v">{outdoor.closed.length}</div></div>
            <div><div className="k">Compute time</div><div className="v">{runtime.toFixed(2)} ms</div></div>
          </div>
          <p className="note" style={{ marginTop: 8 }}>
            Edge cost is travel time from length, speed limit and congestion. The heuristic is straight-line distance at the
            highest speed limit, so it never overestimates and A* returns the fastest route in the model.
          </p>
          <p className="note">Simulated district and numbers. Facility phone numbers are fictional.</p>
        </div>
      </aside>
    </div>
  );
}
