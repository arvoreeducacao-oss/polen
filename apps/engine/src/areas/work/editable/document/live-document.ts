import type { DocumentBlock } from "@polen/shared";
import type { LiveRoomKind } from "@polen/shared/live-room";

export type LiveFocus =
  { cell: { sheetId: string; row: number; column: number } } | { slide: { slideId: string; selected: string[] } };

export type LiveDocumentSession = {
  others: () => string[];
  blocks: () => DocumentBlock[];
  write: (blocks: readonly DocumentBlock[]) => { blocks: number; cells: number };
  liveContent: () => { kind: LiveRoomKind; content: Record<string, unknown> } | null;
  writeLiveContent: (kind: LiveRoomKind, content: object) => void;
  begin: (label: string, total: number) => void;
  step: (done: number) => void;
  focus: (focus: LiveFocus | null) => void;
  stopped: () => boolean;
  end: (model: string | null) => Promise<void>;
};

export type LiveDocuments = {
  open: (artifactId: string, conversationId: string) => Promise<LiveDocumentSession | null>;
  settled: (artifactId: string, localVersion: number) => Promise<void>;
};
