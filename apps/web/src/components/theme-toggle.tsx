"use client";

import { Moon, Sun } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";

function subscribe() {
  return () => {};
}

function isDark() {
  return document.documentElement.classList.contains("dark");
}

/**
 * Light/dark toggle. Preference lives in localStorage (no secrets, no
 * cookie); the layout's inline script applies it before first paint.
 */
export function ThemeToggle() {
  const initialDark = useSyncExternalStore(subscribe, isDark, () => false);
  const [override, setOverride] = useState<boolean | null>(null);
  const dark = override ?? initialDark;

  function toggle() {
    const next = !isDark();
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("theme", next ? "dark" : "light");
    } catch {
      // Storage unavailable (private mode): theme just won't persist.
    }
    setOverride(next);
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={toggle}
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
    >
      {dark ? <Sun aria-hidden /> : <Moon aria-hidden />}
    </Button>
  );
}
