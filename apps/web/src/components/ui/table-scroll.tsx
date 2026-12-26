"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Table scroll wrapper. On desktop the table scrolls inside a capped
 * region. On mobile there is no inner vertical scroll (the page scrolls
 * as one), and a sticky header row only sticks to the viewport when the
 * wrapper is not a scroll container: overflow-x-auto silently breaks
 * position: sticky for the header. So when the table fits the wrapper
 * width, the wrapper clips instead of scrolling and the header sticks
 * under the site header. Wide tables scroll in a region capped to
 * the viewport below the site header, so the header row sticks at
 * the top of that region on both axes (an uncapped overflow-x-auto
 * wrapper is a scroll container that never scrolls vertically, so
 * sticky headers scroll away with the page).
 */
export function TableScroll({
  className,
  children,
}: {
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
      const clone = table.cloneNode(true) as HTMLTableElement;
      clone.classList.add("table-measure");
      clone.removeAttribute("id");
      document.body.appendChild(clone);
      const natural = clone.offsetWidth;
      clone.remove();
      setFits(natural <= wrapper.clientWidth + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrapper);
    observer.observe(table);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      data-table-fits={fits}
      className={cn(
        "scrollbar-thin w-full min-w-0 max-w-full overscroll-x-contain [-webkit-overflow-scrolling:touch] sm:max-h-[70svh] sm:overflow-auto sm:overscroll-contain",
        fits
          ? "overflow-x-clip"
          : "max-h-[calc(100svh-var(--site-header-height))] overflow-auto sm:static sm:max-h-[70svh]",
        className,
      )}
    >
      {children}
    </div>
  );
}
