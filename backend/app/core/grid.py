"""Grid environment model.

A floor plan is a W x H matrix of characters:
    '#'  wall (never traversable)
    '.'  accessible floor
    'E'  exit cell (a goal when its exit is available)

Each traversable cell is a graph node; edges join 4-neighbours.
Dynamic state (fire, smoke, closures) is kept outside the static plan so that
the same plan can back many scenarios.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Iterable

Cell = tuple[int, int]
DIRS: tuple[Cell, ...] = ((0, -1), (1, 0), (0, 1), (-1, 0))  # N E S W, fixed order


@dataclass
class Grid:
    width: int
    height: int
    rows: list[str]
    exits: dict[str, list[Cell]] = field(default_factory=dict)
    exit_names: dict[str, str] = field(default_factory=dict)
    rooms: list[dict] = field(default_factory=list)

    @classmethod
    def from_blueprint(cls, bp: dict) -> "Grid":
        rows = bp["rows"]
        if len(rows) != bp["height"] or any(len(r) != bp["width"] for r in rows):
            raise ValueError("Blueprint rows do not match declared width/height")
        exits = {e["id"]: [tuple(c) for c in e["cells"]] for e in bp.get("exits", [])}
        names = {e["id"]: e.get("name", e["id"]) for e in bp.get("exits", [])}
        return cls(bp["width"], bp["height"], rows, exits, names, bp.get("rooms", []))

    def in_bounds(self, c: Cell) -> bool:
        return 0 <= c[0] < self.width and 0 <= c[1] < self.height

    def kind(self, c: Cell) -> str:
        return self.rows[c[1]][c[0]]

    def walkable(self, c: Cell) -> bool:
        return self.in_bounds(c) and self.kind(c) != "#"

    def neighbours(self, c: Cell) -> Iterable[Cell]:
        x, y = c
        for dx, dy in DIRS:
            n = (x + dx, y + dy)
            if self.walkable(n):
                yield n

    def exit_of(self, c: Cell) -> str | None:
        for eid, cells in self.exits.items():
            if c in cells:
                return eid
        return None

    def room_of(self, c: Cell) -> str | None:
        x, y = c
        for r in self.rooms:
            x0, y0, x1, y1 = r["rect"]
            if x0 <= x <= x1 and y0 <= y <= y1:
                return r["id"]
        return None

    def goal_cells(self, available: Iterable[str] | None = None) -> set[Cell]:
        ids = self.exits.keys() if available is None else available
        return {c for eid in ids for c in self.exits.get(eid, [])}
