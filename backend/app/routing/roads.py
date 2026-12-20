"""Outdoor response routing on the road network.

Travel time on a road segment (minutes):
    t = length_m / (speed_kmh * 1000/60 * (1 - 0.7 * congestion))
Closed roads are removed. A* uses straight-line distance divided by the
fastest speed in the network as its heuristic, which never overestimates.
Dispatch compares every station of the required type and sends the unit with
the lowest estimated arrival time.
"""
from __future__ import annotations

import heapq
import math
import time

SCALE_M = 4.0  # 1 map unit = 4 metres in the simulated district


class RoadNetwork:
    def __init__(self, city: dict):
        self.city = city
        self.nodes = {n["id"]: (n["x"], n["z"]) for n in city["nodes"]}
        self.edges = {e["id"]: e for e in city["edges"]}
        self.adj: dict[str, list[tuple[str, dict]]] = {n: [] for n in self.nodes}
        for e in city["edges"]:
            self.adj[e["a"]].append((e["b"], e))
            self.adj[e["b"]].append((e["a"], e))
        self.vmax = max(e["speed"] for e in city["edges"])

    @staticmethod
    def minutes(e: dict, traffic: float = 1.0, emergency: bool = True) -> float:
        cong = min(0.95, e["congestion"] * traffic)
        if emergency:
            cong *= 0.6  # vehicles with sirens get partial right of way
        speed = e["speed"] * 1000 / 60 * (1 - 0.7 * cong)
        return e["length"] * SCALE_M / speed

    def heuristic(self, a: str, b: str) -> float:
        (ax, az), (bx, bz) = self.nodes[a], self.nodes[b]
        return math.hypot(ax - bx, az - bz) * SCALE_M / (self.vmax * 1000 / 60)

    def route(self, src: str, dst: str, closed: set[str] = frozenset(), traffic: float = 1.0) -> dict:
        t0 = time.perf_counter()
        g = {src: 0.0}
        parent: dict[str, tuple[str, str] | None] = {src: None}
        heap = [(self.heuristic(src, dst), src)]
        expanded = 0
        closed_set = set()
        while heap:
            _, cur = heapq.heappop(heap)
            if cur in closed_set:
                continue
            closed_set.add(cur)
            expanded += 1
            if cur == dst:
                break
            for nxt, e in self.adj[cur]:
                if e["id"] in closed:
                    continue
                ng = g[cur] + self.minutes(e, traffic)
                if ng < g.get(nxt, float("inf")):
                    g[nxt] = ng
                    parent[nxt] = (cur, e["id"])
                    heapq.heappush(heap, (ng + self.heuristic(nxt, dst), nxt))
        if dst not in parent:
            return {"found": False, "status": "NO_VALID_ROUTE", "expanded": expanded}
        nodes, edges = [dst], []
        while parent[nodes[-1]] is not None:
            p, eid = parent[nodes[-1]]
            nodes.append(p)
            edges.append(eid)
        nodes.reverse(); edges.reverse()
        dist = sum(self.edges[e]["length"] for e in edges) * SCALE_M
        return {"found": True, "nodes": nodes, "edges": edges, "eta_min": round(g[dst], 2),
                "distance_km": round(dist / 1000, 2), "expanded": expanded,
                "runtime_ms": round((time.perf_counter() - t0) * 1000, 3),
                "segments": [{"edge": e, "name": self.edges[e]["name"],
                              "congestion": min(0.95, self.edges[e]["congestion"] * traffic)} for e in edges]}

    def dispatch(self, closed: set[str] = frozenset(), traffic: float = 1.0) -> list[dict]:
        target = self.city["incident"]["accessNode"]
        out = []
        for kind in ("fire", "hospital", "police"):
            options = []
            for f in self.city["facilities"]:
                if f["type"] != kind:
                    continue
                r = self.route(f["node"], target, closed, traffic)
                if r["found"]:
                    options.append((r["eta_min"], f, r))
            options.sort(key=lambda x: x[0])
            if options:
                eta, f, r = options[0]
                out.append({"type": kind, "facility": f["name"], "unit": f["units"][0], **r,
                            "alternatives": [{"facility": o[1]["name"], "eta_min": o[0]} for o in options[1:]]})
        return out
