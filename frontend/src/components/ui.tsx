import { ReactNode } from "react";

// Stroke icons (24px grid). Kept inline so the offline build has no assets.
const P: Record<string, string> = {
  overview: "M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-3H4zM14 7h6V4h-6z",
  indoor: "M3 21V5l9-2 9 2v16M3 21h18M9 21v-6h6v6M7 9h2M15 9h2",
  outdoor: "M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14",
  lab: "M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3M7 15h10",
  rescue: "M12 3v4M12 17v4M3 12h4M17 12h4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  knowledge: "M4 5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2zM4 19V5M8 7h6M8 11h6",
  reports: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5",
  play: "M7 5v14l11-7z",
  pause: "M7 5h3v14H7zM14 5h3v14h-3z",
  step: "M6 5v14l9-7zM17 5v14",
  reset: "M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4",
  fire: "M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-6 1-9z",
  block: "M5 5l14 14M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
  person: "M12 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 21v-3a6 6 0 0 1 12 0v3",
  wall: "M3 5h18v14H3zM3 10h18M3 14h18M9 5v5M15 10v4M9 14v5",
  exit: "M14 4h5v16h-5M10 8l-4 4 4 4M6 12h9",
  upload: "M12 16V4M7 9l5-5 5 5M4 16v4h16v-4",
  download: "M12 4v12M7 11l5 5 5-5M4 20h16",
  cube: "M12 3 4 7.5v9L12 21l8-4.5v-9zM4 7.5 12 12l8-4.5M12 12v9",
  plan: "M4 4h16v16H4zM4 12h7M11 4v16M15 12h5",
  split: "M4 4h16v16H4zM12 4v16",
  target: "M12 3v3M12 18v3M3 12h3M18 12h3M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  top: "M12 4v16M4 12h16M12 4l-3 3M12 4l3 3",
  tilt: "M3 17l9-12 9 12zM8 17l4-6 4 6",
  follow: "M12 2a5 5 0 0 1 5 5c0 4-5 9-5 9s-5-5-5-9a5 5 0 0 1 5-5zM12 7h0",
  phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2",
  x: "M6 6l12 12M18 6 6 18",
  check: "M5 12l5 5L20 7",
  print: "M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z",
};

export function Icon({ name, size = 16, color = "currentColor" }: { name: keyof typeof P | string; size?: number; color?: string }) {
  const filled = name === "play" || name === "pause" || name === "step";
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? color : "none"} stroke={filled ? "none" : color}
      strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={P[name] ?? ""} />
    </svg>
  );
}

export function Panel({ title, sub, right, children, className = "", bodyClass = "panel-b" }:
  { title?: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <div className={`panel ${className}`}>
      {title !== undefined && (
        <div className="panel-h">
          <h3>{title}</h3>
          {sub && <span className="sub">{sub}</span>}
          {right && <div className="right">{right}</div>}
        </div>
      )}
      <div className={bodyClass}>{children}</div>
    </div>
  );
}

export function Slider({ label, value, min, max, step = 1, fmt = (v: number) => String(v), onChange }:
  { label: string; value: number; min: number; max: number; step?: number; fmt?: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <div className="field">
      <div className="field-row"><span className="label">{label}</span><span className="num">{fmt(value)}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
    </div>
  );
}

export function Switch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </label>
  );
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o.id} className={o.id === value ? "on" : ""} onClick={() => onChange(o.id)}>{o.label}</button>
      ))}
    </div>
  );
}

export const fmtTime = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
