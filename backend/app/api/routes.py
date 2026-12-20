"""REST API consumed by the RESQ frontend."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.algorithms.astar import ALGORITHMS, astar_time_aware
from app.algorithms.bfs import bfs
from app.algorithms.csp import Task, Team, solve
from app.algorithms.optimizers import Problem, genetic_algorithm, hill_climbing, simulated_annealing
from app.core.grid import Grid
from app.database import db
from app.reasoning.kb import KnowledgeBase, fmt, parse_atom, parse_rule
from app.routing.roads import RoadNetwork
from app.simulation.evacuation import EvacuationSimulation
from app.simulation.hazard import fire_eta

SAMPLES = Path(__file__).resolve().parents[3] / "sample_scenarios"
router = APIRouter(prefix="/api")


def sample(name: str) -> dict:
    return json.loads((SAMPLES / name).read_text())


def grid_from(bp: Optional[dict]) -> tuple[dict, Grid]:
    bp = bp or sample("blueprint_block_c.json")
    try:
        return bp, Grid.from_blueprint(bp)
    except (KeyError, ValueError) as exc:
        raise HTTPException(422, f"Invalid blueprint: {exc}")


def check_cell(grid: Grid, c: list[int], label: str) -> tuple[int, int]:
    cell = (int(c[0]), int(c[1]))
    if not grid.in_bounds(cell):
        raise HTTPException(422, f"{label} {c} is outside the map")
    if not grid.walkable(cell):
        raise HTTPException(422, f"{label} {c} is a wall")
    return cell


# ---------------------------------------------------------------- models
class RouteRequest(BaseModel):
    blueprint: Optional[dict] = None
    start: list[int] = Field(..., min_length=2, max_length=2)
    exits: Optional[list[str]] = None
    blocked: list[list[int]] = []
    fire: list[list[float]] = []      # [x, y, intensity]
    smoke: list[list[float]] = []     # [x, y, value]
    algorithms: list[Literal["bfs", "dfs", "greedy", "astar", "hazard"]] = ["bfs", "dfs", "greedy", "astar"]
    margin: float = 2.0
    spread_p: float = Field(0.16, gt=0.0, le=1.0)
    include_trace: bool = False


class SimRequest(BaseModel):
    blueprint: Optional[dict] = None
    seed: int = 42
    ticks: int = Field(150, ge=1, le=600)
    exits: Optional[list[str]] = None
    margin: float = 2.0


class TeamIn(BaseModel):
    id: str
    name: str
    capabilities: list[str]
    capacity: int = Field(1, ge=1, le=5)
    available: bool = True
    position: list[int]


class TaskIn(BaseModel):
    id: str
    name: str
    required: str
    priority: int = Field(..., ge=1, le=5)
    position: list[int]


class AllocateRequest(BaseModel):
    blueprint: Optional[dict] = None
    teams: list[TeamIn]
    tasks: list[TaskIn]
    forward_checking: bool = True
    optimizer: Literal["none", "hill", "annealing", "genetic"] = "genetic"
    seed: int = 7


class ReasonRequest(BaseModel):
    facts: list[str]
    rules: Optional[list[str]] = None
    query: Optional[str] = None


class DispatchRequest(BaseModel):
    closed: list[str] = []
    traffic: float = Field(1.0, ge=0.2, le=1.6)


class ScenarioIn(BaseModel):
    name: str
    emergency_type: str = "fire"
    config: dict


# ---------------------------------------------------------------- endpoints
@router.get("/health")
def health():
    return {"status": "ok", "engine": "python", "algorithms": list(ALGORITHMS) + ["hazard"]}


@router.get("/samples/{kind}")
def get_sample(kind: Literal["blueprint", "city"]):
    return sample("blueprint_block_c.json" if kind == "blueprint" else "city_district.json")


@router.post("/routes/compare")
def compare_routes(req: RouteRequest):
    bp, grid = grid_from(req.blueprint)
    start = check_cell(grid, req.start, "start")
    unknown = set(req.exits or []) - set(grid.exits)
    if unknown:
        raise HTTPException(422, f"Unknown exits: {sorted(unknown)}")
    goals = grid.goal_cells(req.exits)
    burning = {(int(x), int(y)) for x, y, v in req.fire if v >= 0.2}
    smoke = {(int(x), int(y)): v for x, y, v in req.smoke}
    blocked = {(int(x), int(y)) for x, y in req.blocked} | burning
    out = []
    for name in req.algorithms:
        if name == "hazard":
            eta = fire_eta(grid, burning, req.spread_p) if burning else {}
            r = astar_time_aware(grid, start, goals, eta, smoke, blocked, req.margin)
        else:
            r = ALGORITHMS[name](grid, start, goals, blocked)
        d = r.to_dict(req.include_trace)
        d["exit"] = grid.exit_of(tuple(r.path[-1])) if r.found else None
        out.append(d)
        db.log_run(r.algorithm, {k: d[k] for k in ("found", "cost", "steps", "nodes_expanded", "runtime_ms")},
                   {"start": list(start)})
    return {"results": out, "goal_count": len(goals)}


@router.post("/simulations/run")
def run_simulation(req: SimRequest):
    bp, _ = grid_from(req.blueprint)
    sim = EvacuationSimulation(bp, seed=req.seed, margin=req.margin, available_exits=req.exits)
    timeline = []
    while sim.hazard.state.tick < req.ticks and any(a.status == "evacuating" for a in sim.agents):
        snap = sim.step()
        timeline.append({"tick": snap["tick"], **snap["counts"], "burning": len(snap["fire"])})
    final = sim.snapshot()
    final["timeline"] = timeline
    final["events"] = sim.events
    db.log_event("SIMULATION_RUN", {"seed": req.seed, "counts": final["counts"], "ticks": final["tick"]})
    return final


@router.post("/rescue/allocate")
def allocate(req: AllocateRequest):
    bp, grid = grid_from(req.blueprint)
    teams = [Team(t.id, t.name, t.capabilities, t.capacity, t.available, tuple(t.position)) for t in req.teams]
    tasks = [Task(t.id, t.name, t.required, t.priority, tuple(t.position)) for t in req.tasks]
    travel = {}
    for tm in teams:
        start = check_cell(grid, list(tm.position), f"team {tm.id}")
        for tk in tasks:
            goal = check_cell(grid, list(tk.position), f"task {tk.id}")
            r = bfs(grid, start, {goal})
            if r.found:
                travel[(tm.id, tk.id)] = float(len(r.path) - 1)
    csp = solve(teams, tasks, travel, req.forward_checking)
    problem = Problem(teams, tasks, travel)
    initial_cost = problem.cost(csp.assignment)
    opt = None
    if req.optimizer == "hill":
        opt = hill_climbing(problem, csp.assignment, seed=req.seed)
    elif req.optimizer == "annealing":
        opt = simulated_annealing(problem, csp.assignment, seed=req.seed)
    elif req.optimizer == "genetic":
        opt = genetic_algorithm(problem, csp.assignment, seed=req.seed)
    result = {
        "csp": {"method": csp.method, "assignment": csp.assignment, "complete": csp.complete,
                "backtracks": csp.backtracks, "nodes": csp.nodes, "pruned": csp.pruned,
                "runtime_ms": csp.runtime_ms, "domains": csp.domains, "trace": csp.trace,
                "cost": initial_cost},
        "optimizer": opt,
        "travel": {f"{a}|{b}": v for (a, b), v in travel.items()},
    }
    db.log_run("CSP", {"cost": initial_cost, "backtracks": csp.backtracks}, seed=req.seed)
    if opt:
        db.log_run(opt["method"], {"cost": opt["cost"], "runtime_ms": opt["runtime_ms"]}, seed=req.seed)
    return result


@router.post("/reasoning/query")
def reason(req: ReasonRequest):
    kb = KnowledgeBase.default() if req.rules is None else KnowledgeBase(
        rules=[parse_rule(f"R{i + 1}", r) for i, r in enumerate(req.rules)])
    try:
        for f in req.facts:
            kb.tell(parse_atom(f))
    except ValueError as exc:
        raise HTTPException(422, f"Could not parse fact: {exc}")
    proof = kb.backward_chain(parse_atom(req.query)) if req.query else None
    trace = kb.forward_chain()
    derived = [{"fact": fmt(f), **j} for f, j in kb.facts.items() if j["source"] != "asserted"]
    return {"trace": trace, "derived": derived, "proof": proof}


@router.post("/outdoor/dispatch")
def dispatch(req: DispatchRequest):
    net = RoadNetwork(sample("city_district.json"))
    unknown = set(req.closed) - set(net.edges)
    if unknown:
        raise HTTPException(422, f"Unknown roads: {sorted(unknown)}")
    return {"units": net.dispatch(set(req.closed), req.traffic)}


@router.post("/scenarios")
def create_scenario(s: ScenarioIn):
    return {"scenario_id": db.save_scenario(s.name, s.emergency_type, s.config)}


@router.get("/scenarios")
def scenarios():
    return db.list_scenarios()


@router.get("/scenarios/{sid}")
def scenario(sid: int):
    s = db.get_scenario(sid)
    if not s:
        raise HTTPException(404, "Scenario not found")
    return s


@router.get("/runs")
def runs():
    return db.recent_runs()
