import { useEffect } from "react";

export type ThemeChoice = "light" | "dark" | "system";

export const themeStorageKey = "polen-theme";

export function resolveTheme(choice: ThemeChoice, prefersDark: boolean): "light" | "dark" {
  return choice === "dark" || (choice === "system" && prefersDark) ? "dark" : "light";
}

function rememberTheme(choice: ThemeChoice): void {
  try {
    window.localStorage.setItem(themeStorageKey, choice);
  } catch {
    return;
  }
}

export function useAppliedTheme(choice: ThemeChoice | undefined): void {
  useEffect(() => {
    if (!choice) return;
    rememberTheme(choice);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const theme = resolveTheme(choice, media.matches);
      document.documentElement.dataset.theme = theme;
      for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"][data-theme]')) {
        meta.media = meta.dataset.theme === theme ? "all" : "not all";
      }
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [choice]);
}
