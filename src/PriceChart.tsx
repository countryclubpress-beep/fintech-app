import { getSeries, seriesChange, type ChartRange } from './data';

type Point = [number, number];

function smoothPath(points: Point[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0][0]} ${points[0][1]}`;
  let d = `M ${points[0][0].toFixed(2)} ${points[0][1].toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`;
  }
  return d;
}

/**
 * Single green line chart, like the official asset screen:
 * no grid, no area fill, no axis labels, no end dot.
 */
export function SeriesChart({
  values,
  height = 176,
  label,
  className = '',
}: {
  values: number[];
  height?: number;
  label: string;
  className?: string;
}) {
  const safe = values.length > 1 ? values : [1, 1];
  const width = 320;
  const padX = 3;
  const padY = 12;
  const usableHeight = height - padY * 2;

  const min = Math.min(...safe);
  const max = Math.max(...safe);
  const span = max - min || 1;

  const points: Point[] = safe.map((value, index) => [
    padX + (index * (width - padX * 2)) / (safe.length - 1),
    padY + (1 - (value - min) / span) * usableHeight,
  ]);

  const positive = safe[safe.length - 1] >= safe[0];
  const color = positive ? '#00e013' : '#ff3b30';

  return (
    <svg
      className={`price-chart ${className}`.trim()}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      <path
        d={smoothPath(points)}
        fill="none"
        stroke={color}
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function PriceChart({
  symbol,
  range,
  height = 176,
}: {
  symbol: string;
  range: ChartRange;
  height?: number;
}) {
  const values = getSeries(symbol, range);
  const change = seriesChange(symbol, range);
  return (
    <SeriesChart
      values={values}
      height={height}
      label={`${symbol} price chart, ${change >= 0 ? 'up' : 'down'} ${Math.abs(change).toFixed(2)} percent`}
    />
  );
}

/** Tiny green sparkline used on the Money home applet cards. */
export function Sparkline({
  values,
  width = 108,
  height = 42,
}: {
  values: number[];
  width?: number;
  height?: number;
}) {
  const safe = values.length > 1 ? values : [1, 1];
  const min = Math.min(...safe);
  const max = Math.max(...safe);
  const span = max - min || 1;
  const padY = 4;
  const points = safe
    .map((value, index) => {
      const x = (index * width) / (safe.length - 1);
      const y = padY + (1 - (value - min) / span) * (height - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg
      className="sparkline"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
    >
      <polyline
        points={points}
        fill="none"
        stroke="#00e013"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
