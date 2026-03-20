"use client";

import { type ReactNode, useMemo, useRef } from "react";

type EvolutionPoint = {
  label: string;
  changedLines: number;
  commits: number;
  activeMembers: number;
};

type MemberSeries = {
  member: string;
  color: string;
  values: number[];
};

type ShareSlice = {
  label: string;
  value: number;
  color: string;
};

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

function formatTickLabel(label: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(label)) {
    return label.slice(5);
  }
  return label;
}

function HorizontalDragScroll(props: { children: ReactNode }) {
  const { children } = props;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startScrollLeft: number } | null>(
    null
  );

  const endDrag = (pointerId: number) => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    if (container.hasPointerCapture(pointerId)) {
      container.releasePointerCapture(pointerId);
    }
    container.classList.remove("dragging");
    dragRef.current = null;
  };

  return (
    <div className="chart-scroll-wrap">
      <div
        ref={containerRef}
        className="chart-scroll"
        onPointerDown={(event) => {
          const container = containerRef.current;
          if (!container) {
            return;
          }
          dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startScrollLeft: container.scrollLeft
          };
          container.setPointerCapture(event.pointerId);
          container.classList.add("dragging");
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          const container = containerRef.current;
          if (!drag || !container || drag.pointerId !== event.pointerId) {
            return;
          }
          const delta = event.clientX - drag.startX;
          container.scrollLeft = drag.startScrollLeft - delta;
        }}
        onPointerUp={(event) => endDrag(event.pointerId)}
        onPointerCancel={(event) => endDrag(event.pointerId)}
      >
        {children}
      </div>
      <p className="chart-scroll-hint">可左右拖动查看完整周期</p>
    </div>
  );
}

export function EvolutionLineChart(props: { points: EvolutionPoint[] }) {
  const { points } = props;

  const chart = useMemo(() => {
    if (points.length === 0) {
      return null;
    }

    const width = Math.max(900, points.length * 72 + 60);
    const height = 280;
    const padLeft = 42;
    const padRight = 18;
    const padTop = 16;
    const padBottom = 34;

    const innerWidth = width - padLeft - padRight;
    const innerHeight = height - padTop - padBottom;

    const maxLines = Math.max(...points.map((item) => item.changedLines), 1);
    const maxCommits = Math.max(...points.map((item) => item.commits), 1);

    const xAt = (index: number) =>
      points.length === 1
        ? padLeft + innerWidth / 2
        : padLeft + (index / (points.length - 1)) * innerWidth;

    const yLinesAt = (value: number) => padTop + innerHeight - (value / maxLines) * innerHeight;
    const yCommitsAt = (value: number) => padTop + innerHeight - (value / maxCommits) * innerHeight;

    const linePath = points
      .map((item, index) => `${index === 0 ? "M" : "L"} ${xAt(index)} ${yLinesAt(item.changedLines)}`)
      .join(" ");

    const areaPath = `${linePath} L ${xAt(points.length - 1)} ${padTop + innerHeight} L ${xAt(0)} ${
      padTop + innerHeight
    } Z`;

    const commitsPath = points
      .map((item, index) => `${index === 0 ? "M" : "L"} ${xAt(index)} ${yCommitsAt(item.commits)}`)
      .join(" ");

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
      y: padTop + innerHeight - ratio * innerHeight,
      value: Math.round(maxLines * ratio)
    }));

    const xStride = points.length <= 16 ? 1 : Math.ceil(points.length / 16);

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      yTicks,
      xStride,
      linePath,
      areaPath,
      commitsPath,
      xAt,
      yLinesAt
    };
  }, [points]);

  if (!chart) {
    return <p className="empty-state">No period data.</p>;
  }

  return (
    <div className="chart-wrap">
      <HorizontalDragScroll>
        <svg
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          className="svg-chart svg-chart-wide"
          style={{ width: `${chart.width}px` }}
          role="img"
          aria-label="Evolution trend chart"
        >
          <defs>
            <linearGradient id="evo-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#8ad8ff" stopOpacity="0.38" />
              <stop offset="100%" stopColor="#8ad8ff" stopOpacity="0.03" />
            </linearGradient>
          </defs>

          {chart.yTicks.map((tick) => (
            <g key={`y-${tick.value}`}>
              <line
                x1={chart.padLeft}
                y1={tick.y}
                x2={chart.width - chart.padRight}
                y2={tick.y}
                className="chart-grid"
              />
              <text x={6} y={tick.y + 4} className="chart-axis-text">
                {tick.value}
              </text>
            </g>
          ))}

          <path d={chart.areaPath} fill="url(#evo-area)" />
          <path d={chart.linePath} fill="none" stroke="#8ad8ff" strokeWidth={2.5} />
          <path d={chart.commitsPath} fill="none" stroke="#f9b870" strokeWidth={2} strokeDasharray="4 4" />

          {points.map((point, index) => (
            <g key={`${point.label}-${index}`}>
              <circle cx={chart.xAt(index)} cy={chart.yLinesAt(point.changedLines)} r={3} fill="#8ad8ff" />
              {index % chart.xStride === 0 || index === points.length - 1 ? (
                <text x={chart.xAt(index)} y={chart.height - 10} className="chart-axis-text" textAnchor="middle">
                  {formatTickLabel(point.label)}
                </text>
              ) : null}
            </g>
          ))}
        </svg>
      </HorizontalDragScroll>
      <div className="chart-legend">
        <span><i className="dot dot-lines" /> Changed Lines</span>
        <span><i className="dot dot-commits" /> Commits</span>
      </div>
    </div>
  );
}

