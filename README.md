# RESQ — Intelligent Disaster Management and Evacuation Simulation

RESQ simulates a building fire and uses classical AI to get everyone out safely. It reads a floor-plan image, models how fire and smoke spread, and routes each occupant to an open exit with a hazard-aware A* search that stays ahead of the fire. When conditions change, routes are recalculated. Outside the building, it routes fire engines, ambulances and police through a 3D city map, taking traffic and road closures into account.

It was built as an Artificial Intelligence course project (AAT). All the algorithms are written from scratch in the project code, with no solver libraries.

> **Academic simulation only.** Fire behaviour, walking speeds, exit capacities and response times are synthetic, configurable assumptions. Do not use RESQ to direct people in a real emergency.

![Indoor evacuation in split view](docs/screenshots/indoor_split.jpg)

## Features

**Indoor evacuation**
- **Blueprint intake:** upload a floor-plan image (dark walls, green exits, red fire mark) and RESQ scans it into a navigable grid. You can also load a RESQ JSON plan or the built-in sample.
- **Fire and smoke model:** fire spreads as a stochastic cellular automaton and smoke diffuses through the plan. A multi-source Dijkstra estimates when the fire will reach each cell.
- **Hazard-aware A\*:** a cell is only entered if the fire is forecast to arrive later than the occupant. Routes through smoke cost more.
- **Multi-agent simulation:** occupants take time to react, exits admit a limited number of people per step, corridors can congest, and a monitoring agent triggers replanning.
- **Live changes:** add fire, block passages or close exits mid-run. A scripted demo closes a stairwell, drops debris and starts a second fire.
- **2D, 3D and split views:** the 3D interior shows particle fire and smoke and animated route arrows. A follow camera walks one occupant's route, and a timeline scrubber replays the run.

**Outdoor response**
- **3D district map:** shows the burning building, fire stations, hospitals and a police station. Mouse controls work like Google Maps: drag to rotate, right-drag to pan, scroll to zoom. There are top, side and 3D views.
- **Vehicle routing:** time-based A* routes each unit, and the nearest station is chosen by arrival time.
- **Interactive conditions:** click a road to close it, switch between off-peak, normal and peak traffic, and turn on a green corridor (signal pre-emption).
- **Incident panel:** building details, live arrival times, emergency contacts (112, 101, 108, 100, 1077), receiving hospitals, and occupant counts linked from the indoor run.

**Analysis**
- **Algorithm lab:** runs BFS, DFS, Greedy best-first, A* and hazard-aware A* from the same start cell. It shows which nodes each one explored, plus charts and a properties table.
- **Rescue coordination:** a constraint satisfaction problem (backtracking with MRV and forward checking) assigns teams to tasks. Hill climbing, simulated annealing and a genetic algorithm then improve the plan.
- **Knowledge base:** facts come from the live scenario. Forward chaining keeps a justification for every derived fact, and backward chaining shows a proof tree.
- **Reports:** a session summary with charts, plus JSON and CSV export and print to PDF.

| | |
|---|---|
| ![3D interior](docs/screenshots/indoor_3d.jpg) | ![Outdoor response](docs/screenshots/outdoor_3d.jpg) |
| ![Algorithm lab](docs/screenshots/algorithm_lab.jpg) | ![Rescue coordination](docs/screenshots/rescue.jpg) |
| ![Blueprint scan](docs/screenshots/blueprint_scan.jpg) | ![Knowledge base](docs/screenshots/knowledge.jpg) |

## Results on the sample building

These numbers come from 61 occupants and 4 exits in a 48 x 30 grid of 1.5 m cells.

| Algorithm | Mean steps | Mean nodes expanded | Shortest route found |
|---|---|---|---|
| BFS | 15.5 | 202.8 | 100% |
| DFS | 72.8 | 99.7 | 1.6% |
| Greedy best-first | 18.4 | 30.9 | 63.9% |
| A* | 15.5 | 51.0 | 100% |

- **Search efficiency:** A* matches BFS on route length while expanding about 75% fewer nodes.
- **Safety under fire:** after the fire had burned for 30 s, the hazard-aware A* produced no route through the forecast fire front. Standard DFS produced 33 such routes.
- **Rescue planning:** the optimisers cut the rescue allocation objective by 16.7% compared with the first feasible CSP solution, without breaking any constraint.

