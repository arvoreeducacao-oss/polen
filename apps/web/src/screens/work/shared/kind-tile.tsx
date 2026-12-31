import type { ReactNode } from "react";
import { KindIcon } from "../artifacts/kind.tsx";

export type PanelTone = "water" | "lilac" | "coral" | "neutral";

const kindTones: Record<string, PanelTone> = {
  spreadsheet: "water",
  markdown: "lilac",
  document: "lilac",
  presentation: "coral",
  deck: "coral",
  video: "coral",
};

export function kindTone(kind: string): PanelTone {
  return kindTones[kind] ?? "neutral";
}

export function PanelTile({ tone, children }: { tone: PanelTone; children: ReactNode }) {
  return (
    <span className={`panel-tile ${tone}`} aria-hidden="true">
      {children}
    </span>
  );
}

export function KindTile({ kind }: { kind: string }) {
  return (
    <PanelTile tone={kindTone(kind)}>
      <KindIcon kind={kind} size={17} weight="fill" />
    </PanelTile>
  );
}
