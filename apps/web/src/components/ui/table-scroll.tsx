"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/** card: table among other content. page: the page's one main
 * table, in a full-screen scroll region with a real sticky header. */
export type TableVariant = "card" | "page";

/**
 * Table scroll wrapper.
 *
 * Page variant: the wrapper is a scroll region capped at the
 * viewport below the site header (svh, so the mobile URL bar
 * collapsing does not resize it). The real header row sticks to
 * its top and scrolls sideways with the body natively, pinned
 * columns included; no cloned header to keep in sync.
 *
 * Card variant: plain sideways scroll (capped region on desktop).
 * The header does not stick; a header that sticks in page scroll
 * would need a clone, which lags sideways touch scroll.
 *
 * Either way, a wide table is pinned to its natural capped width:
 * min-width floors sized for desktop otherwise inflate it past its
 * content on a phone, and the slack lands in the columns as blank
 * space you can scroll into. Tables that fit clip instead of
 * scrolling, which also drops the pinned-column cap (globals.css
 * keys it on data-table-fits) so names use the spare width.
 */
export function TableScroll({
  variant = "card",
  className,
  children,
}: {
  variant?: TableVariant | undefined;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(false);

  useEffect(() => {
    const wrapper = ref.current;
    const table = wrapper?.querySelector("table");
    if (!wrapper || !table) return;

    const measure = () => {
      // Measure the uncapped natural width via a hidden clone: the
      // pinned-column cap only applies to scrollable tables, so
      // measuring the capped table would flip fits on and off.
      const measureClone = table.cloneNode(true) as HTMLTableElement;
      measureClone.classList.add("table-measure");
      measureClone.removeAttribute("id");
      measureClone.removeAttribute("style");
      document.body.appendChild(measureClone);
      const natural = measureClone.offsetWidth;
      measureClone.remove();
      const nowFits = natural <= wrapper.clientWidth + 1;
      setFits(nowFits);
      if (nowFits) {
        // Fill the wrapper; no min-width floor wider than it.
        table.style.width = "";
        table.style.minWidth = "0px";
        table.style.maxWidth = "";
      } else {
        // Pin the table to its capped content width, so the
        // wrapper's scroll width is the table width and nothing
        // more. A min-width floor still counts where it is below
        // the content width (fixed-layout rankings squeeze their
        // item column to the floor), and a table whose min-content
        // fits the wrapper squeezes to it instead of scrolling a
        // few pixels for one wide text column.
        table.style.width = "";
        table.style.minWidth = "";
        table.style.maxWidth = "";
        const floor = parseFloat(getComputedStyle(table).minWidth) || 0;
        table.style.minWidth = "0px";
        table.style.maxWidth = "none";
        table.style.width = "max-content";
        const total = table.offsetWidth;
        table.style.width = "min-content";
        const minContent = table.offsetWidth;
        table.style.width =
          minContent <= wrapper.clientWidth + 1 && floor <= wrapper.clientWidth
            ? ""
            : `${Math.min(total, Math.max(wrapper.clientWidth, floor))}px`;
      }
    };
    measure();
    let lastWidth = wrapper.clientWidth;
    const observer = new ResizeObserver(() => {
      if (wrapper.clientWidth === lastWidth) return;
      lastWidth = wrapper.clientWidth;
      requestAnimationFrame(measure);
    });
    observer.observe(wrapper);
    return () => {
      observer.disconnect();
      table.style.width = "";
      table.style.minWidth = "";
      table.style.maxWidth = "";
    };
  }, []);

  return (
    <div
      ref={ref}
      data-table-fits={fits}
      data-table-variant={variant}
      className={cn(
        "scrollbar-thin w-full min-w-0 max-w-full overscroll-x-contain [-webkit-overflow-scrolling:touch]",
        variant === "page"
          ? // Edge to edge on mobile: bleed past main's px-3 padding
            // (layout.tsx) so the table takes the whole width.
            // overscroll-y-auto (not contain) so scrolling past the
            // region's end chains to the page: pagination, notes,
            // and the footer stay reachable.
            "-mx-3 w-[calc(100%+1.5rem)] max-w-none overflow-y-auto overscroll-y-auto border-y max-h-[calc(100svh-var(--site-header-height))] sm:mx-0 sm:w-full sm:max-w-full sm:border"
          : "sm:max-h-[70svh] sm:overflow-auto sm:overscroll-contain",
        fits ? "overflow-x-clip" : "overflow-x-auto",
        className,
      )}
    >
      {children}
    </div>
  );
}
