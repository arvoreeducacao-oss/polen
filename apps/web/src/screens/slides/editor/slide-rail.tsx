import { ArrowsLeftRightIcon, DotsThreeIcon, PlusIcon } from "@phosphor-icons/react";
import type { Deck } from "@polen/shared";
import { memo, useState, type DragEvent, type KeyboardEvent } from "react";
import { useI18n } from "../../../lib/i18n.tsx";
import { usePopover } from "../../work/shared/hooks.ts";
import type { DeckPerson } from "../../work/editable/presentation/deck-presence.ts";
import { SlideCanvas } from "../slide-canvas.tsx";
import { ThumbPeople, usePersonName } from "./deck-people.tsx";
import { transitionNameKeys } from "./pickers.tsx";

export type RailAction = "duplicate" | "up" | "down" | "delete";

const nobody: readonly DeckPerson[] = [];
const noComments: ReadonlyMap<string, number> = new Map();

export const SlideThumb = memo(
  function SlideThumb({ deck, index }: { deck: Deck; index: number }) {
    return <SlideCanvas deck={deck} index={index} />;
  },
  (before, after) =>
    before.index === after.index &&
    before.deck.slides[before.index] === after.deck.slides[after.index] &&
    before.deck.theme === after.deck.theme &&
    before.deck.footer === after.deck.footer &&
    before.deck.slides.length === after.deck.slides.length,
);

function ThumbMenu({
  index,
  total,
  onAction,
}: {
  index: number;
  total: number;
  onAction: (action: RailAction) => void;
}) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const pick = (action: RailAction) => {
    setOpen(false);
    onAction(action);
  };
  return (
    <div className="pop-anchor deck-thumb-menu" ref={ref}>
      <button
        className="ib"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("slides.editor.slideActions", { index: index + 1 })}
        title={t("slides.editor.slideActions", { index: index + 1 })}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((value) => !value);
        }}
      >
        <DotsThreeIcon size={16} weight="bold" />
      </button>
      {open ? (
        <div className="pop artifact-menu" role="menu" style={{ left: 0, top: 30, width: 180 }}>
          <button className="menu-row" role="menuitem" onClick={() => pick("duplicate")}>
            {t("slides.editor.duplicate")}
          </button>
          <button className="menu-row" role="menuitem" disabled={index === 0} onClick={() => pick("up")}>
            {t("slides.editor.moveUp")}
          </button>
          <button className="menu-row" role="menuitem" disabled={index === total - 1} onClick={() => pick("down")}>
            {t("slides.editor.moveDown")}
          </button>
          <div className="divider" />
          <button className="menu-row danger" role="menuitem" disabled={total === 1} onClick={() => pick("delete")}>
            {t("slides.editor.delete")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function SlideRail({
  deck,
  selected,
  orientation,
  readOnly,
  onSelect,
  onAction,
  onMove,
  onNewSlide,
  people = nobody,
  commentCounts = noComments,
}: {
  deck: Deck;
  selected: number;
  orientation: "vertical" | "horizontal";
  readOnly: boolean;
  onSelect: (index: number) => void;
  onAction: (index: number, action: RailAction) => void;
  onMove: (from: number, to: number) => void;
  onNewSlide: () => void;
  people?: readonly DeckPerson[];
  commentCounts?: ReadonlyMap<string, number>;
}) {
  const { t, number } = useI18n();
  const nameOf = usePersonName();
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const previousKey = orientation === "vertical" ? "ArrowUp" : "ArrowLeft";
  const nextKey = orientation === "vertical" ? "ArrowDown" : "ArrowRight";

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === previousKey || event.key === nextKey) {
      event.preventDefault();
      const target = event.key === previousKey ? index - 1 : index + 1;
      if (target < 0 || target >= deck.slides.length) return;
      if (event.altKey && !readOnly) onMove(index, target);
      onSelect(target);
      const list = event.currentTarget.closest(".deck-rail-list");
      requestAnimationFrame(() => list?.querySelectorAll<HTMLButtonElement>(".deck-thumb-button")[target]?.focus());
      return;
    }
    if (!readOnly && (event.key === "Delete" || event.key === "Backspace") && deck.slides.length > 1) {
      event.preventDefault();
      onAction(index, "delete");
      return;
    }
    if (!readOnly && (event.metaKey || event.ctrlKey) && event.key === "d") {
      event.preventDefault();
      onAction(index, "duplicate");
    }
  };

  const drop = (event: DragEvent, index: number) => {
    event.preventDefault();
    if (dragging !== null && dragging !== index) onMove(dragging, index);
    setDragging(null);
    setOver(null);
  };

  return (
    <nav className={`deck-rail ${orientation}`} aria-label={t("slides.editor.slides")}>
      <ol className="deck-rail-list">
        {deck.slides.map((slide, index) => {
          const here = people.filter((person) => person.slideId === slide.id);
          const comments = commentCounts.get(slide.id) ?? 0;
          const slideLabel = t("slides.slideLabel", { index: index + 1, total: deck.slides.length });
          const label =
            comments > 0 ? t("slides.editor.slideComments", { label: slideLabel, count: comments }) : slideLabel;
          return (
            <li
              key={slide.id}
              className={`deck-thumb${index === selected ? " on" : ""}${over === index ? " drop" : ""}`}
              draggable={!readOnly}
              onDragStart={() => setDragging(index)}
              onDragOver={(event) => {
                if (dragging === null) return;
                event.preventDefault();
                setOver(index);
              }}
              onDragLeave={() => setOver((value) => (value === index ? null : value))}
              onDrop={(event) => drop(event, index)}
              onDragEnd={() => {
                setDragging(null);
                setOver(null);
              }}
            >
              <span className="deck-thumb-number">
                {index + 1}
                {slide.transition !== "none" ? (
                  <span
                    className="deck-thumb-transition"
                    role="img"
                    aria-label={t("slides.transition.onSlide", { name: t(transitionNameKeys[slide.transition]) })}
                    title={t("slides.transition.onSlide", { name: t(transitionNameKeys[slide.transition]) })}
                  >
                    <ArrowsLeftRightIcon size={11} />
                  </span>
                ) : null}
              </span>
              <button
                className="deck-thumb-button"
                aria-current={index === selected ? "true" : undefined}
                aria-label={
                  here.length > 0
                    ? t("slides.editor.peopleOnSlide", { label, names: here.map(nameOf).join(", ") })
                    : label
                }
                onClick={() => onSelect(index)}
                onKeyDown={(event) => onKeyDown(event, index)}
              >
                <SlideThumb deck={deck} index={index} />
                <ThumbPeople people={here} />
                {comments > 0 ? (
                  <span className="deck-thumb-comments num" aria-hidden="true">
                    {number(comments)}
                  </span>
                ) : null}
              </button>
              {readOnly ? null : (
                <ThumbMenu index={index} total={deck.slides.length} onAction={(action) => onAction(index, action)} />
              )}
            </li>
          );
        })}
      </ol>
      {readOnly ? null : (
        <button className="btn g sm deck-new-slide" onClick={onNewSlide}>
          <PlusIcon size={14} />
          {t("slides.editor.newSlide")}
        </button>
      )}
    </nav>
  );
}
