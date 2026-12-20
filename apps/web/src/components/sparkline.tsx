/**
 * Tiny inline SVG sparkline for price series. No chart library, no
 * client JS — the full ECharts view loads lazily on the item page.
 */
export function Sparkline({
  values,
  width = 120,
  height = 32,
  className,
  label,
}: {
  values: Array<number | null>;
  width?: number;
  height?: number;
  className?: string;
  label?: string;
}) {
  const present = values.filter(
    (value): value is number => value !== null && Number.isFinite(value),
  );
  if (present.length < 2) {
    return (
      <span className={className} role="img" aria-label={label ?? "No data"}>
        —
      </span>
    );
  }
  const min = Math.min(...present);
  const max = Math.max(...present);
  const span = max - min || 1;
  const pad = 2;
  const points = values
    .map((value, index) => {
      if (value === null || !Number.isFinite(value)) return null;
      const x = pad + (index / (values.length - 1)) * (width - pad * 2);
      const y =
        height - pad - ((value - min) / span) * (height - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .filter((point): point is string => point !== null)
    .join(" ");
  const rising = present[present.length - 1]! >= present[0]!;
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={className}
      role="img"
      aria-label={label ?? "Price trend"}
    >
      <polyline
        points={points}
        fill="none"
        strokeWidth="1.5"
        className={rising ? "stroke-profit" : "stroke-loss"}
      />
    </svg>
  );
}
