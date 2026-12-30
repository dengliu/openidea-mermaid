import { useEffect, useState } from "react";
import type { OpenideaTheme } from "./openidea";

function applyTheme(theme: OpenideaTheme | null | undefined): string {
  const root = document.documentElement;
  if (!theme) {
    const prefersDark =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    const mode = prefersDark ? "dark" : "light";
    root.dataset.theme = mode;
    return mode;
  }
  const mode = theme.dark ? "dark" : "light";
  root.dataset.theme = mode;
  for (const [k, v] of Object.entries(theme.vars)) {
    root.style.setProperty(k, v);
  }
  return `${mode}:${theme.vars["--bg-editor"] ?? ""}:${theme.vars["--accent"] ?? ""}`;
}

export function useOpenideaTheme(): string {
  const [themeKey, setThemeKey] = useState(() => applyTheme(window.openidea?.theme));

  useEffect(() => {
    setThemeKey(applyTheme(window.openidea?.theme));
    window.openidea?.onThemeChange((next) => {
      setThemeKey(applyTheme(next));
    });
  }, []);

  return themeKey;
}
