"use client";

import { useEffect } from "react";

/**
 * Publishes the sticky site header's measured height as
 * --site-header-height so page-table headers can stick below it.
 * The CSS fallback covers first paint.
 */
export function SiteHeaderHeight() {
  useEffect(() => {
    const header = document.querySelector("[data-site-header]");
    if (!header) return;
    const publish = () =>
      document.documentElement.style.setProperty(
        "--site-header-height",
        `${header.getBoundingClientRect().height}px`,
      );
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  return null;
}
