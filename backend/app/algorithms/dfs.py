"""Depth-first search (explicit stack). Finds a path; no shortest-path guarantee."""
from __future__ import annotations

from app.algorithms.common import RouteResult, StepCost, Timer, allowed, path_cost, reconstruct, unit_cost
from app.core.grid import Cell, Grid


def dfs(grid: Grid, start: Cell, goals: set[Cell], blocked: set[Cell] = frozenset(),
        cost: StepCost = unit_cost) -> RouteResult:
    res = RouteResult("DFS", False)
    with Timer() as tm:
        if not goals or not allowed(grid, start, blocked):
            res.status = "NO_VALID_ROUTE"
        else:
            parent: dict[Cell, Cell | None] = {start: None}
            depth = {start: 0}
            visited: set[Cell] = set()
            stack = [start]
            while stack:
                res.peak_frontier = max(res.peak_frontier, len(stack))
                cur = stack.pop()
                if cur in visited:
                    continue
                visited.add(cur)
                res.nodes_expanded += 1
                res.expanded_order.append(cur)
                if cur in goals:
                    res.path = reconstruct(parent, cur)
                    res.found = True
                    break
                # push in reverse so the fixed N-E-S-W order is explored first
                for n in reversed(list(grid.neighbours(cur))):
                    if n not in visited and n not in blocked and cost(n, depth[cur] + 1) is not None:
                        parent[n] = cur
                        depth[n] = depth[cur] + 1
                        stack.append(n)
            if not res.found:
                res.status = "NO_VALID_ROUTE"
    res.runtime_ms = tm.ms
    if res.found:
        res.cost = path_cost(res.path, cost)
    return res
