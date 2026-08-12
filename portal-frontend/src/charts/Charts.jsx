import { useMemo, useRef, useState } from 'react';

// ---------------------------------------------------------------------------
// Small, dependency-free chart primitives shared by both dashboards.
//
// Color roles follow the dataviz skill's validated dark palette: a single
// brand hue (violet) for magnitude/trend charts where there is only one
// series, and the reserved status steps (good / warning / critical) for the
// client-status donut, since active/dormant/inactive is literally a status
// field, not an arbitrary category. Every chart ships a hover layer (tooltip
// or native <title>) and direct end-labels rather than a label per point.
// ---------------------------------------------------------------------------

const ACCENT = '#7c6df0';      // matches --violet - restrained, used sparingly
const GRID = '#212230';
const AXIS = '#33344a';

export const STATUS_COLORS = {
  active: '#3fb965',
  dormant: '#e0a53e',
  inactive: '#6b6d80',
};

function fmtCompact(n) {
  if (n >= 100000) return `₹${(n / 100000).toFixed(1)}L`;
  if (n >= 1000) return `₹${(n / 1000).toFixed(1)}K`;
  return `₹${n.toFixed(0)}`;
}

function fmtDay(d) {
  const dt = new Date(d + 'T00:00:00');
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Card shell every chart sits in - keeps spacing/typography consistent. */
export function ChartCard({ title, subtitle, right, children }) {
  return (
    <div className="chart-panel">
      <div className="chart-panel-head">
        <div>
          <h4>{title}</h4>
          {subtitle && <p className="chart-panel-sub">{subtitle}</p>}
        </div>
        {right && <div className="chart-panel-right">{right}</div>}
      </div>
      {children}
    </div>
  );
}

/** Line + area trend chart with a hover crosshair/tooltip. Single series only. */
export function TrendChart({ data, valueKey = 'brokerage', height = 180, color = ACCENT }) {
  const wrapRef = useRef(null);
  const [hover, setHover] = useState(null);
  const width = 640;
  const padL = 8, padR = 8, padT = 14, padB = 24;

  const values = data.map((d) => d[valueKey]);
  const max = Math.max(1, ...values);
  const points = useMemo(() => {
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;
    return data.map((d, i) => ({
      x: padL + (innerW * i) / Math.max(1, data.length - 1),
      y: padT + innerH - (innerH * d[valueKey]) / max,
      raw: d,
    }));
  }, [data, max, valueKey, height]);

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${points[points.length - 1].x.toFixed(1)},${height - padB} L${points[0].x.toFixed(1)},${height - padB} Z`;

  const gridLines = [0, 0.5, 1].map((t) => padT + (height - padT - padB) * t);

  function onMove(e) {
    const rect = wrapRef.current.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    let nearest = points[0], dist = Infinity;
    for (const p of points) {
      const d = Math.abs(p.x - relX);
      if (d < dist) { dist = d; nearest = p; }
    }
    setHover(nearest);
  }

  const last = points[points.length - 1];

  return (
    <div className="trend-wrap" ref={wrapRef} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="trend-svg">
        <defs>
          <linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {gridLines.map((y, i) => (
          <line key={i} x1={padL} x2={width - padR} y1={y} y2={y} stroke={GRID} strokeWidth="1" />
        ))}
        <path d={areaPath} fill="url(#trendFill)" />
        <path d={linePath} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        {/* end marker */}
        <circle cx={last.x} cy={last.y} r="5" fill={color} stroke="#191a21" strokeWidth="2" />
        {hover && (
          <>
            <line x1={hover.x} x2={hover.x} y1={padT} y2={height - padB} stroke={AXIS} strokeWidth="1" strokeDasharray="3 3" />
            <circle cx={hover.x} cy={hover.y} r="5" fill={color} stroke="#191a21" strokeWidth="2" />
          </>
        )}
      </svg>
      <div className="trend-end-label" style={{ color }}>{fmtCompact(last.raw[valueKey])}</div>
      {hover && (
        <div
          className="chart-tooltip"
          style={{ left: `${(hover.x / width) * 100}%`, top: `${(hover.y / height) * 100}%` }}
        >
          <div className="chart-tooltip-day">{fmtDay(hover.raw.day)}</div>
          <div className="chart-tooltip-val">{fmtCompact(hover.raw[valueKey])}{hover.raw.trades != null && <span> · {hover.raw.trades} trades</span>}</div>
        </div>
      )}
      <div className="trend-axis">
        <span>{fmtDay(data[0].day)}</span>
        <span>{fmtDay(data[data.length - 1].day)}</span>
      </div>
    </div>
  );
}

/** Ranked horizontal bars - single hue, value labeled at the tip (never per-point clutter). */
export function BarList({ data, valueKey = 'brokerage', labelKey = 'symbol', subKey = 'trades', color = ACCENT }) {
  const max = Math.max(1, ...data.map((d) => d[valueKey]));
  return (
    <div className="barlist">
      {data.map((d) => (
        <div className="barlist-row" key={d[labelKey]} title={`${d[labelKey]}: ${fmtCompact(d[valueKey])}${d[subKey] != null ? ` across ${d[subKey]} trades` : ''}`}>
          <span className="barlist-label">{d[labelKey]}</span>
          <div className="barlist-track">
            <div className="barlist-fill" style={{ width: `${(d[valueKey] / max) * 100}%`, background: color }} />
          </div>
          <span className="barlist-value">{fmtCompact(d[valueKey])}</span>
        </div>
      ))}
      {data.length === 0 && <p className="hint">No trade activity yet.</p>}
    </div>
  );
}

/** Status donut - active/dormant/inactive counts, reserved status hues, legend with exact counts. */
export function StatusDonut({ data }) {
  const total = data.active + data.dormant + data.inactive;
  const segments = [
    { key: 'active', label: 'Active', value: data.active, color: STATUS_COLORS.active },
    { key: 'dormant', label: 'Dormant', value: data.dormant, color: STATUS_COLORS.dormant },
    { key: 'inactive', label: 'Inactive', value: data.inactive, color: STATUS_COLORS.inactive },
  ];
  const R = 52, C = 2 * Math.PI * R;
  let offset = 0;
  const arcs = segments.map((s) => {
    const frac = total ? s.value / total : 0;
    const dash = frac * C;
    const arc = { ...s, dash, gap: C - dash, offset };
    offset += dash;
    return arc;
  });

  return (
    <div className="donut-block">
      <svg viewBox="0 0 140 140" className="donut-svg">
        <circle cx="70" cy="70" r={R} fill="none" stroke={GRID} strokeWidth="16" />
        {arcs.map((a) => a.value > 0 && (
          <circle
            key={a.key}
            cx="70" cy="70" r={R} fill="none"
            stroke={a.color} strokeWidth="16"
            strokeDasharray={`${a.dash} ${a.gap}`}
            strokeDashoffset={-a.offset + C / 4}
            strokeLinecap="butt"
            transform="rotate(-90 70 70)"
            style={{ transition: 'stroke-dasharray .6s ease' }}
          >
            <title>{a.label}: {a.value} ({total ? Math.round((a.value / total) * 100) : 0}%)</title>
          </circle>
        ))}
        <text x="70" y="66" textAnchor="middle" className="donut-total">{total}</text>
        <text x="70" y="84" textAnchor="middle" className="donut-total-label">clients</text>
      </svg>
      <ul className="donut-legend">
        {segments.map((s) => (
          <li key={s.key}>
            <i style={{ background: s.color }} /> {s.label} <b>{s.value}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Compact label/value rows - used in the dashboard rail where a full stat-card
    grid would be too wide (sync health, sync status), so density matters more
    than the large stat-tile treatment used for headline KPIs. */
export function StatList({ items }) {
  return (
    <dl className="stat-list">
      {items.map((it) => (
        <div className="stat-list-row" key={it.label}>
          <dt>{it.label}</dt>
          <dd>{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Compact vertical bar trend for sync durations - single hue, most recent run emphasized. */
export function DurationBars({ data }) {
  const max = Math.max(1, ...data.map((d) => d.duration_ms));
  return (
    <div className="dbars">
      {data.map((d, i) => {
        const isLast = i === data.length - 1;
        return (
          <div
            className="dbars-col"
            key={d.started_at + d.resource}
            title={`${d.resource} · ${d.status} · ${(d.duration_ms / 1000).toFixed(1)}s · ${new Date(d.started_at).toLocaleTimeString()}`}
          >
            <div
              className={`dbars-bar${d.status === 'failed' ? ' failed' : ''}${isLast ? ' current' : ''}`}
              style={{ height: `${Math.max(6, (d.duration_ms / max) * 100)}%` }}
            />
          </div>
        );
      })}
      {data.length === 0 && <p className="hint">No sync runs recorded yet.</p>}
    </div>
  );
}
