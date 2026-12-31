import type { Deck } from "@polen/shared";
import { DeckPresenter } from "../../../slides/presenter.tsx";
import type { EditablePresenterProps } from "../kind-view.tsx";

export function startIndexFor(content: Deck, startTarget: string | null): number {
  const index = content.slides.findIndex((slide) => slide.id === startTarget);
  return index >= 0 ? index : 0;
}

export default function PresentationPresenter({ content, startTarget, onExit }: EditablePresenterProps<Deck>) {
  return (
    <DeckPresenter deck={content} startIndex={startIndexFor(content, startTarget)} onClose={() => onExit()} managed />
  );
}
