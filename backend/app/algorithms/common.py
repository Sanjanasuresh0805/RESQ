"""Shared types and helpers for the route-search algorithms."""
from __future__ import annotations

import time
from dataclasses import dataclass, field, asdict
from typing import Callable

from app.core.grid import Cell, Grid

# cost of entering a cell; return None when the cell must not be entered
StepCost = Callable[[Cell, int], "float | None"]


def unit_cost(_c: Cell, _t: int) -> float:
    return 1.0


@dataclass
class RouteResult:
    algorithm: str
    found: bool
    path: list[Cell] = field(default_factory=list)
    cost: float = 0.0
    nodes_expanded: int = 0
    peak_frontier: int = 0
    runtime_ms: float = 0.0
    expanded_order: list[Cell] = field(default_factory=list)
    status: str = "OK"

    def to_dict(self, include_trace: bool = False) -> dict:
        d = asdict(self)
        d["path"] = [list(c) for c in self.path]
        d["steps"] = max(0, len(self.path) - 1)
        if include_trace:
            d["expanded_order"] = [list(c) for c in self.expanded_order]
        else:
            d.pop("expanded_order")
        return d


def manhattan_to_goals(c: Cell, goals: set[Cell]) -> int:
    """Minimum Manhattan distance to any goal. Admissible for 4-way unit-step moves."""
    return min(abs(c[0] - g[0]) + abs(c[1] - g[1]) for g in goals)


def reconstruct(parent: dict[Cell, Cell | None], end: Cell) -> list[Cell]:
    path = [end]
    while parent[path[-1]] is not None:
        path.append(parent[path[-1]])
    path.reverse()
    return path


def path_cost(path: list[Cell], cost: StepCost) -> float:
    total = 0.0
    for t, c in enumerate(path[1:], start=1):
        v = cost(c, t)
        total += v if v is not None else float("inf")
    return round(total, 3)


class Timer:
    def __enter__(self):
        self.t0 = time.perf_counter()
        return self

    def __exit__(self, *exc):
        self.ms = round((time.perf_counter() - self.t0) * 1000, 3)


def allowed(grid: Grid, c: Cell, blocked: set[Cell]) -> bool:
    return grid.walkable(c) and c not in blocked
