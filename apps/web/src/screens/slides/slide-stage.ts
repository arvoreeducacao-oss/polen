import { createContext, type ComponentType, type ReactNode } from "react";
import type { DeckPerson } from "../work/editable/presentation/deck-presence.ts";
import type { PresenterAction } from "./presenter-keys.ts";

export type SlideAct = "ask" | "askNew" | "open" | "add" | "duplicate" | "up" | "down" | "delete";

export type SlideListProps = {
  slides: readonly { id: string; title: string; builds: number }[];
  shown: number;
  picture: (index: number) => ReactNode;
  lifts: boolean;
  editing: boolean;
  people: readonly DeckPerson[];
  comments: { counts: ReadonlyMap<string, number>; canComment: boolean } | null;
  focus: { slideId: string; request: number } | null;
  acts: Partial<Record<SlideAct, (index: number) => void>>;
  notes: { text: string; slides: readonly number[]; onHide: () => void } | null;
  problem: string | null;
  onProblemSeen: () => void;
  onUndo: () => void;
  onSeen: (index: number) => void;
};

export type SlideStage = {
  List: ComponentType<SlideListProps>;
  Open: ComponentType<{ onDone: () => void }>;
};

export const SlideStageContext = createContext<SlideStage | null>(null);

export type PresenterViewProps = {
  current: number;
  total: number;
  step: number;
  steps: number;
  notes: string;
  slide: ReactNode;
  upcoming: { picture: ReactNode; title: string } | null;
  nextLabel: string;
  canGoBack: boolean;
  canGoOn: boolean;
  blank: boolean;
  pictures: readonly { id: string; picture: ReactNode }[];
  run: (action: PresenterAction) => void;
  onExit: () => void;
};

export const PresenterViewContext = createContext<ComponentType<PresenterViewProps> | null>(null);