export function MemberTrendChart(props: { periods: string[]; series: MemberSeries[] }) {
  const { periods, series } = props;

  const chart = useMemo(() => {
    if (periods.length === 0 || series.length === 0) {
      return null;
    }

    const width = Math.max(900, periods.length * 72 + 60);
    const height = 260;
    const padLeft = 42;
    const padRight = 18;
    const padTop = 14;
    const padBottom = 34;
    const innerWidth = width - padLeft - padRight;
    const innerHeight = height - padTop - padBottom;

    const maxValue = Math.max(...series.flatMap((item) => item.values), 1);

    const xAt = (index: number) =>
      periods.length === 1
        ? padLeft + innerWidth / 2
        : padLeft + (index / (periods.length - 1)) * innerWidth;
    const yAt = (value: number) => padTop + innerHeight - (value / maxValue) * innerHeight;

    const xStride = periods.length <= 16 ? 1 : Math.ceil(periods.length / 16);

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      innerHeight,
      maxValue,
      xAt,
      yAt,
      xStride
    };
  }, [periods, series]);

  if (!chart) {
    return <p className="empty-state">No member-period data.</p>;
  }

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
    y: chart.padTop + chart.innerHeight - ratio * chart.innerHeight,
    value: Math.round(chart.maxValue * ratio)
  }));

  return (
    <div className="chart-wrap">
      <HorizontalDragScroll>
        <svg
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          className="svg-chart svg-chart-wide"
          style={{ width: `${chart.width}px` }}
          role="img"
          aria-label="Member trend chart"
        >
          {yTicks.map((tick) => (
            <g key={`tick-${tick.value}`}>
              <line
                x1={chart.padLeft}
                y1={tick.y}
                x2={chart.width - chart.padRight}
                y2={tick.y}
                className="chart-grid"
              />
              <text x={6} y={tick.y + 4} className="chart-axis-text">
                {tick.value}
              </text>
            </g>
          ))}

          {series.map((item) => {
            const path = item.values
              .map((value, index) => `${index === 0 ? "M" : "L"} ${chart.xAt(index)} ${chart.yAt(value)}`)
              .join(" ");
            return <path key={item.member} d={path} fill="none" stroke={item.color} strokeWidth={2.2} />;
          })}

          {periods.map((period, index) =>
            index % chart.xStride === 0 || index === periods.length - 1 ? (
              <text key={period} x={chart.xAt(index)} y={chart.height - 10} className="chart-axis-text" textAnchor="middle">
                {formatTickLabel(period)}
              </text>
            ) : null
          )}
        </svg>
      </HorizontalDragScroll>
      <div className="chart-legend">
        {series.map((item) => (
          <span key={item.member}>
            <i className="dot" style={{ background: item.color }} />
            {item.member}
          </span>
        ))}
      </div>
    </div>
  );
}

export function ContributionDonut(props: { title: string; slices: ShareSlice[] }) {
  const { title, slices } = props;
  const total = slices.reduce((sum, item) => sum + item.value, 0);

  if (total <= 0) {
    return <p className="empty-state">No contribution data.</p>;
  }

  const radius = 72;
  const stroke = 20;
  const normalizedRadius = radius - stroke / 2;
  const circumference = 2 * Math.PI * normalizedRadius;

  let offsetAcc = 0;

  return (
    <div className="donut-wrap">
      <svg viewBox="0 0 180 180" className="donut-chart" role="img" aria-label={title}>
        <g transform="translate(90, 90) rotate(-90)">
          {slices.map((slice) => {
            const ratio = clamp(slice.value / total, 0, 1);
            const dash = ratio * circumference;
            const ring = (
              <circle
                key={slice.label}
                r={normalizedRadius}
                cx={0}
                cy={0}
                fill="transparent"
                stroke={slice.color}
                strokeWidth={stroke}
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-offsetAcc}
                strokeLinecap="round"
              />
            );
            offsetAcc += dash;
            return ring;
          })}
        </g>
        <text x="90" y="85" textAnchor="middle" className="donut-value">
          {total.toLocaleString("en-US")}
        </text>
        <text x="90" y="102" textAnchor="middle" className="donut-label">
          total lines
        </text>
      </svg>

      <div className="donut-legend">
        {slices.map((slice) => (
          <span key={slice.label}>
            <i className="dot" style={{ background: slice.color }} />
            {slice.label} ({Math.round((slice.value / total) * 100)}%)
          </span>
        ))}
      </div>
    </div>
  );
}
