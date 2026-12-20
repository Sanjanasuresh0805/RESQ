"""Greedy best-first search: expands the node with the smallest h(n)."""
from __future__ import annotations

import heapq
import itertools

from app.algorithms.common import (RouteResult, StepCost, Timer, allowed, manhattan_to_goals, path_cost,
                                   reconstruct, unit_cost)
from app.core.grid import Cell, Grid


def greedy(grid: Grid, start: Cell, goals: set[Cell], blocked: set[Cell] = frozenset(),
           cost: StepCost = unit_cost) -> RouteResult:
    res = RouteResult("Greedy", False)
    with Timer() as tm:
        if not goals or not allowed(grid, start, blocked):
            res.status = "NO_VALID_ROUTE"
        else:
            tie = itertools.count()
            parent: dict[Cell, Cell | None] = {start: None}
            depth = {start: 0}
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
                    if n in closed or n in parent or n in blocked:
                        continue
                    if cost(n, depth[cur] + 1) is None:
                        continue
                    parent[n] = cur
                    depth[n] = depth[cur] + 1
                    heapq.heappush(heap, (manhattan_to_goals(n, goals), next(tie), n))
            if not res.found:
                res.status = "NO_VALID_ROUTE"
    res.runtime_ms = tm.ms
    if res.found:
        res.cost = path_cost(res.path, cost)
    return res
