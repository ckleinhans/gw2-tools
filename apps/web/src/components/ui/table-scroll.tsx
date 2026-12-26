"use client";

import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";

import { cn } from "@/lib/utils";

type HeaderClone = {
  html: string;
  widths: number[];
  total: number;
  pinned: { index: number; left: number; width: number; html: string }[];
};

/**
 * Table scroll wrapper. A wide table needs overflow-x-auto, which
 * makes the wrapper a scroll container on both axes: a sticky header
 * row then anchors inside the wrapper instead of the viewport, so on
 * mobile it scrolls away with the page (and capping the wrapper
 * height traps vertical scroll inside the card, which iOS Safari
 * repaints badly). Instead, wide tables on mobile get a cloned
 * header bar outside the scroller: it sticks under the site header
 * in normal page scroll, translates sideways in sync with the
 * wrapper, and pinned header cells overlay at their left offsets.
 * The original thead hides; a colgroup pins column widths so hiding
 * it does not reflow the body. Tables that fit keep the real sticky
 * header (wrapper clips, no scroll container), and desktop keeps
 * the capped scroll region with top-0 headers.
 */
export function TableScroll({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const headerInnerRef = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(false);
  const [clone, setClone] = useState<HeaderClone | null>(null);

  useEffect(() => {
    const wrapper = ref.current;
    const table = wrapper?.querySelector("table");
    if (!wrapper || !table) return;
    const mobile = window.matchMedia("(max-width: 639px)");

    const clearClone = () => {
      table.querySelector("colgroup[data-clone-cols]")?.remove();
      table.style.tableLayout = "";
      table.style.width = "";
    };

    const measure = () => {
      // Measure the uncapped natural width via a hidden clone: the
      // pinned-column cap only applies to scrollable tables, so
      // measuring the capped table would flip fits on and off.
      const measureClone = table.cloneNode(true) as HTMLTableElement;
      measureClone.classList.add("table-measure");
      measureClone.removeAttribute("id");
      measureClone.querySelector("colgroup[data-clone-cols]")?.remove();
      document.body.appendChild(measureClone);
      const natural = measureClone.offsetWidth;
      measureClone.remove();
      const nowFits = natural <= wrapper.clientWidth + 1;
      setFits(nowFits);

      const thead = table.querySelector("thead");
      if (nowFits || !mobile.matches || !thead) {
        clearClone();
        setClone((prev) => (prev === null ? prev : null));
        return;
      }
      const heads = [...thead.querySelectorAll("th")];
      const widths = heads.map((th) => th.offsetWidth);
      // A re-measure after the clone hid the original thead reads
      // 0px widths; keep the existing clone instead of rebuilding.
      if (widths.some((width) => width === 0)) return;
      const total = widths.reduce((sum, w) => sum + w, 0);
      const pinned = heads.flatMap((th, index) => {
        const style = getComputedStyle(th);
        if (style.position !== "sticky" || style.left === "auto") return [];
        return [
          {
            index,
            left: parseFloat(style.left) || 0,
            width: widths[index]!,
            html: th.outerHTML,
          },
        ];
      });
      const html = thead.outerHTML;
      // Pin body column widths before the original thead hides.
      clearClone();
      const colgroup = document.createElement("colgroup");
      colgroup.dataset.cloneCols = "";
      for (const width of widths) {
        const col = document.createElement("col");
        col.style.width = `${width}px`;
        colgroup.appendChild(col);
      }
      table.insertBefore(colgroup, thead);
      table.style.tableLayout = "fixed";
      table.style.width = `${total}px`;
      setClone((prev) =>
        prev &&
        prev.html === html &&
        prev.total === total &&
        prev.widths.join() === widths.join()
          ? prev
          : { html, widths, total, pinned },
      );
    };
    measure();
    let lastWidth = wrapper.clientWidth;
    const observer = new ResizeObserver(() => {
      // Height-only resizes (clone bar mounting, rows loading) must
      // not re-measure: the hidden thead would read 0px widths.
      if (wrapper.clientWidth === lastWidth) return;
      lastWidth = wrapper.clientWidth;
      // Restore the original thead so widths measure real again.
      clearClone();
      setClone(null);
      requestAnimationFrame(measure);
    });
    observer.observe(wrapper);
    mobile.addEventListener("change", measure);
    return () => {
      observer.disconnect();
      mobile.removeEventListener("change", measure);
      clearClone();
    };
  }, []);

  const syncHeader = () => {
    const wrapper = ref.current;
    const inner = headerInnerRef.current;
    if (wrapper && inner) {
      inner.style.transform = `translateX(${-wrapper.scrollLeft}px)`;
    }
  };

  // Sortable headers live in the hidden original thead; forward
  // clicks from the clone to the matching original button.
  const forwardClick = (event: MouseEvent) => {
    const button = (event.target as HTMLElement).closest("button");
    if (!button) return;
    const bar = event.currentTarget as HTMLElement;
    const index = [...bar.querySelectorAll("button")].indexOf(button);
    const original = ref.current
      ?.querySelector("thead")
      ?.querySelectorAll("button")[index];
    original?.click();
  };

  return (
    <>
      {clone && (
        <div
          aria-hidden
          onClick={forwardClick}
          className="table-header-clone sticky top-[var(--site-header-height)] z-30 overflow-hidden bg-card sm:hidden"
        >
          <div
            ref={headerInnerRef}
            style={{ width: clone.total }}
            className="will-change-transform"
          >
            <table
              className="border-separate border-spacing-0 bg-card text-sm"
              style={{ width: clone.total, tableLayout: "fixed" }}
            >
              <colgroup>
                {clone.widths.map((width, i) => (
                  <col key={i} style={{ width }} />
                ))}
              </colgroup>
              <thead
                dangerouslySetInnerHTML={{
                  __html: clone.html.replace(/^<thead[^>]*>|<\/thead>$/g, ""),
                }}
              />
            </table>
          </div>
          {clone.pinned.map((cell) => (
            <div
              key={cell.index}
              className="absolute top-0 bg-card"
              style={{ left: cell.left, width: cell.width }}
            >
              <table
                className="border-separate border-spacing-0 bg-card text-sm"
                style={{ width: cell.width, tableLayout: "fixed" }}
              >
                <thead>
                  <tr dangerouslySetInnerHTML={{ __html: cell.html }} />
                </thead>
              </table>
            </div>
          ))}
        </div>
      )}
      <div
        ref={ref}
        data-table-fits={fits}
        data-header-clone={clone ? true : undefined}
        onScroll={syncHeader}
        className={cn(
          "scrollbar-thin w-full min-w-0 max-w-full overscroll-x-contain [-webkit-overflow-scrolling:touch] sm:max-h-[70svh] sm:overflow-auto sm:overscroll-contain",
          fits ? "overflow-x-clip" : "overflow-x-auto",
          className,
        )}
      >
        {children}
      </div>
    </>
  );
}
