# RESQ - Intelligent Disaster Management and Evacuation Simulation

Academic AI project. RESQ models a building fire, routes every occupant to a safe exit with
hazard-aware A*, and routes fire, ambulance and police units through a 3D city district.

All hazard behaviour, walking speeds, capacities and response times are synthetic simulation
assumptions. Do not use RESQ to direct people in a real emergency.

## Quick start (Windows)

Double-click `run_resq.bat`. It creates a Python virtual environment, installs the backend
requirements, starts the server and opens http://127.0.0.1:8000 in your browser.

Requires Python 3.11 or newer.

## Manual start

```
cd backend
python -m venv .venv
.venv\Scripts\activate          (macOS/Linux: source .venv/bin/activate)
pip install -r requirements.txt
python -m uvicorn app.main:app --reload
```

Open http://127.0.0.1:8000. The prebuilt interface in `frontend/dist` is served by the backend.

Interactive API documentation: http://127.0.0.1:8000/docs

## Frontend development (optional)

Requires Node.js 18+.

```
cd frontend
npm install
npm run dev              # http://localhost:5173, proxies /api to the backend
npm run build            # rebuilds frontend/dist
npm run build:offline    # one self-contained file: frontend/dist-offline/index.html
```

## Tests

```
cd backend
python -m pytest -q
```

## Offline version

`RESQ_Offline.html` runs anywhere with no installation: double-click it. It uses the
in-browser TypeScript engine (same algorithms as the Python backend).

## Project layout

```
backend/app/algorithms   bfs.py, dfs.py, greedy.py, astar.py, csp.py, optimizers.py
backend/app/simulation   hazard.py (fire + smoke model), evacuation.py (multi-agent)
backend/app/reasoning    kb.py (forward and backward chaining)
backend/app/routing      roads.py (emergency vehicle A* on the road graph)
backend/app/database     db.py (SQLite: scenarios, algorithm runs, events)
backend/app/api          routes.py (REST API)
backend/tests            pytest suite
frontend/src/engine      TypeScript port of the engine (used offline)
frontend/src/components  2D plan renderer, 3D interior, 3D city
frontend/src/views       Overview, Indoor, Outdoor, Lab, Rescue, Knowledge, Reports
sample_scenarios         sample blueprint (JSON + PNG) and city district
```

## Using the demo

1. Indoor evacuation: choose "Use sample blueprint", or upload `sample_scenarios/blueprint_block_c.png`
   to see the scanner turn an image into a grid. Press "Start evacuation".
2. Switch between 2D plan, 3D interior and Split. "Follow occupant" walks the camera along a route.
3. Use the tools to add fire, block passages or close exits mid-run; routes are replanned.
4. Outdoor response: drag to rotate, right-drag to pan, scroll to zoom. Click a road to close it.
5. Algorithm lab, Rescue coordination and Knowledge base expose the classical AI parts.
6. Reports exports JSON, CSV or a printable summary.
