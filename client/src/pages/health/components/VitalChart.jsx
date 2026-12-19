import React, { useEffect, useRef, useState } from 'react';
import { VITALS, formatReading, mainValue } from '../../../utils/vitals';

const HEIGHT = 240;
const PAD = { top: 16, right: 60, bottom: 28, left: 40 };
const day = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const dayTime = (d) =>
  new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/**
 * Readings over time with the patient's normal range as a band. Readings outside it are red diamonds
 * (shape + colour); every value is also in the "Recent readings" list. `points` must not be empty.
 */
export function VitalChart({ type, points, band }) {
  const box = useRef(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  const isBp = type === 'BLOOD_PRESSURE';
  const rows = points.map((p) => ({
    ...p,
    t: new Date(p.recordedAt).getTime(),
    v: mainValue(type, p.measurements),
    v2: isBp ? p.measurements.diastolic : null,
  }));

  const all = [...rows.flatMap((p) => (isBp ? [p.v, p.v2] : [p.v])), ...(band || [])];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const margin = Math.max((max - min) * 0.1, 2);
  const lo = min - margin;
  const hi = max + margin;
  const first = rows[0].t;
  const last = rows.at(-1).t;
  const innerW = Math.max(width - PAD.left - PAD.right, 1);
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const x = (t) => PAD.left + (last === first ? innerW / 2 : ((t - first) / (last - first)) * innerW);
  const y = (v) => PAD.top + innerH - ((v - lo) / (hi - lo)) * innerH;
  const line = (key) => rows.map((p) => `${x(p.t)},${y(p[key])}`).join(' ');
  const ticks = [0, 1, 2, 3].map((i) => min + ((max - min) * i) / 3);

  const showNearest = (clientX) => {
    const at = clientX - box.current.getBoundingClientRect().left;
    let best = 0;
    rows.forEach((p, i) => {
      if (Math.abs(x(p.t) - at) < Math.abs(x(rows[best].t) - at)) best = i;
    });
    setActive(best);
  };
  const onKeyDown = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    setActive((i) => Math.min(rows.length - 1, Math.max(0, i === null ? (step > 0 ? 0 : rows.length - 1) : i + step)));
  };

  const shown = active === null ? null : rows[active];
  const tail = rows.at(-1);
  const text = 'fill-on-surface-variant';

  return (
    <div
      ref={box}
      className="relative rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30"
      style={{ height: HEIGHT }}
      tabIndex={0}
      role="group"
      aria-label={`${VITALS[type].label}: ${rows.length} readings from ${day(first)} to ${day(last)}. Use the arrow keys to read each one.`}
      onPointerMove={(e) => showNearest(e.clientX)}
      onPointerDown={(e) => showNearest(e.clientX)}
      onPointerLeave={() => setActive(null)}
      onBlur={() => setActive(null)}
      onKeyDown={onKeyDown}
    >
      {width > 0 && (
        <svg width={width} height={HEIGHT} className="block" aria-hidden="true">
          {band && (
            <rect
              x={PAD.left}
              y={y(band[1])}
              width={innerW}
              height={y(band[0]) - y(band[1])}
              className="fill-primary-fixed"
              opacity="0.35"
            />
          )}
          {ticks.map((v, i) => (
            <g key={i}>
              <line x1={PAD.left} x2={PAD.left + innerW} y1={y(v)} y2={y(v)} className="stroke-outline-variant" opacity="0.5" />
              <text x={PAD.left - 8} y={y(v) + 4} textAnchor="end" fontSize="12" className={text}>
                {Math.round(v)}
              </text>
            </g>
          ))}
          {shown && <line x1={x(shown.t)} x2={x(shown.t)} y1={PAD.top} y2={PAD.top + innerH} className="stroke-outline" />}
          {isBp && (
            <polyline points={line('v2')} fill="none" className="stroke-outline" strokeWidth="2" strokeDasharray="5 4" />
          )}
          <polyline points={line('v')} fill="none" className="stroke-primary" strokeWidth="2" strokeLinejoin="round" />
          {isBp && <circle cx={x(tail.t)} cy={y(tail.v2)} r="4" className="fill-outline" />}
          {rows.map((p, i) => {
            const r = i === active ? 6 : 4.5;
            return p.isAbnormal ? (
              <rect
                key={p.id}
                transform={`translate(${x(p.t)} ${y(p.v)}) rotate(45)`}
                x={-r}
                y={-r}
                width={2 * r}
                height={2 * r}
                className="fill-error stroke-surface-container-lowest"
                strokeWidth="2"
              />
            ) : (
              <circle
                key={p.id}
                cx={x(p.t)}
                cy={y(p.v)}
                r={r}
                className="fill-primary stroke-surface-container-lowest"
                strokeWidth="2"
              />
            );
          })}
          {isBp && (
            <>
              <text x={x(tail.t) + 12} y={y(tail.v) + 4} fontSize="12" className={text}>
                Top
              </text>
              <text x={x(tail.t) + 12} y={y(tail.v2) + 4} fontSize="12" className={text}>
                Bottom
              </text>
            </>
          )}
          <text x={x(first)} y={HEIGHT - 8} textAnchor={first === last ? 'middle' : 'start'} fontSize="12" className={text}>
            {day(first)}
          </text>
          {day(first) !== day(last) && (
            <text x={x(last)} y={HEIGHT - 8} textAnchor="end" fontSize="12" className={text}>
              {day(last)}
            </text>
          )}
        </svg>
      )}
      {shown && (
        <div
          className="absolute top-2 px-3 py-2 rounded-xl bg-inverse-surface text-inverse-on-surface shadow-lg pointer-events-none whitespace-nowrap"
          style={x(shown.t) > width / 2 ? { right: width - x(shown.t) + 12 } : { left: x(shown.t) + 12 }}
        >
          <div className="text-sm font-bold">{formatReading(type, shown.measurements)}</div>
          <div className="text-xs">
            {dayTime(shown.recordedAt)}
            {shown.isAbnormal ? ' • Not normal' : ''}
          </div>
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {shown &&
          `${dayTime(shown.recordedAt)}: ${formatReading(type, shown.measurements)}${shown.isAbnormal ? ', not normal' : ''}`}
      </span>
    </div>
  );
}
