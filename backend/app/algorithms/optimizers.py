"""Local search and evolutionary optimisation of a valid rescue allocation.

Objective (minimise):
    J = w1 * total_travel + w2 * priority_weighted_wait + w3 * workload_imbalance
        + 1000 * unassigned_tasks

Only allocations that satisfy every hard constraint are ever accepted, so the
optimisers can only improve the quality of a feasible plan, never break it.
Stochastic methods report the best feasible plan found, not a guaranteed
global optimum. A fixed seed makes every run reproducible.
"""
from __future__ import annotations

import math
import random
import statistics
import time

from app.algorithms.csp import Task, Team, build_domains, is_valid

W1, W2, W3, UNASSIGNED_PENALTY = 1.0, 0.6, 4.0, 1000.0


class Problem:
    def __init__(self, teams: list[Team], tasks: list[Task], travel: dict[tuple[str, str], float]):
        self.teams, self.tasks, self.travel = teams, tasks, travel
        self.domains = build_domains(teams, tasks, travel)
        self.order = [t.id for t in tasks]
        self.prio = {t.id: t.priority for t in tasks}

    def cost(self, a: dict[str, str | None]) -> float:
        travel = wait = 0.0
        unassigned = 0
        load = {tm.id: 0 for tm in self.teams}
        queue_time = {tm.id: 0.0 for tm in self.teams}
        for tid in sorted(self.order, key=lambda t: -self.prio[t]):
            team = a.get(tid)
            if team is None:
                unassigned += 1
                continue
            d = self.travel[(team, tid)]
            travel += d
            queue_time[team] += d
            wait += self.prio[tid] * queue_time[team]
            load[team] += 1
        imbalance = statistics.pstdev(load.values()) if len(load) > 1 else 0.0
        return round(W1 * travel + W2 * wait + W3 * imbalance + UNASSIGNED_PENALTY * unassigned, 3)

    def valid(self, a) -> bool:
        return is_valid(a, self.teams, self.tasks)

    def neighbours(self, a: dict, rng: random.Random, k: int = 12) -> list[dict]:
        out = []
        for _ in range(k):
            b = dict(a)
            if rng.random() < 0.5:
                tid = rng.choice(self.order)
                b[tid] = rng.choice(self.domains[tid])
            else:
                t1, t2 = rng.sample(self.order, 2)
                b[t1], b[t2] = b[t2], b[t1]
            if self.valid(b):
                out.append(b)
        return out


def _result(name, best, best_cost, history, t0, extra=None):
    d = {"method": name, "assignment": best, "cost": best_cost, "history": history,
         "runtime_ms": round((time.perf_counter() - t0) * 1000, 3)}
    if extra:
        d.update(extra)
    return d


def hill_climbing(p: Problem, start: dict, iters: int = 200, seed: int = 7) -> dict:
    t0 = time.perf_counter()
    rng = random.Random(seed)
    cur, cur_cost = dict(start), p.cost(start)
    history = [cur_cost]
    stuck_at = None
    for i in range(iters):
        nbrs = p.neighbours(cur, rng)
        if not nbrs:
            history.append(cur_cost)
            continue
        best_n = min(nbrs, key=p.cost)
        c = p.cost(best_n)
        if c < cur_cost:
            cur, cur_cost = best_n, c
        elif stuck_at is None:
            stuck_at = i
        history.append(cur_cost)
    return _result("Hill Climbing", cur, cur_cost, history, t0, {"local_optimum_at": stuck_at})


def simulated_annealing(p: Problem, start: dict, iters: int = 400, t_start: float = 60.0,
                        alpha: float = 0.985, seed: int = 7) -> dict:
    t0 = time.perf_counter()
    rng = random.Random(seed)
    cur, cur_cost = dict(start), p.cost(start)
    best, best_cost = dict(cur), cur_cost
    temp = t_start
    history, temps, accepted_worse = [best_cost], [temp], 0
    for _ in range(iters):
        nbrs = p.neighbours(cur, rng, k=1)
        if nbrs:
            cand = nbrs[0]
            c = p.cost(cand)
            delta = c - cur_cost
            if delta < 0 or rng.random() < math.exp(-delta / max(temp, 1e-6)):
                if delta > 0:
                    accepted_worse += 1
                cur, cur_cost = cand, c
                if c < best_cost:
                    best, best_cost = dict(cand), c
        temp *= alpha
        history.append(best_cost)
        temps.append(round(temp, 4))
    return _result("Simulated Annealing", best, best_cost, history, t0,
                   {"temperatures": temps, "accepted_worse": accepted_worse, "seed": seed})


def genetic_algorithm(p: Problem, start: dict, generations: int = 60, pop_size: int = 30,
                      mutation: float = 0.2, seed: int = 7) -> dict:
    t0 = time.perf_counter()
    rng = random.Random(seed)

    def repair(a: dict) -> dict:
        # drop over-capacity / incompatible genes to keep hard constraints satisfied
        cap = {tm.id: tm.capacity for tm in p.teams}
        load: dict[str, int] = {}
        for tid in sorted(p.order, key=lambda t: -p.prio[t]):
            team = a.get(tid)
            if team is None or team not in p.domains[tid]:
                a[tid] = None
                continue
            if load.get(team, 0) >= cap[team]:
                alt = [x for x in p.domains[tid] if x and load.get(x, 0) < cap[x]]
                a[tid] = alt[0] if alt else None
                team = a[tid]
            if team:
                load[team] = load.get(team, 0) + 1
        return a

    pop = [dict(start)]
    while len(pop) < pop_size:
        pop.append(repair({tid: rng.choice(p.domains[tid]) for tid in p.order}))
    best_hist, avg_hist = [], []
    for _ in range(generations):
        scored = sorted(pop, key=p.cost)
        costs = [p.cost(x) for x in scored]
        best_hist.append(costs[0])
        avg_hist.append(round(sum(costs) / len(costs), 2))
        nxt = scored[:2]  # elitism
        while len(nxt) < pop_size:
            a = min(rng.sample(scored, 3), key=p.cost)  # tournament selection
            b = min(rng.sample(scored, 3), key=p.cost)
            cut = rng.randrange(1, len(p.order)) if len(p.order) > 1 else 1
            child = {tid: (a if i < cut else b)[tid] for i, tid in enumerate(p.order)}
            for tid in p.order:
                if rng.random() < mutation:
                    child[tid] = rng.choice(p.domains[tid])
            nxt.append(repair(child))
        pop = nxt
    best = min(pop, key=p.cost)
    return _result("Genetic Algorithm", best, p.cost(best), best_hist, t0,
                   {"average_history": avg_hist, "population": pop_size, "seed": seed})
