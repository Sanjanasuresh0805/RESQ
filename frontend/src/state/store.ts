// Minimal shared store (useSyncExternalStore) for state used across screens.
import { useSyncExternalStore } from "react";
import sampleBlueprint from "../../../sample_scenarios/blueprint_block_c.json";
import sampleCity from "../../../sample_scenarios/city_district.json";
import { Blueprint } from "../engine/grid";
import { City, DispatchUnit } from "../engine/roads";
import { CspResult, OptResult } from "../engine/rescue";
import { RouteResult } from "../engine/search";
import { DEFAULT_SETTINGS, SimSettings, Simulation } from "../engine/sim";

export type View = "overview" | "indoor" | "outdoor" | "lab" | "rescue" | "knowledge" | "reports";

export interface LogEntry { at: string; area: string; text: string }

export interface AppState {
  view: View;
  blueprint: Blueprint | null;
  settings: SimSettings;
  sim: Simulation | null;
  rev: number; // bumps on every simulation change
  lab: { start: number; results: RouteResult[]; engine: string } | null;
  rescue: { csp: CspResult; cspPlain?: CspResult; opt: OptResult[]; engine: string } | null;
  outdoor: { closed: string[]; traffic: number; green: boolean; units: DispatchUnit[] };
  log: LogEntry[];
}

export const SAMPLE_BLUEPRINT = sampleBlueprint as unknown as Blueprint;
export const CITY = sampleCity as unknown as City;

let state: AppState = {
  view: "overview",
  blueprint: null,
  settings: { ...DEFAULT_SETTINGS },
  sim: null,
  rev: 0,
  lab: null,
  rescue: null,
  outdoor: { closed: [], traffic: 1, green: false, units: [] },
  log: [],
};

const subs = new Set<() => void>();
export const getState = () => state;
export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const p = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...p };
  subs.forEach((f) => f());
}
export function bump() { setState((s) => ({ rev: s.rev + 1 })); }
export function useStore<T>(sel: (s: AppState) => T): T {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => sel(state));
}

export function addLog(area: string, text: string) {
  const at = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  setState((s) => ({ log: [{ at, area, text }, ...s.log].slice(0, 200) }));
}

export function loadBlueprint(bp: Blueprint) {
  const settings = { ...state.settings, available: bp.exits.map((e) => e.id) };
  const sim = new Simulation(bp, settings);
  setState({ blueprint: bp, settings, sim, lab: null, rescue: null });
  addLog("Indoor", `Loaded plan "${bp.name}" (${bp.width} x ${bp.height} cells, ${bp.exits.length} exits, ${bp.occupants.length} occupants)`);
  bump();
}

export function resetSim(patch: Partial<SimSettings> = {}) {
  if (!state.blueprint) return;
  const settings = { ...state.settings, ...patch };
  const sim = new Simulation(state.blueprint, settings);
  setState({ settings, sim });
  bump();
}
