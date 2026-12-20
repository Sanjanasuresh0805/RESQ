// Knowledge base: facts from the live scenario, rules, forward and backward chaining.
import { useMemo, useState } from "react";
import { Panel } from "../components/ui";
import { factsFromState } from "../engine/blueprint";
import { Grid } from "../engine/grid";
import { DEFAULT_RULES, KnowledgeBase, Proof, TraceStep, fmt, parseAtom, parseRule } from "../engine/kb";
import { backendOnline, post } from "../services/api";
import { SAMPLE_BLUEPRINT, addLog, useStore } from "../state/store";

export default function Knowledge() {
  const bp = useStore((s) => s.blueprint) ?? SAMPLE_BLUEPRINT;
  const sim = useStore((s) => s.sim);
  useStore((s) => s.rev);
  const grid = useMemo(() => (sim ? sim.g : new Grid(bp)), [bp, sim]);
  const scenarioFacts = useMemo(() => {
    if (sim) return factsFromState(grid, sim.fire, sim.smoke, sim.agents.filter((a) => a.status !== "safe").map((a) => a.pos), sim.available, sim.blocked);
    const fire = new Float32Array(grid.W * grid.H); fire[grid.idx(...bp.fireOrigin)] = 1;
    return factsFromState(grid, fire, new Float32Array(fire.length), bp.occupants.map((o) => grid.idx(o.pos[0], o.pos[1])), new Set(bp.exits.map((e) => e.id)), new Set());
  }, [sim, sim?.tick, sim?.version, grid]);

  const [extraFacts, setExtraFacts] = useState("Blocked(STORE)");
  const [rulesText, setRulesText] = useState(DEFAULT_RULES.map(([, t]) => t).join("\n"));
  const [query, setQuery] = useState("CandidateExit(E2)");
  const [trace, setTrace] = useState<TraceStep[]>([]);
  const [derived, setDerived] = useState<{ fact: string; source: string; premises?: string[] }[]>([]);
  const [proof, setProof] = useState<Proof | null>(null);
  const [engine, setEngine] = useState("");
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState("");

  const facts = [...scenarioFacts.map(fmt), ...extraFacts.split("\n").map((s) => s.trim()).filter(Boolean)];
  const rules = rulesText.split("\n").map((s) => s.trim()).filter(Boolean);

  const run = async (withQuery = true) => {
    setErr("");
    try {
      if (backendOnline()) {
        const r = await post<any>("/reasoning/query", { facts, rules, query: withQuery ? query : null });
        setTrace(r.trace); setDerived(r.derived); setProof(r.proof); setEngine("Python backend");
      } else {
        const kb = new KnowledgeBase(rules.map((t, i) => parseRule(`R${i + 1}`, t)));
        facts.forEach((f) => kb.tell(parseAtom(f)));
        const p = withQuery ? kb.backwardChain(parseAtom(query)) : null;
        const tr = kb.forwardChain();
        setTrace(tr); setProof(p); setEngine("Browser engine");
        setDerived([...kb.facts.values()].filter((f) => f.just.source !== "asserted").map((f) => ({ fact: fmt(f.fact), ...f.just })));
      }
      addLog("Knowledge", `Forward chaining over ${facts.length} facts${withQuery ? `; query ${query}` : ""}`);
    } catch (e) { setErr((e as Error).message); }
  };

  const groups = useMemo(() => {
    const m = new Map<string, string[]>();
    derived.forEach((d) => { const k = d.fact.split("(")[0]; m.set(k, [...(m.get(k) ?? []), d.fact]); });
    return [...m];
  }, [derived]);
  const suggestions = ["CandidateExit(E2)", "CandidateExit(E1)", "RescueNeeded(SRV)", "EvacuatePriority(LAB202)", "Dangerous(STORE)", "CannotTraverse(CORW, SRV)"];

  return (
    <div className="page">
      <div className="grid-3" style={{ gridTemplateColumns: "1fr 1fr 1.1fr", alignItems: "start" }}>
        <Panel title="Facts" sub={`${scenarioFacts.length} from scenario`} bodyClass="panel-b">
          <input className="input mb" placeholder="Filter facts" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div className="code" style={{ maxHeight: 260, overflow: "auto", lineHeight: 1.75 }}>
            {scenarioFacts.map(fmt).filter((f) => f.toLowerCase().includes(filter.toLowerCase())).map((f) => (
              <div key={f} style={{ color: /^Fire|HeavySmoke/.test(f) ? "#ff9d7a" : /^Exit|Available/.test(f) ? "var(--safe)" : undefined }}>{f}</div>
            ))}
          </div>
          <span className="label mt">Additional facts (one per line)</span>
          <textarea className="input" rows={3} value={extraFacts} onChange={(e) => setExtraFacts(e.target.value)} />
          <p className="note">Facts are regenerated from the indoor simulation whenever it changes: burning rooms, heavy smoke, occupied rooms, exits and room adjacency.</p>
        </Panel>

        <Panel title="Rules" sub="premise AND premise -> conclusion" bodyClass="panel-b">
          <textarea className="input" rows={12} value={rulesText} onChange={(e) => setRulesText(e.target.value)} />
          <p className="note" style={{ marginTop: 8 }}>Variables start with ?. NOT is negation as failure, applied after positive rules saturate.
            Rules are numbered R1, R2... in order.</p>
          <button className="btn primary" onClick={() => run(false)}>Run forward chaining</button>
        </Panel>

        <Panel title="Ask the knowledge base" sub="backward chaining" bodyClass="panel-b">
          <div className="row">
            <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run()} />
            <button className="btn primary" onClick={() => run()}>Prove</button>
          </div>
          <div className="row wrap mt" style={{ gap: 6 }}>
            {suggestions.map((s) => <button key={s} className="btn sm" onClick={() => setQuery(s)}>{s}</button>)}
          </div>
          {err && <div className="err">{err}</div>}
          {proof && (
            <div className="mt">
              <div className={proof.proved ? "ok" : "no"} style={{ fontWeight: 600, marginBottom: 6 }}>{proof.proved ? "Proved" : "Not provable"} <span className="muted" style={{ fontWeight: 400 }}>({engine})</span></div>
              <div className="proof"><ProofNode p={proof} /></div>
            </div>
          )}
        </Panel>
      </div>

      {trace.length > 0 && (
        <div className="grid-2 mt" style={{ gridTemplateColumns: "1.4fr 1fr", alignItems: "start" }}>
          <Panel title="Inference trace" sub={`${trace.length} conclusions, ${engine}`} bodyClass="">
            <div style={{ maxHeight: 380, overflow: "auto" }}>
              <table className="t">
                <thead><tr><th className="n">#</th><th>Rule</th><th>Derived</th><th>Because</th></tr></thead>
                <tbody>
                  {trace.slice(0, 300).map((s) => (
                    <tr key={s.step}><td className="n">{s.step}</td><td className="code">{s.rule}</td><td className="code" style={{ color: "var(--text)" }}>{s.derived}</td><td className="code">{s.premises.join(" AND ")}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <Panel title="Derived conclusions" bodyClass="panel-b">
            {groups.map(([k, list]) => (
              <div key={k} style={{ marginBottom: 12 }}>
                <div className="label">{k} ({list.length})</div>
                <div className="row wrap" style={{ gap: 5 }}>{list.slice(0, 24).map((f) => <span key={f} className={`chip ${/Dangerous|Inaccessible|RescueNeeded/.test(k) ? "danger" : /Candidate/.test(k) ? "safe" : /Priority|AtRisk/.test(k) ? "warn" : ""}`}>{f.replace(/^[^(]+\(|\)$/g, "")}</span>)}{list.length > 24 && <span className="muted">+{list.length - 24}</span>}</div>
              </div>
            ))}
          </Panel>
        </div>
      )}
    </div>
  );
}

function ProofNode({ p }: { p: Proof }) {
  return (
    <ul style={{ borderLeft: "none", paddingLeft: 0 }}>
      <li>
        <span className="node">
          <span className={p.proved ? "ok" : "no"}>{p.proved ? "yes" : "no"}</span>
          <span className="code" style={{ color: "var(--text)" }}>{p.goal}</span>
          <span className="muted" style={{ fontSize: 11.5 }}>{p.by ? `by ${p.by}` : p.reason}</span>
        </span>
        {p.rule && <div className="muted code" style={{ fontSize: 11, marginLeft: 26 }}>{p.rule}</div>}
        {p.children && p.children.length > 0 && (
          <ul>{p.children.map((c, k) => <li key={k}><ProofNode p={c} /></li>)}</ul>
        )}
      </li>
    </ul>
  );
}