## Quick start

### Run without installing anything
Open **`RESQ_Offline.html`** in any modern browser. It is a single self-contained file that runs the TypeScript copy of the engine.

### Full app with the Python backend
Requires Python 3.11 or newer.

**Windows:** double-click `run_resq.bat`.

**macOS or Linux:**
```bash
./run_resq.sh
```

**Manual setup:**
```bash
cd backend
python -m venv .venv
.venv\Scripts\activate            # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python -m uvicorn app.main:app --reload
```

- App: http://127.0.0.1:8000
- Interactive API docs: http://127.0.0.1:8000/docs

The backend serves the prebuilt interface from `frontend/dist`. When it is running, the sidebar shows "Python backend connected" and the Algorithm lab, Rescue coordination and Knowledge base screens use the Python engine.

### Frontend development (optional)
Requires Node.js 18 or newer.
```bash
cd frontend
npm install
npm run dev              # http://localhost:5173, proxies /api to the backend
npm run build            # rebuild frontend/dist
npm run build:offline    # rebuild the single-file offline version
```

### Tests
```bash
cd backend
python -m pytest -q
```

## Tech stack

| Layer | Technology |
|---|---|
| AI engine | Python 3.11+: search, CSP, optimisation, rule engine, simulation |
| API | FastAPI with typed Pydantic models |
| Storage | SQLite (scenarios, algorithm runs, events) |
| Frontend | React 18, TypeScript, Vite |
| 3D | three.js with custom particle shaders |
| Offline | TypeScript port of the engine, bundled into one HTML file |
| Tests | pytest |

## Project structure

```
backend/
  app/
    algorithms/   bfs.py  dfs.py  greedy.py  astar.py  csp.py  optimizers.py
    simulation/   hazard.py (fire + smoke + forecast)  evacuation.py (agents)
    reasoning/    kb.py (forward / backward chaining)
    routing/      roads.py (emergency vehicle A*)
    database/     db.py (SQLite)
    api/          routes.py (REST endpoints)
  tests/          test_core.py
  scripts/        generate_samples.py
frontend/
  src/engine/     TypeScript engine (used offline)
  src/components/ Plan2D, Indoor3D, City3D, charts
  src/views/      Overview, Indoor, Outdoor, Lab, Rescue, Knowledge, Reports
sample_scenarios/ sample blueprint (JSON + PNG) and city district
documentation/    project report (AAT format)
RESQ_Offline.html single-file offline build
```

## API overview

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Engine status |
| GET | `/api/samples/{blueprint\|city}` | Sample data |
| POST | `/api/routes/compare` | Run BFS, DFS, Greedy, A* or hazard-aware A* |
| POST | `/api/simulations/run` | Run a full evacuation simulation |
| POST | `/api/rescue/allocate` | Solve the CSP and optimise the allocation |
| POST | `/api/reasoning/query` | Forward chaining plus a backward-chaining proof |
| POST | `/api/outdoor/dispatch` | Route emergency units to the incident |
| POST/GET | `/api/scenarios` | Save and list scenarios |

## How the hazard-aware route works

```
eta(cell)  = multi-source Dijkstra from burning cells, 1 / spread_probability ticks per cell
cost(m, t) = none              if eta(m) <= t + margin      (the fire gets there first)
             none              if smoke(m) >= 0.75          (untenable in the model)
             1 + 6 * smoke(m)  otherwise
h(n)       = Manhattan distance to the nearest open exit (admissible)
```

If no route satisfies these rules, RESQ reports `NO_VALID_ROUTE` instead of inventing one.

## Limitations

- **Single floor:** there are no stairs between levels.
- **Simplified models:** the fire, smoke and walking models are simplified and not calibrated.
- **No live data:** there are no live sensors and no connection to emergency services.
- **Synthetic data:** the district, station names and phone numbers are made up for the simulation.

## References

- S. Russell and P. Norvig, *Artificial Intelligence: A Modern Approach*, 4th ed.
- P. E. Hart, N. J. Nilsson and B. Raphael, "A Formal Basis for the Heuristic Determination of Minimum Cost Paths", 1968.
- S. Kirkpatrick, C. D. Gelatt and M. P. Vecchi, "Optimization by Simulated Annealing", 1983.
