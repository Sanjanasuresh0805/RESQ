"""Generates the sample scenarios shipped with RESQ.

    python scripts/generate_samples.py

Outputs (in ../sample_scenarios):
    blueprint_block_c.json   floor plan used by the indoor simulation
    blueprint_block_c.png    the same floor plan drawn as a blueprint image
    city_district.json       road network and buildings for the outdoor view

Everything here is synthetic demonstration data.
"""
from __future__ import annotations

import json
import math
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "sample_scenarios"

W, H = 48, 30


# --------------------------------------------------------------------------
# Indoor floor plan
# --------------------------------------------------------------------------
def build_blueprint() -> dict:
    g = [["." for _ in range(W)] for _ in range(H)]

    def wall_h(y, x0, x1):
        for x in range(x0, x1 + 1):
            g[y][x] = "#"

    def wall_v(x, y0, y1):
        for y in range(y0, y1 + 1):
            g[y][x] = "#"

    def door(x, y):
        g[y][x] = "."

    # outer shell
    wall_h(0, 0, W - 1)
    wall_h(H - 1, 0, W - 1)
    wall_v(0, 0, H - 1)
    wall_v(W - 1, 0, H - 1)

    # corridor walls (main corridor y=13..15, spine corridor x=22..24)
    wall_h(12, 0, 21); wall_h(12, 25, W - 1)
    wall_h(16, 0, 21); wall_h(16, 25, W - 1)
    wall_v(21, 0, 12); wall_v(25, 0, 12)
    wall_v(21, 16, H - 1); wall_v(25, 16, H - 1)

    # north-west rooms
    wall_v(7, 0, 12); wall_v(14, 0, 12)
    wall_h(6, 7, 14)                      # server room / store split
    # north-east rooms
    wall_v(36, 0, 12)
    wall_h(6, 36, W - 1)
    # south-west rooms
    wall_v(11, 16, H - 1)
    # south-east rooms
    wall_v(39, 16, H - 1)
    wall_h(23, 39, W - 1)

    # doors onto the main corridor
    for x, y in [(4, 12), (11, 12), (18, 12), (29, 12), (33, 12), (41, 12),
                 (5, 16), (16, 16), (29, 16), (35, 16), (43, 16)]:
        door(x, y)
    # internal and side doors
    for x, y in [(10, 6), (43, 6), (36, 9), (21, 4), (25, 8), (21, 22),
                 (25, 20), (39, 26), (11, 24), (14, 3), (39, 19)]:
        door(x, y)

    # exits (stairwells and main entrance)
    exits = [
        {"id": "E1", "name": "West Stairwell", "cells": [[0, 13], [0, 14], [0, 15]]},
        {"id": "E2", "name": "East Stairwell", "cells": [[47, 13], [47, 14], [47, 15]]},
        {"id": "E3", "name": "North Fire Exit", "cells": [[22, 0], [23, 0], [24, 0]]},
        {"id": "E4", "name": "Main Entrance", "cells": [[22, 29], [23, 29], [24, 29]]},
    ]
    for e in exits:
        for x, y in e["cells"]:
            g[y][x] = "E"
        e["capacity"] = 3  # simulated persons per tick

    rooms = [
        {"id": "LAB201", "name": "Computer Lab 201", "rect": [1, 1, 6, 11]},
        {"id": "SRV", "name": "Server Room", "rect": [8, 1, 13, 5]},
        {"id": "STORE", "name": "Records Store", "rect": [8, 7, 13, 11]},
        {"id": "LAB202", "name": "Electronics Lab 202", "rect": [15, 1, 20, 11]},
        {"id": "SEM", "name": "Seminar Hall", "rect": [26, 1, 35, 11]},
        {"id": "FAC", "name": "Faculty Office", "rect": [37, 1, 46, 5]},
        {"id": "LOUNGE", "name": "Staff Lounge", "rect": [37, 7, 46, 11]},
        {"id": "CR204", "name": "Classroom 204", "rect": [1, 17, 10, 28]},
        {"id": "LIB", "name": "Library", "rect": [12, 17, 20, 28]},
        {"id": "CAFE", "name": "Cafeteria", "rect": [26, 17, 38, 28]},
        {"id": "WC", "name": "Restrooms", "rect": [40, 17, 46, 22]},
        {"id": "ELEC", "name": "Electrical Room", "rect": [40, 24, 46, 28]},
        {"id": "CORW", "name": "West Corridor", "rect": [1, 13, 21, 15]},
        {"id": "CORE", "name": "East Corridor", "rect": [25, 13, 46, 15]},
        {"id": "SPINE", "name": "Central Spine", "rect": [22, 1, 24, 28]},
    ]

    rng = random.Random(7)
    occupants = []
    weights = {"LAB201": 7, "LAB202": 6, "SEM": 12, "FAC": 4, "LOUNGE": 3, "CR204": 9,
               "LIB": 6, "CAFE": 8, "STORE": 1, "SRV": 1, "CORW": 2, "CORE": 2}
    oid = 1
    for room in rooms:
        n = weights.get(room["id"], 0)
        x0, y0, x1, y1 = room["rect"]
        placed = 0
        while placed < n:
            x, y = rng.randint(x0, x1), rng.randint(y0, y1)
            if g[y][x] == "." and not any(o["pos"] == [x, y] for o in occupants):
                occupants.append({"id": f"P{oid:02d}", "pos": [x, y], "room": room["id"]})
                oid += 1
                placed += 1

    return {
        "id": "block-c-floor-2",
        "name": "Halcyon Engineering Block C - Floor 2",
        "width": W,
        "height": H,
        "cellSizeMetres": 1.5,
        "rows": ["".join(r) for r in g],
        "exits": exits,
        "rooms": rooms,
        "fireOrigin": [10, 3],
        "occupants": occupants,
        "note": "Synthetic floor plan for simulation only.",
    }


