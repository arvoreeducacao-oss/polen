import { useLayoutEffect, useState } from "react";

const expandedWidth = 820;

export function useEditorMode(): { ref: (node: HTMLDivElement | null) => void; mode: "panel" | "expanded" } {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<"panel" | "expanded">("panel");
  useLayoutEffect(() => {
    if (!node) return;
    const measure = () => setMode(node.clientWidth >= expandedWidth ? "expanded" : "panel");
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return { ref: setNode, mode };
}
