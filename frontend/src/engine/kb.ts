// Explainable rule engine: forward chaining with justifications and bounded
// backward chaining with proof trees (mirror of backend/app/reasoning/kb.py).
export type Fact = string[]; // [predicate, ...args]

export interface Rule { id: string; text: string; premises: { neg: boolean; atom: Fact }[]; conclusion: Fact }
export interface Justification { source: string; premises?: string[] }
export interface TraceStep { step: number; rule: string; derived: string; premises: string[] }
export interface Proof { goal: string; proved: boolean; by?: string; rule?: string; reason?: string; children?: Proof[] }

export const DEFAULT_RULES: [string, string][] = [
  ["R1", "Fire(?x) -> Dangerous(?x)"],
  ["R2", "HeavySmoke(?x) -> Dangerous(?x)"],
  ["R3", "Blocked(?x) -> Inaccessible(?x)"],
  ["R4", "Dangerous(?x) -> Inaccessible(?x)"],
  ["R5", "Exit(?e) AND Available(?e) AND NOT Inaccessible(?e) -> CandidateExit(?e)"],
  ["R6", "Connected(?x, ?y) AND Inaccessible(?y) -> CannotTraverse(?x, ?y)"],
  ["R7", "Adjacent(?x, ?y) AND Fire(?y) AND NOT Fire(?x) -> AtRisk(?x)"],
  ["R8", "AtRisk(?x) AND Occupied(?x) -> EvacuatePriority(?x)"],
  ["R9", "Occupied(?x) AND Dangerous(?x) -> RescueNeeded(?x)"],
];

export const fmt = (f: Fact) => `${f[0]}(${f.slice(1).join(", ")})`;

export function parseAtom(s: string): Fact {
  const m = s.trim().match(/^([A-Za-z_][\w]*)\s*\((.*)\)$/);
  if (!m) throw new Error(`Cannot parse "${s}". Use Predicate(arg1, arg2)`);
  return [m[1], ...m[2].split(",").map((x) => x.trim()).filter(Boolean)];
}

export function parseRule(id: string, text: string): Rule {
  const [lhs, rhs] = text.split("->");
  if (!rhs) throw new Error(`Rule "${text}" needs "->"`);
  const premises = lhs.split(/\s+AND\s+/).map((p) => {
    const t = p.trim();
    const neg = /^NOT\s+/i.test(t);
    return { neg, atom: parseAtom(neg ? t.replace(/^NOT\s+/i, "") : t) };
  });
  return { id, text: text.trim(), premises, conclusion: parseAtom(rhs) };
}

const isVar = (t: string) => t.startsWith("?");
type Env = Record<string, string>;

function unify(p: Fact, f: Fact, env: Env): Env | null {
  if (p.length !== f.length || p[0] !== f[0]) return null;
  const e = { ...env };
  for (let i = 1; i < p.length; i++) {
    if (isVar(p[i])) { if (p[i] in e && e[p[i]] !== f[i]) return null; e[p[i]] = f[i]; }
    else if (p[i] !== f[i]) return null;
  }
  return e;
}
const subst = (p: Fact, env: Env): Fact => p.map((t, i) => (i > 0 && isVar(t) ? env[t] ?? t : t));

export class KnowledgeBase {
  facts = new Map<string, { fact: Fact; just: Justification }>();
  constructor(public rules: Rule[] = DEFAULT_RULES.map(([i, t]) => parseRule(i, t))) {}

  tell(f: Fact) { const k = fmt(f); if (!this.facts.has(k)) this.facts.set(k, { fact: f, just: { source: "asserted" } }); }
  has(f: Fact) { return this.facts.has(fmt(f)); }

  private *matches(prem: Rule["premises"], env: Env, i = 0): Generator<Env> {
    if (i === prem.length) { yield env; return; }
    const { neg, atom } = prem[i];
    if (neg) {
      const g = subst(atom, env);
      let any = false;
      for (const { fact } of this.facts.values()) if (unify(g, fact, {})) { any = true; break; }
      if (!any) yield* this.matches(prem, env, i + 1);
      return;
    }
    for (const { fact } of [...this.facts.values()]) {
      const e = unify(atom, fact, env);
      if (e) yield* this.matches(prem, e, i + 1);
    }
  }

  forwardChain(limit = 3000): TraceStep[] {
    const trace: TraceStep[] = [];
    const ordered = [...this.rules].sort((a, b) => +a.premises.some((p) => p.neg) - +b.premises.some((p) => p.neg));
    let changed = true;
    while (changed && trace.length < limit) {
      changed = false;
      for (const r of ordered) {
        for (const env of [...this.matches(r.premises, {})]) {
          const nf = subst(r.conclusion, env);
          if (this.has(nf)) continue;
          const prem = r.premises.map((p) => (p.neg ? "NOT " : "") + fmt(subst(p.atom, env)));
          this.facts.set(fmt(nf), { fact: nf, just: { source: r.id, premises: prem } });
          trace.push({ step: trace.length + 1, rule: r.id, derived: fmt(nf), premises: prem });
          changed = true;
        }
      }
    }
    return trace;
  }

  backwardChain(goal: Fact, depth = 0, max = 8): Proof {
    const gs = fmt(goal);
    if (depth > max) return { goal: gs, proved: false, reason: "depth limit reached" };
    const known = this.facts.get(gs);
    if (known && known.just.source === "asserted") return { goal: gs, proved: true, by: "asserted fact" };
    let attempt: Proof | null = null;
    for (const r of this.rules) {
      let env = unify(r.conclusion, goal, {});
      if (!env) continue;
      const children: Proof[] = [];
      let ok = true;
      for (const p of r.premises) {
        let g = subst(p.atom, env);
        if (p.neg) {
          const sub = g.some(isVar) ? null : this.backwardChain(g, depth + 1, max);
          const proved = sub ? sub.proved : false;
          children.push({ goal: "NOT " + fmt(g), proved: !proved, by: "negation as failure" });
          if (proved) { ok = false; break; }
          continue;
        }
        if (g.some(isVar)) {
          const cand = [...this.facts.values()].find(({ fact }) => unify(g, fact, {}));
          if (!cand) { ok = false; children.push({ goal: fmt(g), proved: false, reason: "no matching fact" }); break; }
          env = unify(g, cand.fact, env)!;
          g = cand.fact;
        }
        const sub = this.backwardChain(g, depth + 1, max);
        children.push(sub);
        if (!sub.proved) { ok = false; break; }
      }
      if (ok) return { goal: gs, proved: true, by: r.id, rule: r.text, children };
      if (!attempt) attempt = { goal: gs, proved: false, by: r.id, rule: r.text, reason: `${r.id} failed`, children };
    }
    return attempt ?? { goal: gs, proved: false, reason: "no fact or rule supports it" };
  }
}
