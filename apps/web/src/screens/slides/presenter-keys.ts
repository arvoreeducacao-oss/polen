export type PresenterAction =
  | { type: "next" }
  | { type: "previous" }
  | { type: "first" }
  | { type: "last" }
  | { type: "goto"; index: number }
  | { type: "presenter" }
  | { type: "grid" }
  | { type: "blank" }
  | { type: "escape" };

const nextKeys = new Set(["ArrowRight", "ArrowDown", "PageDown", " ", "n", "N"]);
const previousKeys = new Set(["ArrowLeft", "ArrowUp", "PageUp", "Backspace"]);

export function presenterKeyAction(key: string, typed: string): { action: PresenterAction | null; typed: string } {
  if (/^\d$/.test(key)) return { action: null, typed: `${typed}${key}`.slice(-3) };
  if (key === "Enter") {
    if (typed) return { action: { type: "goto", index: Number(typed) - 1 }, typed: "" };
    return { action: { type: "next" }, typed: "" };
  }
  if (nextKeys.has(key)) return { action: { type: "next" }, typed: "" };
  if (previousKeys.has(key)) return { action: { type: "previous" }, typed: "" };
  if (key === "Home") return { action: { type: "first" }, typed: "" };
  if (key === "End") return { action: { type: "last" }, typed: "" };
  if (key === "p" || key === "P") return { action: { type: "presenter" }, typed: "" };
  if (key === "g" || key === "G") return { action: { type: "grid" }, typed: "" };
  if (key === "b" || key === "B" || key === ".") return { action: { type: "blank" }, typed: "" };
  if (key === "Escape") return { action: { type: "escape" }, typed: "" };
  return { action: null, typed };
}
