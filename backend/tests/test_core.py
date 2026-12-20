import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.algorithms.astar import astar, astar_time_aware
from app.algorithms.bfs import bfs
from app.algorithms.csp import Task, Team, is_valid, solve
from app.algorithms.dfs import dfs
from app.algorithms.greedy import greedy
from app.algorithms.optimizers import Problem, genetic_algorithm, hill_climbing, simulated_annealing
from app.core.grid import Grid
from app.main import app
from app.reasoning.kb import KnowledgeBase, parse_atom
from app.routing.roads import RoadNetwork
from app.simulation.evacuation import EvacuationSimulation
from app.simulation.hazard import fire_eta

SAMPLES = Path(__file__).resolve().parents[2] / "sample_scenarios"


def small(rows):
    w, h = len(rows[0]), len(rows)
    exits = [{"id": "E1", "cells": [[x, y] for y, r in enumerate(rows) for x, c in enumerate(r) if c == "E"]}]
    return Grid.from_blueprint({"width": w, "height": h, "rows": rows, "exits": exits})


OPEN = small(["#######",
              "#.....E",
              "#.###.#",
              "#.....#",
              "#######"])


@pytest.fixture(scope="module")
def bp():
    return json.loads((SAMPLES / "blueprint_block_c.json").read_text())


def test_bfs_shortest_edges():
    r = bfs(OPEN, (1, 3), OPEN.goal_cells())
    assert r.found and len(r.path) - 1 == 7


def test_astar_matches_bfs_on_unit_costs():
    g = OPEN.goal_cells()
    assert astar(OPEN, (1, 3), g).cost == bfs(OPEN, (1, 3), g).cost


def test_dfs_terminates_on_cycle():
    r = dfs(OPEN, (1, 1), OPEN.goal_cells())
    assert r.found and r.nodes_expanded <= 13


def test_greedy_finds_path():
    assert greedy(OPEN, (1, 3), OPEN.goal_cells()).found


def test_blocked_cells_never_used():
    blocked = {(5, 2)}
    r = astar(OPEN, (1, 3), OPEN.goal_cells(), blocked)
    assert r.found and not set(r.path) & blocked


def test_no_route_reported():
    r = astar(OPEN, (1, 3), OPEN.goal_cells(), {(5, 1), (5, 2)} | {(4, 1)})
    assert not r.found and r.status == "NO_VALID_ROUTE"


def test_start_is_goal():
    r = astar(OPEN, (6, 1), OPEN.goal_cells())
    assert r.found and r.path == [(6, 1)] and r.cost == 0


def test_unavailable_exit_excluded(bp):
    g = Grid.from_blueprint(bp)
    goals = g.goal_cells(["E2"])
    r = astar(g, (10, 14), goals)
    assert g.exit_of(r.path[-1]) == "E2"


def test_hazard_astar_avoids_forecast_fire(bp):
    g = Grid.from_blueprint(bp)
    eta = fire_eta(g, {(10, 14)})
    r = astar_time_aware(g, (4, 14), g.goal_cells(), eta, {})
    assert r.found
    for t, c in enumerate(r.path):
        assert eta.get(c, 1e9) > t + 2


def test_forward_chaining_and_proof():
    kb = KnowledgeBase.default()
    for f in ["Fire(SRV)", "Exit(E1)", "Available(E1)", "Exit(E3)", "Available(E3)", "Fire(E3)"]:
        kb.tell(parse_atom(f))
    kb.forward_chain()
    assert ("Dangerous", "SRV") in kb.facts
    assert ("CandidateExit", "E1") in kb.facts and ("CandidateExit", "E3") not in kb.facts
    assert kb.backward_chain(("CandidateExit", "E1"))["proved"]
    assert not kb.backward_chain(("CandidateExit", "E3"))["proved"]


def _rescue():
    teams = [Team("T1", "Engine", ["suppression"]), Team("T2", "Rescue", ["search", "medical"]),
             Team("T3", "Medic", ["medical"])]
    tasks = [Task("K1", "Suppress", "suppression", 5), Task("K2", "Search", "search", 4),
             Task("K3", "Treat", "medical", 3)]
    travel = {(tm.id, tk.id): float(abs(i - j) + 1) for i, tm in enumerate(teams) for j, tk in enumerate(tasks)}
    return teams, tasks, travel


def test_csp_respects_constraints():
    teams, tasks, travel = _rescue()
    res = solve(teams, tasks, travel)
    assert res.complete and is_valid(res.assignment, teams, tasks)
    assert res.assignment == {"K1": "T1", "K2": "T2", "K3": "T3"}


def test_csp_reports_unassignable():
    teams, tasks, travel = _rescue()
    tasks.append(Task("K4", "Hazmat", "hazmat", 5))
    res = solve(teams, tasks, travel)
    assert res.assignment["K4"] is None and not res.complete


def test_optimizers_keep_validity():
    teams, tasks, travel = _rescue()
    p = Problem(teams, tasks, travel)
    start = solve(teams, tasks, travel).assignment
    for fn in (hill_climbing, simulated_annealing, genetic_algorithm):
        out = fn(p, start)
        assert p.valid(out["assignment"]) and out["cost"] <= p.cost(start)


def test_simulation_evacuates_most(bp):
    snap = EvacuationSimulation(bp, seed=3).run(250)
    assert snap["counts"]["evacuating"] == 0
    assert snap["counts"]["safe"] >= len(bp["occupants"]) * 0.8


def test_road_dispatch_and_closure():
    city = json.loads((SAMPLES / "city_district.json").read_text())
    net = RoadNetwork(city)
    units = net.dispatch()
    assert {u["type"] for u in units} == {"fire", "hospital", "police"}
    first = units[0]
    closed = {first["edges"][-1]}
    rerouted = net.route(first["nodes"][0], city["incident"]["accessNode"], closed)
    assert rerouted["found"] and closed.isdisjoint(rerouted["edges"])


def test_api_roundtrip():
    c = TestClient(app)
    assert c.get("/api/health").json()["status"] == "ok"
    r = c.post("/api/routes/compare", json={"start": [4, 14]}).json()
    assert len(r["results"]) == 4 and all(x["found"] for x in r["results"])
    bad = c.post("/api/routes/compare", json={"start": [0, 0]})
    assert bad.status_code == 422
