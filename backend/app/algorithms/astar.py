"""A* search with f(n) = g(n) + h(n).

h(n) is the minimum Manhattan distance to any available exit. Every step costs
at least 1, so h never overestimates and A* returns a minimum-cost path.

`astar_time_aware` adds the RESQ hazard forecast: a cell may only be entered at
time t if the predicted fire arrival there is later than t + safety_margin.
This keeps routes clear of the spreading fire front, not just today's fire.
"""
from __future__ import annotations

import heapq
import itertools

from app.algorithms.common import (RouteResult, StepCost, Timer, allowed, manhattan_to_goals, path_cost,
                                   reconstruct, unit_cost)
from app.core.grid import Cell, Grid


def astar(grid: Grid, start: Cell, goals: set[Cell], blocked: set[Cell] = frozenset(),
          cost: StepCost = unit_cost, name: str = "A*") -> RouteResult:
    res = RouteResult(name, False)
    with Timer() as tm:
        if not goals or not allowed(grid, start, blocked):
            res.status = "NO_VALID_ROUTE"
        else:
            tie = itertools.count()
            g = {start: 0.0}
            steps = {start: 0}
            parent: dict[Cell, Cell | None] = {start: None}
            closed: set[Cell] = set()
            heap = [(manhattan_to_goals(start, goals), next(tie), start)]
            while heap:
                res.peak_frontier = max(res.peak_frontier, len(heap))
                _, _, cur = heapq.heappop(heap)
                if cur in closed:
                    continue
                closed.add(cur)
                res.nodes_expanded += 1
                res.expanded_order.append(cur)
                if cur in goals:
                    res.path = reconstruct(parent, cur)
                    res.found = True
                    break
                for n in grid.neighbours(cur):
                    if n in closed or n in blocked:
                        continue
                    step = cost(n, steps[cur] + 1)
                    if step is None:
                        continue
                    ng = g[cur] + step
                    if ng < g.get(n, float("inf")):
                        g[n] = ng
                        steps[n] = steps[cur] + 1
                        parent[n] = cur
                        heapq.heappush(heap, (ng + manhattan_to_goals(n, goals), next(tie), n))
            if not res.found:
                res.status = "NO_VALID_ROUTE"
    res.runtime_ms = tm.ms
    if res.found:
        res.cost = path_cost(res.path, cost)
    return res


def hazard_cost(fire_eta: dict[Cell, float], smoke: dict[Cell, float], margin: float = 2.0,
                smoke_weight: float = 6.0, smoke_limit: float = 0.75) -> StepCost:
    """Builds the conservative RESQ step cost.

    - cells whose forecast fire arrival is not later than t + margin are excluded
    - cells with smoke above smoke_limit are excluded (untenable in the model)
    - other smoky cells cost 1 + smoke_weight * smoke
    """
    def step(c: Cell, t: int):
        if fire_eta.get(c, float("inf")) <= t + margin:
            return None
        s = smoke.get(c, 0.0)
        if s >= smoke_limit:
            return None
        return 1.0 + smoke_weight * s
    return step


def astar_time_aware(grid: Grid, start: Cell, goals: set[Cell], fire_eta: dict[Cell, float],
                     smoke: dict[Cell, float], blocked: set[Cell] = frozenset(), margin: float = 2.0) -> RouteResult:
    return astar(grid, start, goals, blocked, hazard_cost(fire_eta, smoke, margin), name="A* (hazard-aware)")


ALGORITHMS = {}


def _register():
    from app.algorithms.bfs import bfs
    from app.algorithms.dfs import dfs
    from app.algorithms.greedy import greedy
    ALGORITHMS.update({"bfs": bfs, "dfs": dfs, "greedy": greedy, "astar": astar})


_register()
