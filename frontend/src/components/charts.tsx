// Small dependency-free SVG charts.
import { useState } from "react";

export const SERIES = ["#7aa2f7", "#3ecf8e", "#f2b84b", "#e07a9b", "#9b8cf2", "#5cc8d6"];

export function BarChart({ data, unit = "", height = 180, color }: {
  data: { label: string; value: number; color?: string }[]; unit?: string; height?: number; color?: string;
}) {
  const W = 420, H = height, pl = 36, pb = 26, pt = 10;
  const max = Math.max(1e-9, ...data.map((d) => d.value)) * 1.12;
  const bw = (W - pl - 10) / Math.max(1, data.length);
  const ticks = 4;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img">
      {Array.from({ length: ticks + 1 }, (_, i) => {
        const y = pt + ((H - pt - pb) * i) / ticks;
        const v = max * (1 - i / ticks);
        return (
          <g key={i}>
            <line x1={pl} x2={W - 6} y1={y} y2={y} stroke="#222934" />
            <text x={pl - 6} y={y + 3} fill="#7c8696" fontSize="9.5" textAnchor="end" fontFamily="var(--mono)">{v >= 100 ? v.toFixed(0) : v.toFixed(v >= 10 ? 0 : 1)}</text>
          </g>
        );
      })}
      {data.map((d, i) => {
        const h = ((H - pt - pb) * d.value) / max;
        const x = pl + i * bw + bw * 0.2;
        return (
          <g key={d.label}>
            <rect x={x} y={H - pb - h} width={bw * 0.6} height={Math.max(0, h)} rx={2} fill={d.color ?? color ?? SERIES[i % SERIES.length]} />
            <text x={x + bw * 0.3} y={H - pb - h - 4} fill="#e3e6eb" fontSize="10" textAnchor="middle" fontFamily="var(--mono)">{+d.value.toFixed(2)}{unit}</text>
            <text x={x + bw * 0.3} y={H - 9} fill="#b4bcc8" fontSize="10.5" textAnchor="middle">{d.label}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function LineChart({ series, height = 200, xLabel = "", yLabel = "" }: {
  series: { name: string; values: number[]; color?: string; dashed?: boolean }[]; height?: number; xLabel?: string; yLabel?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 520, H = height, pl = 44, pr = 12, pt = 12, pb = 28;
  const all = series.flatMap((s) => s.values).filter(Number.isFinite);
  if (!all.length) return <div className="empty">No data</div>;
  let lo = Math.min(...all), hi = Math.max(...all);
  if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
  const allPos = lo >= 0;
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  if (allPos) lo = Math.max(0, lo);
  const n = Math.max(...series.map((s) => s.values.length));
  const X = (i: number) => pl + ((W - pl - pr) * i) / Math.max(1, n - 1);
  const Y = (v: number) => pt + (H - pt - pb) * (1 - (v - lo) / (hi - lo));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H}
      onMouseMove={(e) => {
        const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
        const x = ((e.clientX - r.left) / r.width) * W;
        setHover(Math.max(0, Math.min(n - 1, Math.round(((x - pl) / (W - pl - pr)) * (n - 1)))));
      }} onMouseLeave={() => setHover(null)}>
      {Array.from({ length: 5 }, (_, i) => {
        const v = lo + ((hi - lo) * i) / 4;
        return (
          <g key={i}>
            <line x1={pl} x2={W - pr} y1={Y(v)} y2={Y(v)} stroke="#222934" />
            <text x={pl - 6} y={Y(v) + 3} fill="#7c8696" fontSize="9.5" textAnchor="end" fontFamily="var(--mono)">{v.toFixed(v > 100 ? 0 : 1)}</text>
          </g>
        );
      })}
      <text x={W - pr} y={H - 6} fill="#7c8696" fontSize="10" textAnchor="end">{xLabel}</text>
      <text x={pl} y={9} fill="#7c8696" fontSize="10">{yLabel}</text>
      {series.map((s, k) => (
        <polyline key={s.name} fill="none" stroke={s.color ?? SERIES[k % SERIES.length]} strokeWidth={1.8}
          strokeDasharray={s.dashed ? "4 3" : undefined}
          points={s.values.map((v, i) => `${X(i)},${Y(v)}`).join(" ")} />
      ))}
      {hover !== null && (
        <g>
          <line x1={X(hover)} x2={X(hover)} y1={pt} y2={H - pb} stroke="#3a4555" />
          {series.map((s, k) => s.values[hover] !== undefined && (
            <circle key={k} cx={X(hover)} cy={Y(s.values[hover])} r={3} fill={s.color ?? SERIES[k % SERIES.length]} />
          ))}
          <g transform={`translate(${Math.min(X(hover) + 8, W - 150)},${pt + 4})`}>
            <rect width={140} height={16 + series.length * 14} rx={4} fill="#12161d" stroke="#2c3542" />
            <text x={8} y={13} fill="#7c8696" fontSize="10">iteration {hover}</text>
            {series.map((s, k) => (
              <text key={k} x={8} y={27 + k * 14} fill={s.color ?? SERIES[k % SERIES.length]} fontSize="10" fontFamily="var(--mono)">
                {s.name.slice(0, 14)}: {s.values[hover]?.toFixed(1)}
              </text>
            ))}
          </g>
        </g>
      )}
    </svg>
  );
}

export function Legend({ items }: { items: { name: string; color: string }[] }) {
  return (
    <div className="legend">
      {items.map((i) => <span key={i.name}><i className="sw" style={{ background: i.color }} />{i.name}</span>)}
    </div>
  );
}
