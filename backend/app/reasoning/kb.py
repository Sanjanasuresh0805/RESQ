"""A small, explainable rule engine.

Rule language (deliberately scoped, not full first-order logic):
    premise AND premise AND NOT premise -> Conclusion(?x, ...)
Terms starting with '?' are variables. NOT uses negation as failure over the
facts known at that point. Every derived fact keeps its justification
(rule id + premises), so the UI can explain why a zone is dangerous or why
an exit was excluded.
"""
from __future__ import annotations

from dataclasses import dataclass, field

Fact = tuple[str, ...]


@dataclass
class Rule:
    id: str
    premises: list[tuple[bool, Fact]]  # (negated, pattern)
    conclusion: Fact
    text: str = ""


def parse_atom(s: str) -> Fact:
    s = s.strip()
    name, rest = s.split("(", 1)
    args = [a.strip() for a in rest.rstrip(")").split(",") if a.strip()]
    return (name.strip(), *args)


def parse_rule(rid: str, text: str) -> Rule:
    lhs, rhs = text.split("->")
    premises = []
    for part in lhs.split(" AND "):
        part = part.strip()
        neg = part.upper().startswith("NOT ")
        premises.append((neg, parse_atom(part[4:] if neg else part)))
    return Rule(rid, premises, parse_atom(rhs), text.strip())


DEFAULT_RULES = [
    ("R1", "Fire(?x) -> Dangerous(?x)"),
    ("R2", "HeavySmoke(?x) -> Dangerous(?x)"),
    ("R3", "Blocked(?x) -> Inaccessible(?x)"),
    ("R4", "Dangerous(?x) -> Inaccessible(?x)"),
    ("R5", "Exit(?e) AND Available(?e) AND NOT Inaccessible(?e) -> CandidateExit(?e)"),
    ("R6", "Connected(?x, ?y) AND Inaccessible(?y) -> CannotTraverse(?x, ?y)"),
    ("R7", "Adjacent(?x, ?y) AND Fire(?y) AND NOT Fire(?x) -> AtRisk(?x)"),
    ("R8", "AtRisk(?x) AND Occupied(?x) -> EvacuatePriority(?x)"),
    ("R9", "Occupied(?x) AND Dangerous(?x) -> RescueNeeded(?x)"),
]


def is_var(t: str) -> bool:
    return t.startswith("?")


def unify(pattern: Fact, fact: Fact, env: dict) -> dict | None:
    if len(pattern) != len(fact) or pattern[0] != fact[0]:
        return None
    env = dict(env)
    for p, f in zip(pattern[1:], fact[1:]):
        if is_var(p):
            if p in env and env[p] != f:
                return None
            env[p] = f
        elif p != f:
            return None
    return env


def subst(pattern: Fact, env: dict) -> Fact:
    return tuple(env.get(t, t) if is_var(t) else t for t in pattern)


