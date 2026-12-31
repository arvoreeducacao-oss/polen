import { greenTheme } from "@univerjs/themes";

export const sheetHoney = {
  50: "#fff8e1",
  100: "#fff3cc",
  200: "#ffe9a3",
  300: "#ffdc70",
  400: "#ffc21a",
  500: "#e2a500",
  600: "#c48f00",
  700: "#805800",
  800: "#5f4200",
  900: "#3d2b00",
};

export const sheetNeutral = {
  0: "#fefefc",
  50: "#faf9f6",
  100: "#f4f4f2",
  200: "#ecebe6",
  300: "#d9d7d0",
  400: "#8f8c83",
  500: "#75726a",
  600: "#66635b",
  700: "#46443d",
  800: "#2f2d28",
  900: "#1f1d18",
};

export const polenSheetTheme = { ...greenTheme, primary: sheetHoney, gray: { ...sheetNeutral, 1000: "#000000" } };
