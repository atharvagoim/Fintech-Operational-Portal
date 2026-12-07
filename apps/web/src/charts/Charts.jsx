import { useState } from 'react';

// ---------------------------------------------------------------------------
// Small, dependency-free chart primitives shared by both dashboards.
//
// One brand hue (teal) for single-series trend/magnitude charts; the status
// steps (good / warning / neutral) are reserved for the client-status donut.
// ---------------------------------------------------------------------------

const ACCENT = '#2fae98'; // matches --teal
const GRID = '#eef0f3';

export const STATUS_COLORS = {
  active: '#1fa463',
  dormant: '#d9900a',
  inactive: '#a7adb8',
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

/** Rounds up to a tidy axis maximum (1, 2, 2.5, 5 x 10^n). */
function niceMax(value) {
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((m) => m >= value);
}

/** Line + area trend chart with a dashed hover marker and tooltip. Single series.
    `data` rows need a `day` (YYYY-MM-DD). With `fromZero` off the axis fits the
    values, which suits prices. */
export function TrendChart({
  data, valueKey = 'brokerage', height = 240, fromZero = true, format = fmtCompact,
  detail = (d) => (d.trades != null ? ` · ${d.trades} trades` : ''),
}) {
  const [hover, setHover] = useState(null);
  if (!data.length) return <p className="hint">No data for this range.</p>;

  const values = data.map((d) => d[valueKey]);
  let low = 0;
  let high = niceMax(Math.max(100, ...values));
  if (!fromZero) {
    const step = niceMax(Math.max(1, (Math.max(...values) - Math.min(...values)) / 4));
    low = Math.floor(Math.min(...values) / step) * step;
    high = low + step * Math.max(1, Math.ceil((Math.max(...values) - low) / step));
  }
  // Coordinates are percentages, so dots and labels (HTML) never distort.
  const points = data.map((d, i) => ({
    x: ((i + 0.5) / data.length) * 100,
    y: 100 - ((d[valueKey] - low) / (high - low)) * 100,
    raw: d,
  }));
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
  const area = `${line} L${points[points.length - 1].x},100 L${points[0].x},100 Z`;
  const ticks = [1, 0.8, 0.6, 0.4, 0.2, 0];
  const labelEvery = data.length <= 16 ? 1 : Math.ceil(data.length / 8);
  const active = hover != null ? points[hover] : null;

  return (
    <div className="trend">
      <div className="trend-yaxis" style={{ height }}>
        {ticks.map((t) => <span key={t} style={{ top: `${(1 - t) * 100}%` }}>{format(low + (high - low) * t)}</span>)}
      </div>
      <div className="trend-body">
        <div className="trend-plot" style={{ height }} onMouseLeave={() => setHover(null)}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={ACCENT} stopOpacity="0.16" />
                <stop offset="100%" stopColor={ACCENT} stopOpacity="0" />
              </linearGradient>
            </defs>
            {ticks.map((t) => <line key={t} x1="0" x2="100" y1={t * 100} y2={t * 100} stroke={GRID} vectorEffect="non-scaling-stroke" />)}
            {data.map((d, i) => i % labelEvery === 0 && (
              <line key={d.day} x1={(i / data.length) * 100} x2={(i / data.length) * 100} y1="0" y2="100" stroke={GRID} vectorEffect="non-scaling-stroke" />
            ))}
            <path d={area} fill="url(#trendFill)" />
            <path d={line} fill="none" stroke={ACCENT} strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
          {points.map((p, i) => (
            <div key={p.raw.day} className="trend-hit" style={{ left: `${(i / data.length) * 100}%`, width: `${100 / data.length}%` }} onMouseEnter={() => setHover(i)} />
          ))}
          {active && (
            <>
              <div className="trend-marker" style={{ left: `${active.x}%` }} />
              <div className="trend-dot" style={{ left: `${active.x}%`, top: `${active.y}%` }} />
              <div className={`chart-tooltip${hover < data.length / 2 ? ' right' : ''}`} style={{ left: `${active.x}%`, top: `${active.y}%` }}>
                <div className="chart-tooltip-day">{fmtDay(active.raw.day)}{detail(active.raw)}</div>
                <div className="chart-tooltip-val">{format(active.raw[valueKey])}</div>
              </div>
            </>
          )}
        </div>
        <div className="trend-xaxis">
          {data.map((d, i) => {
            if (i % labelEvery !== 0) return null;
            const date = new Date(`${d.day}T00:00:00`);
            return (
              <span key={d.day} style={{ flex: Math.min(labelEvery, data.length - i) }} className={labelEvery > 1 ? 'sparse' : ''}>
                <small>{date.toLocaleDateString(undefined, labelEvery === 1 ? { weekday: 'short' } : { month: 'short' })}</small>
                {date.getDate()}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Tiny axis-less trend. Green if the later half totals at least the earlier half
    (for 14 points: this week against last, matching the % shown beside it). */
export function Sparkline({ values }) {
  if (!values || values.length < 2) return null;
  const min = Math.min(...values);
  const range = Math.max(...values) - min || 1;
  const line = values
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${((i / (values.length - 1)) * 60).toFixed(1)},${(22 - ((v - min) / range) * 20).toFixed(1)}`)
    .join(' ');
  const half = Math.floor(values.length / 2);
  const sum = (part) => part.reduce((s, v) => s + v, 0);
  const color = sum(values.slice(-half)) >= sum(values.slice(0, half)) ? '#1fa463' : '#e0383e';
  return (
    <svg className="sparkline" viewBox="0 0 60 24" aria-hidden="true">
      <path d={`${line} L60,24 L0,24 Z`} fill={color} opacity="0.1" />
      <path d={line} fill="none" stroke={color} strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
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
