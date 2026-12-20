"""Multi-agent evacuation simulation with dynamic replanning.

Agents:
  EvacuationAgent  follows its route, requests replanning when the route
                   becomes invalid.
  MonitoringAgent  watches hazard changes, bumps the scenario version and marks
                   routes that intersect newly dangerous cells.
Exits admit at most `capacity` agents per tick (simulated congestion).
"""
from __future__ import annotations

from dataclasses import dataclass, field

from app.algorithms.astar import astar_time_aware
from app.core.grid import Cell, Grid
from app.simulation.hazard import HazardModel, fire_eta


@dataclass
class EvacuationAgent:
    id: str
    pos: Cell
    room: str | None = None
    route: list[Cell] = field(default_factory=list)
    status: str = "evacuating"  # evacuating | safe | trapped
    exit_id: str | None = None
    replans: int = 0
    steps: int = 0
    delay: int = 0  # pre-movement time in ticks (reaction to the alarm)

    def to_dict(self) -> dict:
        return {"id": self.id, "pos": list(self.pos), "status": self.status, "exit": self.exit_id,
                "replans": self.replans, "steps": self.steps, "route": [list(c) for c in self.route]}


class EvacuationSimulation:
    def __init__(self, bp: dict, seed: int = 42, margin: float = 2.0, available_exits: list[str] | None = None,
                 fire_at: Cell | None = None, head_start: int = 10, max_premove: int = 8):
        self.grid = Grid.from_blueprint(bp)
        self.hazard = HazardModel(self.grid, seed=seed)
        self.margin = margin
        self.available = set(available_exits or self.grid.exits.keys())
        self.capacity = {e["id"]: e.get("capacity", 3) for e in bp.get("exits", [])}
        self.agents = [EvacuationAgent(o["id"], tuple(o["pos"]), o.get("room")) for o in bp.get("occupants", [])]
        self.version = 0
        self.events: list[dict] = []
        origin = fire_at or tuple(bp.get("fireOrigin", (1, 1)))
        self.hazard.ignite(origin)
        for _ in range(head_start):  # fire burns undetected before the alarm
            self.hazard.step()
        import random as _r
        rng = _r.Random(seed + 1)
        for a in self.agents:
            a.delay = rng.randint(0, max_premove)
        self.log("ALARM", f"Fire detected at {origin} ({self.grid.room_of(origin)}) after {head_start} ticks")
        self.plan_all()

    # --------------------------------------------------------------
    def log(self, kind: str, detail: str) -> None:
        self.events.append({"tick": self.hazard.state.tick, "type": kind, "detail": detail, "version": self.version})

    def forecast(self) -> dict[Cell, float]:
        st = self.hazard.state
        return fire_eta(self.grid, st.burning(), self.hazard.spread_p, now=0)

    def plan(self, a: EvacuationAgent, eta: dict[Cell, float]) -> None:
        goals = self.grid.goal_cells(self.available)
        res = astar_time_aware(self.grid, a.pos, goals, eta, self.hazard.state.smoke, margin=self.margin)
        if res.found:
            a.route = res.path[1:]
            a.exit_id = self.grid.exit_of(res.path[-1])
        else:
            a.route = []
            a.status = "trapped"
            self.log("NO_VALID_ROUTE", f"{a.id} has no valid route in the model")

    def plan_all(self) -> None:
        eta = self.forecast()
        for a in self.agents:
            if a.status == "evacuating":
                self.plan(a, eta)

    def route_invalid(self, a: EvacuationAgent, eta: dict[Cell, float]) -> bool:
        smoke = self.hazard.state.smoke
        for t, c in enumerate(a.route, start=1):
            if eta.get(c, float("inf")) <= t + self.margin * 0.5 or smoke.get(c, 0) >= 0.75:
                return True
        if a.exit_id not in self.available:
            return True
        return False

    # --------------------------------------------------------------
    def step(self) -> dict:
        before = self.hazard.state.burning()
        self.hazard.step()
        after = self.hazard.state.burning()
        if after - before:
            self.version += 1
        eta = self.forecast()

        admitted = {e: 0 for e in self.available}
        occupied: dict[Cell, int] = {}
        for a in self.agents:
            if a.status == "evacuating":
                occupied[a.pos] = occupied.get(a.pos, 0) + 1

        for a in self.agents:
            if a.status != "evacuating":
                continue
            if a.pos in after:
                a.status = "trapped"
                self.log("CAUGHT_BY_HAZARD", f"{a.id} position overtaken by simulated fire")
                continue
            if not a.route or self.route_invalid(a, eta):
                old = len(a.route)
                self.plan(a, eta)
                a.replans += 1
                if a.status == "evacuating":
                    self.log("REPLANNED", f"{a.id} rerouted to {a.exit_id} ({old} -> {len(a.route)} steps)")
                continue
            if a.delay > 0:
                a.delay -= 1
                continue
            nxt = a.route[0]
            eid = self.grid.exit_of(nxt)
            if eid is not None:
                if admitted.get(eid, 0) >= self.capacity.get(eid, 3):
                    continue  # queueing at the exit
                admitted[eid] = admitted.get(eid, 0) + 1
            if occupied.get(nxt, 0) >= 2:
                continue  # congestion: wait one tick
            occupied[a.pos] -= 1
            occupied[nxt] = occupied.get(nxt, 0) + 1
            a.pos = nxt
            a.route.pop(0)
            a.steps += 1
            if eid is not None:
                a.status = "safe"
                self.log("EVACUATED", f"{a.id} left through {self.grid.exit_names.get(eid, eid)}")
        return self.snapshot()

    def run(self, max_ticks: int = 200) -> dict:
        while self.hazard.state.tick < max_ticks and any(a.status == "evacuating" for a in self.agents):
            self.step()
        return self.snapshot()

    def snapshot(self) -> dict:
        counts = {"evacuating": 0, "safe": 0, "trapped": 0}
        for a in self.agents:
            counts[a.status] += 1
        st = self.hazard.state
        return {
            "tick": st.tick,
            "version": self.version,
            "counts": counts,
            "fire": [[c[0], c[1], round(v, 2)] for c, v in st.fire.items()],
            "smoke": [[c[0], c[1], v] for c, v in st.smoke.items() if v > 0.05],
            "agents": [a.to_dict() for a in self.agents],
            "events": self.events[-30:],
        }
