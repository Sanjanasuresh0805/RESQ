import { useEffect, useState } from "react";
import { Icon } from "./components/ui";
import { detectBackend, onBackendStatus } from "./services/api";
import { View, setState, useStore } from "./state/store";
import Indoor from "./views/Indoor";
import Knowledge from "./views/Knowledge";
import Lab from "./views/Lab";
import Outdoor from "./views/Outdoor";
import Overview from "./views/Overview";
import Reports from "./views/Reports";
import Rescue from "./views/Rescue";

const NAV: { id: View; label: string; title: string; crumb: string }[] = [
  { id: "overview", label: "Overview", title: "Overview", crumb: "Incident summary" },
  { id: "indoor", label: "Indoor evacuation", title: "Indoor evacuation", crumb: "Blueprint, hazards and exit routing" },
  { id: "outdoor", label: "Outdoor response", title: "Outdoor response", crumb: "Emergency vehicle routing" },
  { id: "lab", label: "Algorithm lab", title: "Algorithm lab", crumb: "BFS, DFS, Greedy and A* on the same plan" },
  { id: "rescue", label: "Rescue coordination", title: "Rescue coordination", crumb: "Constraint satisfaction and optimisation" },
  { id: "knowledge", label: "Knowledge base", title: "Knowledge base", crumb: "Facts, rules and inference" },
  { id: "reports", label: "Reports", title: "Reports", crumb: "Session results and export" },
];

export default function App() {
  const view = useStore((s) => s.view);
  const [backend, setBackend] = useState("unknown");
  useEffect(() => { const off = onBackendStatus(setBackend); detectBackend(); return off; }, []);
  const cur = NAV.find((n) => n.id === view)!;
  const full = view === "indoor" || view === "outdoor";

  return (
    <div className="app">
      <nav className="side">
        <div className="brand">
          <div className="brand-mark">
            <svg width="18" height="18" viewBox="0 0 32 32"><path d="M9 24V8h8a5 5 0 0 1 0 10H9m8 0 6 6" stroke="#f26b3a" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </div>
          <div><div className="brand-name">RESQ</div><div className="brand-sub">Evacuation and response</div></div>
        </div>
        <div className="nav-label">Simulate</div>
        {NAV.slice(0, 3).map((n) => <NavBtn key={n.id} n={n} active={view === n.id} />)}
        <div className="nav-label">Analyse</div>
        {NAV.slice(3).map((n) => <NavBtn key={n.id} n={n} active={view === n.id} />)}
        <div className="side-foot">
          <div className="engine">
            <span className={`dot ${backend === "online" ? "on" : backend === "offline" ? "off" : ""}`} />
            {backend === "online" ? "Python backend connected" : backend === "offline" ? "Offline: browser engine" : "Checking engine..."}
          </div>
          <div className="muted" style={{ marginTop: 6, fontSize: 11 }}>Academic simulation. Not for real emergency use.</div>
        </div>
      </nav>
      <main className="main">
        <header className="topbar">
          <h1>{cur.title}</h1>
          <span className="crumb">{cur.crumb}</span>
          <span className="spacer" />
          <span className="muted num" style={{ fontSize: 12 }}><Clock /></span>
        </header>
        <div className="content" style={full ? { overflow: "hidden" } : undefined}>
          {view === "overview" && <Overview />}
          {view === "indoor" && <Indoor />}
          {view === "outdoor" && <Outdoor />}
          {view === "lab" && <Lab />}
          {view === "rescue" && <Rescue />}
          {view === "knowledge" && <Knowledge />}
          {view === "reports" && <Reports />}
        </div>
      </main>
    </div>
  );
}

function NavBtn({ n, active }: { n: (typeof NAV)[number]; active: boolean }) {
  return (
    <button className={`nav-item ${active ? "active" : ""}`} onClick={() => setState({ view: n.id })}>
      <Icon name={n.id} size={16} />{n.label}
    </button>
  );
}

function Clock() {
  const [t, setT] = useState(new Date());
  useEffect(() => { const id = setInterval(() => setT(new Date()), 1000); return () => clearInterval(id); }, []);
  return <>{t.toLocaleDateString([], { day: "2-digit", month: "short" })} &nbsp;{t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</>;
}
