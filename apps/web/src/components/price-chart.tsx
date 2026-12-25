"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import type { PricePoint } from "@/lib/types";
import { cn } from "@/lib/utils";

const RANGES = [
  { label: "7d", days: 7 },
  { label: "30d", days: 30 },
  { label: "90d", days: 90 },
  { label: "1y", days: 366 },
  { label: "All", days: null },
] as const;

/**
 * Price-history chart. ECharts is loaded lazily (modular core +
 * line/grid/tooltip/dataZoom/canvas only) so it never weighs down
 * other pages; range switching filters the already-fetched series
 * client-side. Falls back to a message if the chunk fails to load —
 * the sparkline + tables on the page still carry the data.
 */
export function PriceChart({ history }: { history: PricePoint[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [rangeDays, setRangeDays] = useState<number | null>(90);
  const [failed, setFailed] = useState(false);

  const points = useMemo(() => {
    if (rangeDays === null || history.length === 0) return history;
    // Range is relative to the newest data point, not wall-clock now,
    // so stale data still charts its most recent window.
    const newest = Math.max(
      ...history.map((point) => new Date(point.t).getTime()),
    );
    const cutoff = newest - rangeDays * 24 * 60 * 60 * 1000;
    const filtered = history.filter(
      (point) => new Date(point.t).getTime() >= cutoff,
    );
    return filtered.length >= 2 ? filtered : history;
  }, [history, rangeDays]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || points.length < 2) return;
    let disposed = false;
    let chart: { dispose: () => void; resize: () => void } | null = null;
    let observer: ResizeObserver | null = null;

    (async () => {
      try {
        const [core, charts, components, renderers] = await Promise.all([
          import("echarts/core"),
          import("echarts/charts"),
          import("echarts/components"),
          import("echarts/renderers"),
        ]);
        if (disposed) return;
        core.use([
          charts.LineChart,
          components.GridComponent,
          components.TooltipComponent,
          components.DataZoomComponent,
          components.LegendComponent,
          renderers.CanvasRenderer,
        ]);
        const instance = core.init(container);
        chart = instance;
        const dark = document.documentElement.classList.contains("dark");
        instance.setOption({
          animation: false,
          textStyle: { color: dark ? "#d4d4d8" : "#3f3f46" },
          legend: { data: ["Sell list", "Buy order"], top: 0 },
          tooltip: {
            trigger: "axis",
            valueFormatter: (value: unknown) =>
              typeof value === "number" ? formatMoney(value) : "—",
          },
          grid: { left: 8, right: 16, top: 36, bottom: 56, containLabel: true },
          xAxis: { type: "time" },
          yAxis: {
            type: "value",
            scale: true,
            axisLabel: {
              formatter: (value: number) => formatMoney(value),
            },
            splitLine: { lineStyle: { opacity: 0.25 } },
          },
          dataZoom: [
            { type: "inside" },
            { type: "slider", height: 18, bottom: 8 },
          ],
          series: [
            {
              name: "Sell list",
              type: "line",
              showSymbol: false,
              connectNulls: true,
              lineStyle: { width: 2, color: "#2563eb" },
              itemStyle: { color: "#2563eb" },
              data: points.map((point) => [point.t, point.sellPrice]),
            },
            {
              name: "Buy order",
              type: "line",
              showSymbol: false,
              connectNulls: true,
              lineStyle: { width: 2, color: "#d97706" },
              itemStyle: { color: "#d97706" },
              data: points.map((point) => [point.t, point.buyPrice]),
            },
          ],
        });
        observer = new ResizeObserver(() => instance.resize());
        observer.observe(container);
      } catch (error) {
        console.error("price chart failed to load", error);
        if (!disposed) setFailed(true);
      }
    })();

    return () => {
      disposed = true;
      observer?.disconnect();
      chart?.dispose();
    };
  }, [points]);

  if (history.length < 2) {
    return (
      <EmptyState title="Not much price history yet" className="border-0">
        It builds up over time, so check back later.
      </EmptyState>
    );
  }

  return (
    <div>
      <div
        className="mb-2 flex gap-1"
        role="group"
        aria-label="Price history range"
      >
        {RANGES.map((range) => (
          <Button
            key={range.label}
            size="sm"
            variant={rangeDays === range.days ? "default" : "outline"}
            onClick={() => setRangeDays(range.days)}
            aria-pressed={rangeDays === range.days}
          >
            {range.label}
          </Button>
        ))}
      </div>
      {failed ? (
        <EmptyState title="Chart failed to load" className="border-0">
          Latest prices are in the cards above.
        </EmptyState>
      ) : (
        <div
          ref={containerRef}
          className={cn("h-80 w-full")}
          role="img"
          aria-label={`Price history chart, ${points.length} data points`}
        />
      )}
    </div>
  );
}
