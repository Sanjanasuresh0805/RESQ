"""Rescue-team allocation as a constraint satisfaction problem.

Variables : one per rescue task, Assign(T_j)
Domains   : teams that are available, have the required capability and can
            reach the task; plus None (explicitly unassigned) as a last resort
Hard constraints:
  - capability match (enforced by the domain)
  - each team takes at most `capacity` tasks
  - a task gets at most one team
Search    : backtracking with MRV variable ordering, optionally with forward
            checking (prune values of unassigned variables whose team is full).
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field


@dataclass
class Team:
    id: str
    name: str
    capabilities: list[str]
    capacity: int = 1
    available: bool = True
    position: tuple[int, int] = (0, 0)


@dataclass
class Task:
    id: str
    name: str
    required: str
    priority: int
    position: tuple[int, int] = (0, 0)


@dataclass
class CSPResult:
    method: str
    assignment: dict[str, str | None]
    complete: bool
    backtracks: int = 0
    nodes: int = 0
    pruned: int = 0
    runtime_ms: float = 0.0
    domains: dict[str, list[str]] = field(default_factory=dict)
    trace: list[str] = field(default_factory=list)


def build_domains(teams: list[Team], tasks: list[Task], travel: dict[tuple[str, str], float]) -> dict[str, list[str | None]]:
    domains: dict[str, list[str | None]] = {}
    for t in tasks:
        vals = [tm.id for tm in teams
                if tm.available and t.required in tm.capabilities and (tm.id, t.id) in travel]
        # natural team order: the CSP guarantees feasibility, the optimisers improve quality
        domains[t.id] = vals + [None]
    return domains


def solve(teams: list[Team], tasks: list[Task], travel: dict[tuple[str, str], float],
          forward_checking: bool = True, max_trace: int = 60) -> CSPResult:
    t0 = time.perf_counter()
    cap = {tm.id: tm.capacity for tm in teams}
    domains = build_domains(teams, tasks, travel)
    res = CSPResult("Backtracking + FC" if forward_checking else "Backtracking", {}, False,
                    domains={k: [v for v in d if v] for k, d in domains.items()})
    prio = {t.id: t.priority for t in tasks}
    load = {tm.id: 0 for tm in teams}
    min_unassigned = [len(tasks) + 1]
    best: dict[str, str | None] = {}

    def trace(msg: str):
        if len(res.trace) < max_trace:
            res.trace.append(msg)

    def select(assign, doms):
        free = [v for v in doms if v not in assign]
        # MRV, ties broken by higher priority
        return min(free, key=lambda v: (len([x for x in doms[v] if x is not None]), -prio[v]))

    def bt(assign: dict, doms: dict, unassigned_count: int) -> bool:
        res.nodes += 1
        if unassigned_count >= min_unassigned[0]:
            return False  # bound: cannot beat best partial solution
        if len(assign) == len(tasks):
            min_unassigned[0] = unassigned_count
            best.clear(); best.update(assign)
            return unassigned_count == 0
        var = select(assign, doms)
        for val in doms[var]:
            if val is not None and load[val] >= cap[val]:
                continue
            assign[var] = val
            if val is not None:
                load[val] += 1
            trace(f"{var} = {val or 'UNASSIGNED'}")
            new_doms = doms
            ok = True
            if forward_checking and val is not None and load[val] >= cap[val]:
                new_doms = {}
                for v, d in doms.items():
                    if v in assign:
                        new_doms[v] = d
                        continue
                    nd = [x for x in d if x != val]
                    res.pruned += len(d) - len(nd)
                    new_doms[v] = nd
                    if len(nd) == 0:
                        ok = False
            if ok and bt(assign, new_doms, unassigned_count + (val is None)):
                return True
            res.backtracks += 1
            trace(f"backtrack on {var}")
            if val is not None:
                load[val] -= 1
            del assign[var]
        return False

    bt({}, domains, 0)
    res.assignment = {t.id: best.get(t.id) for t in tasks}
    res.complete = all(v is not None for v in res.assignment.values())
    res.runtime_ms = round((time.perf_counter() - t0) * 1000, 3)
    return res


def is_valid(assignment: dict[str, str | None], teams: list[Team], tasks: list[Task]) -> bool:
    cap = {tm.id: tm.capacity for tm in teams}
    capab = {tm.id: set(tm.capabilities) for tm in teams}
    req = {t.id: t.required for t in tasks}
    load: dict[str, int] = {}
    for task, team in assignment.items():
        if team is None:
            continue
        if req[task] not in capab.get(team, set()):
            return False
        load[team] = load.get(team, 0) + 1
        if load[team] > cap[team]:
            return False
    return True