def draw_blueprint_png(bp: dict, path: Path) -> None:
    from PIL import Image, ImageDraw, ImageFont

    cs = 20
    margin_top, margin = 70, 40
    img = Image.new("RGB", (W * cs + margin * 2, H * cs + margin_top + margin + 30), (250, 250, 247))
    d = ImageDraw.Draw(img)
    try:
        f_title = ImageFont.truetype("DejaVuSans-Bold.ttf", 20)
        f_small = ImageFont.truetype("DejaVuSans.ttf", 11)
    except OSError:
        f_title = f_small = ImageFont.load_default()

    ox, oy = margin, margin_top
    # faint drafting grid (light enough to be ignored by the scanner)
    for x in range(W + 1):
        d.line([(ox + x * cs, oy), (ox + x * cs, oy + H * cs)], fill=(228, 232, 236))
    for y in range(H + 1):
        d.line([(ox, oy + y * cs), (ox + W * cs, oy + y * cs)], fill=(228, 232, 236))

    for y, row in enumerate(bp["rows"]):
        for x, c in enumerate(row):
            box = [ox + x * cs, oy + y * cs, ox + (x + 1) * cs - 1, oy + (y + 1) * cs - 1]
            if c == "#":
                d.rectangle(box, fill=(34, 38, 44))
            elif c == "E":
                d.rectangle(box, fill=(46, 160, 96))

    fx, fy = bp["fireOrigin"]
    d.ellipse([ox + fx * cs + 3, oy + fy * cs + 3, ox + (fx + 1) * cs - 3, oy + (fy + 1) * cs - 3],
              fill=(214, 64, 48))

    for room in bp["rooms"]:
        if room["id"].startswith("COR") or room["id"] == "SPINE":
            continue
        x0, y0, x1, y1 = room["rect"]
        cx = ox + (x0 + x1 + 1) * cs / 2
        cy = oy + (y0 + y1 + 1) * cs / 2
        d.text((cx, cy), room["name"], fill=(150, 158, 168), font=f_small, anchor="mm")

    d.text((margin, 22), bp["name"].upper(), fill=(150, 158, 168), font=f_title)
    d.text((margin, H * cs + margin_top + 14),
           "Legend: dark = wall   green = exit   red dot = reported fire origin   "
           "grid = 1.5 m   synthetic plan for RESQ simulation",
           fill=(150, 158, 168), font=f_small)
    img.save(path)


# --------------------------------------------------------------------------
# Outdoor city district
# --------------------------------------------------------------------------
STREET_NAMES_X = ["Lakeview Road", "Hosur Main Road", "Temple Street", "Station Road",
                  "Cubbon Avenue", "Outer Ring Road", "Palace Road"]
STREET_NAMES_Z = ["1st Cross", "Sarjapur Road", "Church Street", "Brigade Road",
                  "Residency Road", "Mill Road", "Ashoka Avenue", "Infantry Road", "Market Lane"]


