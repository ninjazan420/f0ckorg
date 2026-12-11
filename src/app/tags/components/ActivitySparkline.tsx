"use client";

import { formatCount, formatDayLabel, type ActivityPoint } from "@/lib/tags-stats";

interface ActivitySparklineProps {
  points: ActivityPoint[];
}

const WIDTH = 320;
const HEIGHT = 88;
const PAD_Y = 8;

/**
 * 7-day post-activity sparkline as inline SVG (no chart library, no animation,
 * so prefers-reduced-motion is respected by default).
 *
 * Accessibility: the SVG is a labelled image whose aria-label spells out every
 * data point, and the first/last day plus the period total are visible text.
 */
export function ActivitySparkline({ points }: ActivitySparklineProps) {
  if (points.length === 0) {
    return (
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        No activity data available.
      </p>
    );
  }

  const total = points.reduce((sum, point) => sum + point.count, 0);
  const max = Math.max(...points.map((point) => point.count), 1);
  const stepX = points.length > 1 ? WIDTH / (points.length - 1) : WIDTH;

  const coords = points.map((point, index) => ({
    ...point,
    x: index * stepX,
    y: HEIGHT - PAD_Y - (point.count / max) * (HEIGHT - PAD_Y * 2),
  }));

  const linePath = coords
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
    .join(" ");
  const areaPath = `${linePath} L ${WIDTH} ${HEIGHT} L 0 ${HEIGHT} Z`;

  const ariaLabel = `Posts per day over the last ${points.length} days: ${coords
    .map((point) => `${formatDayLabel(point.date)} ${formatCount(point.count)}`)
    .join(", ")}. Total ${formatCount(total)} posts.`;

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
        <span>{formatDayLabel(points[0].date)}</span>
        <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
          {formatCount(total)} {total === 1 ? "post" : "posts"} in {points.length} days
        </span>
        <span>{formatDayLabel(points[points.length - 1].date)}</span>
      </div>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="mt-1 h-24 w-full"
        role="img"
        aria-label={ariaLabel}
        preserveAspectRatio="none"
      >
        <title>{ariaLabel}</title>
        <defs>
          <linearGradient id="tags-sparkline-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill="url(#tags-sparkline-area)" />
        <path
          d={linePath}
          fill="none"
          stroke="#8b5cf6"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        {coords.map((point) => (
          <circle
            key={point.date}
            cx={point.x}
            cy={point.y}
            r={point.count === max && point.count > 0 ? 3 : 2}
            fill="#8b5cf6"
          >
            <title>
              {formatDayLabel(point.date)}: {formatCount(point.count)} posts
            </title>
          </circle>
        ))}
      </svg>
      <ol className="mt-1 grid grid-cols-7 gap-1 text-center text-[10px] tabular-nums text-zinc-500 dark:text-zinc-400">
        {coords.map((point) => (
          <li key={point.date} aria-hidden="true">
            {formatCount(point.count)}
          </li>
        ))}
      </ol>
    </div>
  );
}
