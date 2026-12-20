"""Simulated fire and smoke model (synthetic, not a certified fire model).

Fire: a stochastic cellular automaton. A cell burning with intensity >= 0.3
ignites each accessible neighbour with probability `spread_p` per tick.
Intensity grows until 1.0.

Smoke: produced by burning cells and diffused to neighbours every tick with a
small decay. Smoke moves faster than fire, which is what makes corridors
untenable before the fire reaches them.

Forecast: `fire_eta` estimates when the fire front reaches every cell using a
multi-source Dijkstra with an expected delay of 1/spread_p ticks per cell.
The hazard-aware A* uses that forecast to avoid cells that will be burning by
the time an evacuee would get there.
"""
from __future__ import annotations

import heapq
import random
from dataclasses import dataclass, field

from app.core.grid import Cell, Grid


@dataclass
class HazardState:
    fire: dict[Cell, float] = field(default_factory=dict)
    smoke: dict[Cell, float] = field(default_factory=dict)
    tick: int = 0

    def burning(self, threshold: float = 0.2) -> set[Cell]:
        return {c for c, v in self.fire.items() if v >= threshold}


class HazardModel:
    def __init__(self, grid: Grid, seed: int = 42, spread_p: float = 0.16, smoke_rate: float = 0.35,
                 diffusion: float = 0.22, decay: float = 0.004):
        self.grid = grid
        self.rng = random.Random(seed)
        self.spread_p = spread_p
        self.smoke_rate = smoke_rate
        self.diffusion = diffusion
        self.decay = decay
        self.state = HazardState()

    def ignite(self, c: Cell, intensity: float = 0.6) -> None:
        if self.grid.walkable(c) and self.grid.kind(c) != "E":
            self.state.fire[c] = max(self.state.fire.get(c, 0.0), intensity)

    def step(self) -> HazardState:
        g, st = self.grid, self.state
        new_fire = dict(st.fire)
        for c, v in st.fire.items():
            new_fire[c] = min(1.0, v + 0.07)
            if v < 0.3:
                continue
            for n in g.neighbours(c):
                if g.kind(n) == "E" or n in st.fire:
                    continue
                if self.rng.random() < self.spread_p:
                    new_fire[n] = 0.25
        # smoke: source + diffusion + decay
        sm = dict(st.smoke)
        for c, v in new_fire.items():
            sm[c] = min(1.0, sm.get(c, 0.0) + self.smoke_rate * v)
        out: dict[Cell, float] = {}
        frontier = set(sm)
        for c in list(sm):
            frontier.update(g.neighbours(c))
        for c in frontier:
            nb = list(g.neighbours(c))
            if not nb:
                continue
            avg = sum(sm.get(n, 0.0) for n in nb) / len(nb)
            here = sm.get(c, 0.0)
            v = here + self.diffusion * (avg - here) - self.decay
            if g.kind(c) == "E":
                v *= 0.5  # exits vent to the outside
            if v > 0.01:
                out[c] = round(min(1.0, v), 4)
        st.fire, st.smoke = new_fire, out
        st.tick += 1
        return st


def fire_eta(grid: Grid, burning: set[Cell], spread_p: float = 0.16, now: int = 0) -> dict[Cell, float]:
    """Expected tick at which fire reaches each cell (multi-source Dijkstra)."""
    delay = 1.0 / spread_p
    dist: dict[Cell, float] = {c: float(now) for c in burning}
    heap = [(float(now), c) for c in burning]
    heapq.heapify(heap)
    while heap:
        d, c = heapq.heappop(heap)
        if d > dist.get(c, float("inf")):
            continue
        for n in grid.neighbours(c):
            if grid.kind(n) == "E":
                continue
            nd = d + delay
            if nd < dist.get(n, float("inf")):
                dist[n] = nd
                heapq.heappush(heap, (nd, n))
    return dist
