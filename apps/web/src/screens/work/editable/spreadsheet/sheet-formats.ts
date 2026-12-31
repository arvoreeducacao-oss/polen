import type { Locale } from "@polen/shared/i18n";
import { defaultBorderColor } from "@polen/shared/spreadsheet";

export type NumberFormats = { currency: string; currencySymbol: string; percent: string; number: string };

export function numberFormats(locale: Locale): NumberFormats {
  if (locale === "pt-BR") return { currency: '"R$" #,##0.00', currencySymbol: "R$", percent: "0%", number: "#,##0" };
  return { currency: '"$"#,##0.00', currencySymbol: "$", percent: "0%", number: "#,##0" };
}

export const fillSwatches = [
  "#EDF4EF",
  "#E2EDE5",
  "#FFF1A8",
  "#FDE2CF",
  "#F9D7D7",
  "#E3E9F8",
  "#ECE4F6",
  "#F0F2F0",
] as const;

export const textSwatches = [
  "#16191A",
  "#5B6361",
  "#2E6A47",
  "#2B6CD4",
  "#A2382A",
  "#C7861C",
  "#7A5512",
  "#6B4FA0",
] as const;

export const borderColor = defaultBorderColor;