@dataclass
class KnowledgeBase:
    facts: dict[Fact, dict] = field(default_factory=dict)  # fact -> justification
    rules: list[Rule] = field(default_factory=list)

    @classmethod
    def default(cls) -> "KnowledgeBase":
        return cls(rules=[parse_rule(i, t) for i, t in DEFAULT_RULES])

    def tell(self, fact: Fact) -> None:
        self.facts.setdefault(fact, {"source": "asserted"})

    def _matches(self, premises, env, i=0):
        if i == len(premises):
            yield env
            return
        neg, pat = premises[i]
        if neg:
            grounded = subst(pat, env)
            if not any(unify(grounded, f, {}) is not None for f in self.facts):
                yield from self._matches(premises, env, i + 1)
            return
        for f in list(self.facts):
            e2 = unify(pat, f, env)
            if e2 is not None:
                yield from self._matches(premises, e2, i + 1)

    def forward_chain(self, limit: int = 2000) -> list[dict]:
        """Fire rules until no new facts appear. Returns the inference trace."""
        trace = []
        changed = True
        while changed and len(trace) < limit:
            changed = False
            # rules with negation are applied after positive rules saturate
            for rule in sorted(self.rules, key=lambda r: any(n for n, _ in r.premises)):
                for env in list(self._matches(rule.premises, {})):
                    new = subst(rule.conclusion, env)
                    if new in self.facts:
                        continue
                    prem = [("NOT " if n else "") + fmt(subst(p, env)) for n, p in rule.premises]
                    self.facts[new] = {"source": rule.id, "premises": prem}
                    trace.append({"step": len(trace) + 1, "rule": rule.id, "derived": fmt(new), "premises": prem})
                    changed = True
        return trace

    def backward_chain(self, goal: Fact, depth: int = 0, max_depth: int = 8) -> dict:
        """Tries to prove a ground goal. Returns a proof tree or a failure node."""
        if depth > max_depth:
            return {"goal": fmt(goal), "proved": False, "reason": "depth limit"}
        if goal in self.facts and self.facts[goal]["source"] == "asserted":
            return {"goal": fmt(goal), "proved": True, "by": "fact"}
        attempt = None
        for rule in self.rules:
            env = unify(rule.conclusion, goal, {})
            if env is None:
                continue
            children, ok = [], True
            for neg, pat in rule.premises:
                if neg:
                    g = subst(pat, env)
                    sub = self.backward_chain(g, depth + 1, max_depth) if not any(is_var(t) for t in g) else None
                    proved = sub["proved"] if sub else False
                    children.append({"goal": "NOT " + fmt(g), "proved": not proved, "by": "negation as failure"})
                    if proved:
                        ok = False
                        break
                    continue
                g = subst(pat, env)
                if any(is_var(t) for t in g):
                    # bind remaining variables from known facts
                    cand = next((f for f in self.facts if unify(g, f, {}) is not None), None)
                    if cand is None:
                        ok = False
                        children.append({"goal": fmt(g), "proved": False, "reason": "no matching fact"})
                        break
                    env = unify(g, cand, env)
                    g = cand
                sub = self.backward_chain(g, depth + 1, max_depth)
                children.append(sub)
                if not sub["proved"]:
                    ok = False
                    break
            if ok:
                return {"goal": fmt(goal), "proved": True, "by": rule.id, "rule": rule.text, "children": children}
            if attempt is None:
                attempt = {"goal": fmt(goal), "proved": False, "by": rule.id, "rule": rule.text,
                           "reason": f"{rule.id} failed", "children": children}
        return attempt or {"goal": fmt(goal), "proved": False, "reason": "no fact or rule supports it"}


def fmt(f: Fact) -> str:
    return f"{f[0]}({', '.join(f[1:])})"


def facts_from_scenario(grid, fire_cells, smoke, occupants, available_exits, blocked_rooms=()) -> list[Fact]:
    """Turns a simulation snapshot into knowledge-base facts at room level."""
    facts: list[Fact] = []
    room_fire = {grid.room_of(c) for c in fire_cells} - {None}
    heavy = {}
    for c, v in smoke.items():
        r = grid.room_of(c)
        if r:
            heavy[r] = max(heavy.get(r, 0), v)
    for r in room_fire:
        facts.append(("Fire", r))
    for r, v in heavy.items():
        if v >= 0.6:
            facts.append(("HeavySmoke", r))
    for r in blocked_rooms:
        facts.append(("Blocked", r))
    occ_rooms = {grid.room_of(tuple(o)) for o in occupants} - {None}
    for r in occ_rooms:
        facts.append(("Occupied", r))
    for eid in grid.exits:
        facts.append(("Exit", eid))
        if eid in available_exits:
            facts.append(("Available", eid))
    # room adjacency through doors
    adj = set()
    for y in range(grid.height):
        for x in range(grid.width):
            a = grid.room_of((x, y))
            if not a or not grid.walkable((x, y)):
                continue
            for n in grid.neighbours((x, y)):
                b = grid.room_of(n) or grid.exit_of(n)
                if b and b != a:
                    adj.add((a, b))
    for a, b in sorted(adj):
        facts.append(("Adjacent", a, b))
        facts.append(("Connected", a, b))
    # exits touching dangerous rooms inherit danger in the model
    for eid, cells in grid.exits.items():
        for c in cells:
            for n in grid.neighbours(c):
                if grid.room_of(n) in room_fire:
                    facts.append(("Fire", eid))
    return list(dict.fromkeys(facts))
