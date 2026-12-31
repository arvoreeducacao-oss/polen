import type { DeckThemeName } from "@polen/shared";

export type DeckTheme = {
  name: DeckThemeName;
  background: string;
  sectionBackground: string;
  surface: string;
  line: string;
  text: string;
  muted: string;
  faint: string;
  accent: string;
  accentSoft: string;
  onAccent: string;
  chart: readonly string[];
  dark: boolean;
};

export const deckThemeTokens: Record<DeckThemeName, DeckTheme> = {
  moss: {
    name: "moss",
    background: "#FEFEFC",
    sectionBackground: "#FFF3CC",
    surface: "#F4F4F2",
    line: "#E4E2DB",
    text: "#1F1D18",
    muted: "#66635B",
    faint: "#8F8C83",
    accent: "#805800",
    accentSoft: "#FFF3CC",
    onAccent: "#FEFEFC",
    chart: ["#FFC21A", "#2F6FE0", "#0E9384", "#6C55E0", "#E0583A", "#8F8C83"],
    dark: false,
  },
  paper: {
    name: "paper",
    background: "#F7F3EC",
    sectionBackground: "#EFE4D6",
    surface: "#FFFDF9",
    line: "#E6DED1",
    text: "#2A2622",
    muted: "#6B6259",
    faint: "#958B80",
    accent: "#9A4E2A",
    accentSoft: "#F1E2D8",
    onAccent: "#FFF8F3",
    chart: ["#9A4E2A", "#D29A6E", "#5E6B45", "#4B5D7A", "#B5832E", "#6B6259"],
    dark: false,
  },
  ocean: {
    name: "ocean",
    background: "#F7F9FC",
    sectionBackground: "#E1EAFB",
    surface: "#FFFFFF",
    line: "#DCE3EE",
    text: "#121A2A",
    muted: "#55617A",
    faint: "#8590A6",
    accent: "#2457C5",
    accentSoft: "#E1EAFB",
    onAccent: "#F3F7FF",
    chart: ["#2457C5", "#7FA3E6", "#1F8A70", "#D0812B", "#8E44AD", "#55617A"],
    dark: false,
  },
  graphite: {
    name: "graphite",
    background: "#121210",
    sectionBackground: "#2A2823",
    surface: "#1C1B18",
    line: "#2A2823",
    text: "#F2F0E9",
    muted: "#A8A49A",
    faint: "#8C887E",
    accent: "#FFC21A",
    accentSoft: "#3A2F17",
    onAccent: "#1F1D18",
    chart: ["#FFC21A", "#A9C6F7", "#8ED8CD", "#C7BCF8", "#F3A08C", "#A8A49A"],
    dark: true,
  },
};

export function deckTheme(name: DeckThemeName): DeckTheme {
  return deckThemeTokens[name];
}

const themeColorKeys = [
  "background",
  "sectionBackground",
  "surface",
  "line",
  "text",
  "muted",
  "faint",
  "accent",
  "accentSoft",
  "onAccent",
] as const;

function isThemeColor(color: string): color is (typeof themeColorKeys)[number] {
  return (themeColorKeys as readonly string[]).includes(color);
}

export function deckColor(theme: DeckTheme, color: string): string {
  if (/^#[0-9a-fA-F]{6}$/.test(color)) return color;
  if (color === "none") return "transparent";
  return isThemeColor(color) ? theme[color] : theme.text;
}

const colorVariables: Record<string, string> = { background: "bg", accentSoft: "accent-soft" };

export function deckColorVar(color: string): string {
  if (/^#[0-9a-fA-F]{6}$/.test(color)) return color;
  if (color === "none") return "transparent";
  if (!isThemeColor(color) || color === "sectionBackground") return "var(--deck-text)";
  return `var(--deck-${colorVariables[color] ?? color})`;
}

export function deckSeriesColor(theme: DeckTheme, index: number): string {
  return theme.chart[index % theme.chart.length] ?? theme.accent;
}
