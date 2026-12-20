"""SQLite persistence for scenarios, algorithm runs and simulation events."""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime
from pathlib import Path

DB_PATH = Path(__file__).resolve().parents[2] / "resq.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS scenarios (
    scenario_id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    emergency_type TEXT NOT NULL,
    config_json TEXT NOT NULL,
    scenario_version INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS algorithm_runs (
    run_id INTEGER PRIMARY KEY AUTOINCREMENT,
    scenario_id INTEGER,
    algorithm TEXT NOT NULL,
    parameters_json TEXT,
    metrics_json TEXT NOT NULL,
    random_seed INTEGER,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS simulation_events (
    event_id INTEGER PRIMARY KEY AUTOINCREMENT,
    scenario_id INTEGER,
    event_type TEXT NOT NULL,
    details_json TEXT,
    scenario_version INTEGER,
    created_at TEXT NOT NULL
);
"""


def connect(path: Path = DB_PATH) -> sqlite3.Connection:
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    con.executescript(SCHEMA)
    return con


def now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def save_scenario(name: str, emergency_type: str, config: dict) -> int:
    with connect() as con:
        cur = con.execute("INSERT INTO scenarios(name, emergency_type, config_json, created_at) VALUES (?,?,?,?)",
                          (name, emergency_type, json.dumps(config), now()))
        return cur.lastrowid


def get_scenario(sid: int) -> dict | None:
    with connect() as con:
        row = con.execute("SELECT * FROM scenarios WHERE scenario_id=?", (sid,)).fetchone()
        if not row:
            return None
        d = dict(row)
        d["config"] = json.loads(d.pop("config_json"))
        return d


def list_scenarios() -> list[dict]:
    with connect() as con:
        return [dict(r) for r in con.execute(
            "SELECT scenario_id, name, emergency_type, scenario_version, created_at FROM scenarios ORDER BY scenario_id DESC")]


def log_run(algorithm: str, metrics: dict, params: dict | None = None, scenario_id: int | None = None,
            seed: int | None = None) -> None:
    with connect() as con:
        con.execute("INSERT INTO algorithm_runs(scenario_id, algorithm, parameters_json, metrics_json, random_seed, created_at)"
                    " VALUES (?,?,?,?,?,?)",
                    (scenario_id, algorithm, json.dumps(params or {}), json.dumps(metrics), seed, now()))


def recent_runs(limit: int = 50) -> list[dict]:
    with connect() as con:
        rows = con.execute("SELECT * FROM algorithm_runs ORDER BY run_id DESC LIMIT ?", (limit,)).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["metrics"] = json.loads(d.pop("metrics_json"))
            d["parameters"] = json.loads(d.pop("parameters_json") or "{}")
            out.append(d)
        return out


def log_event(event_type: str, details: dict, scenario_id: int | None = None, version: int = 0) -> None:
    with connect() as con:
        con.execute("INSERT INTO simulation_events(scenario_id, event_type, details_json, scenario_version, created_at)"
                    " VALUES (?,?,?,?,?)", (scenario_id, event_type, json.dumps(details), version, now()))
