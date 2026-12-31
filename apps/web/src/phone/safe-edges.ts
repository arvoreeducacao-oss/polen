export type SafeEdges = { top: number; bottom: number };

export function safeEdges(): SafeEdges {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const size = (name: string) => Number.parseFloat(style.getPropertyValue(name)) || 0;
  return {
    top: size("--ph-safe-top"),
    bottom: root.dataset.keyboard === "open" ? 0 : size("--ph-safe-bottom"),
  };
}
