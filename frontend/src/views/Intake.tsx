// Blueprint intake: upload an image or RESQ JSON plan, or use the sample.
import { useMemo, useRef, useState } from "react";
import Plan2D from "../components/Plan2D";
import { Icon, Panel, Slider } from "../components/ui";
import { drawBlueprintPng, scanImage, ScanResult } from "../engine/blueprint";
import { Blueprint, Grid, rebuildExits } from "../engine/grid";
import { SAMPLE_BLUEPRINT, loadBlueprint } from "../state/store";

export function download(name: string, href: string) {
  const a = document.createElement("a");
  a.href = href; a.download = name; a.click();
}

export default function Intake() {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [cols, setCols] = useState(48);
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const grid = useMemo(() => (scan ? new Grid(scan.bp) : null), [scan]);

  const handle = async (f: File, c = cols) => {
    setErr(""); setBusy(true); setFile(f);
    try {
      if (f.name.toLowerCase().endsWith(".json")) {
        const bp = JSON.parse(await f.text()) as Blueprint;
        if (!bp.rows || !bp.width || !bp.height) throw new Error("This JSON is not a RESQ blueprint (needs width, height and rows).");
        bp.exits = bp.exits?.length ? bp.exits : rebuildExits(bp.rows);
        bp.rooms = bp.rooms ?? []; bp.occupants = bp.occupants ?? [];
        bp.fireOrigin = bp.fireOrigin ?? [1, 1];
        setScan({ bp, stats: { walls: 0, floor: 0, exits: bp.exits.length, fire: true } });
      } else {
        setScan(await scanImage(f, c));
      }
    } catch (e) {
      setScan(null);
      setErr((e as Error).message);
    } finally { setBusy(false); }
  };

  return (
    <div className="intake">
      <h2>Load the building blueprint</h2>
      <p className="lead">
        RESQ needs a floor plan before it can model the incident. Upload a plan image with dark walls and green exits,
        or a RESQ JSON plan. A red mark on the image is read as the reported fire origin.
      </p>

      <div className="grid-2" style={{ gridTemplateColumns: scan ? "1fr 1.2fr" : "1fr", alignItems: "start" }}>
        <div>
          <div className={`drop ${over ? "over" : ""}`} onClick={() => input.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) handle(f); }}>
            <Icon name="upload" size={26} color="#7c8696" />
            <div className="big">{busy ? "Reading plan..." : "Drop a floor plan here, or click to browse"}</div>
            <div className="muted">PNG, JPG or .json</div>
            <input ref={input} type="file" accept=".png,.jpg,.jpeg,.json" hidden onChange={(e) => e.target.files?.[0] && handle(e.target.files[0])} />
          </div>
          {err && <div className="err">{err}</div>}

          <div className="row wrap mt">
            <button className="btn primary" onClick={() => loadBlueprint(structuredClone(SAMPLE_BLUEPRINT))}>Use sample blueprint</button>
            <button className="btn" onClick={() => download("RESQ_sample_blueprint.png", drawBlueprintPng(SAMPLE_BLUEPRINT))}>
              <Icon name="download" size={14} /> Sample as image
            </button>
            <button className="btn" onClick={() => download("RESQ_sample_blueprint.json",
              URL.createObjectURL(new Blob([JSON.stringify(SAMPLE_BLUEPRINT, null, 1)], { type: "application/json" })))}>
              <Icon name="download" size={14} /> Sample as JSON
            </button>
          </div>
          <p className="note mt">
            Tip: download the sample image, then upload it again to see the scanner convert a drawing into a navigable grid.
          </p>

          <div className="steps">
            <div className="panel step"><div className="n">01</div><div className="h">Scan</div><div className="d">Each grid cell is classified as wall, floor or exit from its pixel colours.</div></div>
            <div className="panel step"><div className="n">02</div><div className="h">Model</div><div className="d">Floor cells become graph nodes joined to their four neighbours.</div></div>
            <div className="panel step"><div className="n">03</div><div className="h">Simulate</div><div className="d">Fire and smoke spread; A* keeps every occupant ahead of the fire front.</div></div>
          </div>
        </div>

        {scan && grid && (
          <Panel title="Scanned plan" sub={file?.name} right={<span className="chip safe">{scan.bp.width} x {scan.bp.height} cells</span>} bodyClass="">
            <div style={{ position: "relative", height: 330 }}>
              <Plan2D grid={grid} labels={false} markers={[{ cell: grid.idx(...scan.bp.fireOrigin), label: "Fire origin", color: "#f26b3a" }]}
                agents={scan.bp.occupants.map((o) => ({ pos: grid.idx(o.pos[0], o.pos[1]), status: "waiting" as const }))} />
            </div>
            <div className="panel-b" style={{ borderTop: "1px solid var(--line)" }}>
              <div className="stat-grid mb" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
                <div><div className="k">Exits</div><div className="v">{scan.stats.exits}</div></div>
                <div><div className="k">Occupants</div><div className="v">{scan.bp.occupants.length}</div></div>
                <div><div className="k">Wall cells</div><div className="v">{scan.stats.walls || "-"}</div></div>
                <div><div className="k">Fire mark</div><div className="v">{scan.stats.fire ? "found" : "auto"}</div></div>
              </div>
              {file && !file.name.endsWith(".json") && (
                <Slider label="Grid resolution (columns)" value={cols} min={24} max={80} step={2}
                  onChange={(v) => { setCols(v); handle(file, v); }} />
              )}
              <button className="btn primary w-full" onClick={() => loadBlueprint(scan.bp)}>Use this plan</button>
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}