def build_city() -> dict:
    rng = random.Random(21)
    nx, nz, sp = 9, 7, 90.0
    nodes = []
    idx = {}
    for j in range(nz):
        for i in range(nx):
            jitter = 0 if i in (0, nx - 1) or j in (0, nz - 1) else 9
            x = (i - (nx - 1) / 2) * sp + rng.uniform(-jitter, jitter)
            z = (j - (nz - 1) / 2) * sp + rng.uniform(-jitter, jitter)
            nid = f"N{j}{i}"
            idx[(i, j)] = nid
            nodes.append({"id": nid, "x": round(x, 1), "z": round(z, 1)})
    pos = {n["id"]: (n["x"], n["z"]) for n in nodes}

    edges = []
    skip = {((2, 1), (3, 1)), ((5, 4), (5, 5)), ((6, 2), (6, 3)), ((1, 4), (2, 4)), ((3, 5), (4, 5))}

    def add(a, b, name, speed, kind):
        if (a, b) in skip or (b, a) in skip:
            return
        na, nb = idx[a], idx[b]
        (ax, az), (bx, bz) = pos[na], pos[nb]
        length = math.hypot(ax - bx, az - bz)
        base = rng.uniform(0.05, 0.45) if kind != "arterial" else rng.uniform(0.25, 0.7)
        edges.append({"id": f"R{len(edges):03d}", "a": na, "b": nb, "name": name,
                      "length": round(length, 1), "speed": speed, "kind": kind,
                      "congestion": round(base, 2)})

    for j in range(nz):
        for i in range(nx - 1):
            arterial = j == 3
            add((i, j), (i + 1, j), STREET_NAMES_X[j], 60 if arterial else 40,
                "arterial" if arterial else "street")
    for i in range(nx):
        for j in range(nz - 1):
            arterial = i == 4
            add((i, j), (i, j + 1), STREET_NAMES_Z[i], 60 if arterial else 40,
                "arterial" if arterial else "street")

    # buildings inside each block
    buildings = []
    incident_block = (5, 2)
    for j in range(nz - 1):
        for i in range(nx - 1):
            corners = [pos[idx[(i, j)]], pos[idx[(i + 1, j)]], pos[idx[(i + 1, j + 1)]], pos[idx[(i, j + 1)]]]
            cx = sum(c[0] for c in corners) / 4
            cz = sum(c[1] for c in corners) / 4
            if (i, j) == incident_block:
                buildings.append({"id": "BLDG-INC", "x": round(cx, 1), "z": round(cz, 1),
                                  "w": 46, "d": 40, "h": 58, "kind": "incident"})
                continue
            if (i, j) in ((1, 1), (6, 4)):
                buildings.append({"id": f"PARK{i}{j}", "x": round(cx, 1), "z": round(cz, 1),
                                  "w": 60, "d": 56, "h": 0.6, "kind": "park"})
                continue
            n = rng.choice([1, 2, 2, 3, 4])
            slots = [(-1, -1), (1, -1), (-1, 1), (1, 1)]
            rng.shuffle(slots)
            for k in range(n):
                sx, sz = slots[k] if n > 1 else (0, 0)
                w = rng.uniform(18, 30) if n > 1 else rng.uniform(36, 50)
                dd = rng.uniform(18, 30) if n > 1 else rng.uniform(32, 46)
                h = rng.choice([8, 12, 16, 22, 28, 36, 48, 64]) * rng.uniform(0.8, 1.2)
                buildings.append({"id": f"B{i}{j}{k}", "x": round(cx + sx * 17, 1), "z": round(cz + sz * 17, 1),
                                  "w": round(w, 1), "d": round(dd, 1), "h": round(h, 1), "kind": "generic"})

    facilities = [
        {"id": "FS1", "type": "fire", "name": "Koramangala Fire Station", "node": idx[(0, 5)],
         "phone": "080-2553 1001", "units": ["Fire Engine FE-12", "Ladder LT-3"]},
        {"id": "FS2", "type": "fire", "name": "Indiranagar Fire Station", "node": idx[(8, 0)],
         "phone": "080-2528 4460", "units": ["Fire Engine FE-07"]},
        {"id": "H1", "type": "hospital", "name": "St. Martha City Hospital", "node": idx[(1, 0)],
         "phone": "080-4011 2200", "units": ["Ambulance ALS-21"]},
        {"id": "H2", "type": "hospital", "name": "Manipal Northside Hospital", "node": idx[(8, 6)],
         "phone": "080-2502 4444", "units": ["Ambulance ALS-08"]},
        {"id": "PS1", "type": "police", "name": "Ashok Nagar Police Station", "node": idx[(3, 6)],
         "phone": "080-2294 2585", "units": ["Patrol Unit HY-4"]},
    ]

    # incident access point: nearest node to the incident building
    inc = next(b for b in buildings if b["kind"] == "incident")
    access = min(nodes, key=lambda n: math.hypot(n["x"] - inc["x"], n["z"] - inc["z"]))

    return {
        "id": "district-east",
        "name": "East Business District (simulated)",
        "nodes": nodes,
        "edges": edges,
        "buildings": buildings,
        "facilities": facilities,
        "incident": {
            "buildingId": "BLDG-INC",
            "name": "Halcyon Engineering Block C",
            "address": "Plot 14, Outer Ring Road, Bengaluru 560103",
            "floors": 6,
            "affectedFloor": 2,
            "accessNode": access["id"],
            "type": "Structure fire",
        },
        "note": "Synthetic district for simulation only.",
    }


def main() -> None:
    OUT.mkdir(exist_ok=True)
    bp = build_blueprint()
    (OUT / "blueprint_block_c.json").write_text(json.dumps(bp, indent=1))
    draw_blueprint_png(bp, OUT / "blueprint_block_c.png")
    city = build_city()
    (OUT / "city_district.json").write_text(json.dumps(city, indent=1))
    print(f"blueprint: {len(bp['occupants'])} occupants, {len(bp['exits'])} exits")
    print(f"city: {len(city['nodes'])} nodes, {len(city['edges'])} roads, {len(city['buildings'])} buildings")


if __name__ == "__main__":
    main()
