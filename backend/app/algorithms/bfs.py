"""Breadth-first search (FIFO queue). Minimum-edge path for equal step costs."""
from __future__ import annotations

from collections import deque

from app.algorithms.common import RouteResult, StepCost, Timer, allowed, path_cost, reconstruct, unit_cost
from app.core.grid import Cell, Grid


def bfs(grid: Grid, start: Cell, goals: set[Cell], blocked: set[Cell] = frozenset(),
        cost: StepCost = unit_cost) -> RouteResult:
    res = RouteResult("BFS", False)
    with Timer() as tm:
        if not goals or not allowed(grid, start, blocked):
            res.status = "NO_VALID_ROUTE"
        else:
            parent: dict[Cell, Cell | None] = {start: None}
            depth = {start: 0}
            q = deque([start])
            while q:
                res.peak_frontier = max(res.peak_frontier, len(q))
                cur = q.popleft()
                res.nodes_expanded += 1
                res.expanded_order.append(cur)
                if cur in goals:
                    res.path = reconstruct(parent, cur)
                    res.found = True
                    break
                for n in grid.neighbours(cur):
                    if n not in parent and n not in blocked and cost(n, depth[cur] + 1) is not None:
                        parent[n] = cur
                        depth[n] = depth[cur] + 1
                        q.append(n)
            if not res.found:
                res.status = "NO_VALID_ROUTE"
    res.runtime_ms = tm.ms
    if res.found:
        res.cost = path_cost(res.path, cost)
    return res
