import { createContext, useContext, type ComponentType, type ReactNode } from "react";
import type { ArtifactSummary, ArtifactVersion, ArtifactVersionInfo, ModelSelection } from "@polen/shared";
import type { VersionNames } from "../../drive/edit-in-polen.tsx";

export type PanelToggle = { on: boolean; onToggle: () => void };

export type PanelFile = {
  artifact: ArtifactSummary;
  version: ArtifactVersion;
  raw: string;
  shownId: string;
  versions: ArtifactVersionInfo[];
  names: VersionNames | null;
  model: ModelSelection | null;
  startTarget: string | null;
  changes: PanelToggle | null;
  code: PanelToggle | null;
  writing: boolean;
  openVersions: boolean;
  onVersionsOpened?: () => void;
  onPickVersion: (version: number) => void;
  onSend: ((text: string) => Promise<void>) | null;
};

export type PanelHeadProps = {
  tile: ReactNode;
  title: string;
  sub?: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
  closeLabel: string;
  onClose: () => void;
};

export type PanelPlace = {
  Head: ComponentType<PanelHeadProps>;
  Bar: ComponentType<{ file: PanelFile }>;
  Foot: ComponentType<{ children: ReactNode }>;
};

export const PanelPlaceContext = createContext<PanelPlace | null>(null);

export function usePanelPlace(): PanelPlace | null {
  return useContext(PanelPlaceContext);
}
