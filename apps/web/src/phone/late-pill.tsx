import type { ReactNode } from "react";

export function LatePill({ title, shown, children }: { title: string; shown: boolean; children?: ReactNode }) {
  return (
    <div className="ph-pill ph-glass ph-pill-late" data-visible={shown} aria-hidden="true">
      <span className="ph-pill-name ph-cut">{title}</span>
      {children}
    </div>
  );
}
