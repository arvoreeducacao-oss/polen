export const documentColors = [
  "default",
  "gray",
  "brown",
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
] as const;
export type DocumentColor = (typeof documentColors)[number];

export function isDocumentColor(value: string): value is DocumentColor {
  return (documentColors as readonly string[]).includes(value);
}

export const documentAlignments = ["left", "center", "right", "justify"] as const;
export type DocumentAlignment = (typeof documentAlignments)[number];
