import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import {
  ChatCircleTextIcon,
  CopyIcon,
  CursorClickIcon,
  PencilSimpleIcon,
  PictureIcon,
  SparkleIcon,
  StackIcon,
  TrashIcon,
} from "../../components/icons.tsx";
import { useEffect, useRef, useState } from "react";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { ThumbPeople, usePersonName } from "../../screens/slides/editor/deck-people.tsx";
import type { SlideAct, SlideListProps } from "../../screens/slides/slide-stage.ts";
import { heldRowOf, ItemMenu, type HeldRow, type ItemMenuEntry } from "../item-menu.tsx";
import { useRowTouch } from "../row-touch.ts";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { useSlideRoom } from "./slide-room.ts";
import "./slides.css";

const undoable: Partial<Record<SlideAct, MessageKey>> = {
  duplicate: "phoneScreens.slides.duplicated",
  delete: "phoneScreens.slides.deleted",
};

function SlideRow({
  props,
  index,
  onHold,
}: {
  props: SlideListProps;
  index: number;
  onHold: (index: number, row: HeldRow) => void;
}) {
  const { t, number, plural } = useI18n();
  const nameOf = usePersonName();
  const { onPresent } = useSlideRoom();
  const { slides, picture, people, comments, focus } = props;
  const slide = slides[index];
  const touch = useRowTouch({ onHold: (row) => onHold(index, heldRowOf(row)) });
  if (!slide) return null;
  const here = people.filter((person) => person.slideId === slide.id);
  const count = comments?.counts.get(slide.id) ?? 0;
  const name = t("deck.slideThumb", { index: index + 1 });
  const named = slide.title ? `${name}, ${slide.title}` : name;
  const commented = count > 0 ? t("slides.editor.slideComments", { label: named, count }) : named;
  const label =
    here.length > 0
      ? t("slides.editor.peopleOnSlide", { label: commented, names: here.map(nameOf).join(", ") })
      : commented;
  return (
    <li className="ph-slide" data-slide={index} data-focused={focus?.slideId === slide.id || undefined}>
      <span className="ph-slide-number num" aria-hidden="true">
        {number(index + 1)}
        {slide.builds > 0 ? (
          <span title={plural("deck.builds", slide.builds)}>
            <StackIcon size={14} weight="bold" />
          </span>
        ) : null}
      </span>
      <div className="ph-slide-picture" {...touch}>
        {picture(index)}
        <button
          type="button"
          className="ph-slide-open"
          aria-label={onPresent ? t("phoneScreens.slides.presentFrom", { slide: label }) : label}
          onClick={() => {
            if (!onPresent) return;
            feel("tap");
            onPresent(slide.id);
          }}
        />
        <ThumbPeople people={here} />
        {count > 0 ? (
          <span className="ph-slide-talk num" aria-hidden="true">
            <ChatCircleTextIcon size={14} weight="bold" />
            {number(count)}
          </span>
        ) : null}
      </div>
    </li>
  );
}

export function SlideList(props: SlideListProps) {
  const { t, number } = useI18n();
  const { onAsk, onComment, onCount } = useSlideRoom();
  const list = useRef<HTMLOListElement>(null);
  const [held, setHeld] = useState<{ index: number; row: HeldRow } | null>(null);
  const { slides, picture, lifts, editing, comments, focus, acts, notes, problem, onProblemSeen, onSeen } = props;
  const total = slides.length;
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => onCount(total), [onCount, total]);
  useEffect(() => {
    if (!problem) return;
    feel("wrong");
    showToast({ text: problem });
    onProblemSeen();
  }, [problem, onProblemSeen]);

  const start = useRef(props.shown);
  useEffect(() => {
    if (start.current > 0) list.current?.children[start.current]?.scrollIntoView({ block: "center" });
  }, []);

  useEffect(() => {
    const root = list.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const seen = entries.find((entry) => entry.isIntersecting)?.target;
        if (seen instanceof HTMLElement) latest.current.onSeen(Number(seen.dataset.slide));
      },
      { rootMargin: "-38% 0px -61% 0px" },
    );
    for (const row of root.children) observer.observe(row);
    return () => observer.disconnect();
  }, [total]);

  const counted = useRef(total);
  useEffect(() => {
    const grew = total > counted.current;
    counted.current = total;
    if (grew) list.current?.children[latest.current.shown]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [total]);

  const wanted = focus?.slideId ?? null;
  const request = focus?.request ?? 0;
  useEffect(() => {
    if (wanted === null) return;
    const at = latest.current.slides.findIndex((slide) => slide.id === wanted);
    if (at >= 0) list.current?.children[at]?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [wanted, request]);

  const act = (name: SlideAct, index: number) => {
    acts[name]?.(index);
    const done = undoable[name];
    if (!done) return;
    feel("done");
    showToast({
      text: t(done),
      action: { label: t("phoneScreens.doc.undo"), run: () => latest.current.onUndo() },
    });
  };

  const entriesFor = (index: number): ItemMenuEntry[] => {
    const entry = (name: SlideAct, label: MessageKey, rest: Omit<ItemMenuEntry, "id" | "label" | "onSelect">) =>
      acts[name] ? [{ id: name, label: t(label), ...rest, onSelect: () => act(name, index) }] : [];
    const asks = acts.ask ? () => acts.ask?.(index) : onAsk ? () => onAsk(index + 1) : null;
    return [
      ...(asks ? [{ id: "ask", icon: ChatCircleTextIcon, label: t("phoneScreens.slides.ask"), onSelect: asks }] : []),
      ...(comments?.canComment && onComment
        ? [
            {
              id: "comment",
              icon: ChatCircleTextIcon,
              label: t("phoneScreens.slides.comment"),
              onSelect: () => {
                onSeen(index);
                onComment();
              },
            },
          ]
        : []),
      ...entry("open", editing ? "phoneScreens.slides.edit" : "phoneScreens.slides.commentPiece", {
        icon: editing ? PencilSimpleIcon : CursorClickIcon,
      }),
      ...entry("askNew", "phoneScreens.slides.askNew", { icon: SparkleIcon }),
      ...entry("add", "phoneScreens.slides.add", { icon: PlusIcon }),
      ...entry("duplicate", "slides.editor.duplicate", { icon: CopyIcon }),
      ...entry("up", "slides.editor.moveUp", { icon: ArrowUpIcon, disabled: index === 0 }),
      ...entry("down", "slides.editor.moveDown", { icon: ArrowDownIcon, disabled: index === total - 1 }),
      ...entry("delete", "slides.editor.delete", {
        icon: TrashIcon,
        danger: true,
        apart: true,
        disabled: total === 1,
      }),
    ];
  };

  const heldEntries = held ? entriesFor(held.index) : [];
  return (
    <div className="ph-slides">
      {notes ? (
        <div className="ph-notice" role="status">
          <PictureIcon size={20} weight="bold" aria-hidden="true" />
          <span className="ph-grow">
            {notes.text}{" "}
            <span className="num">
              {notes.slides.map((at) => t("slides.import.slide", { index: number(at + 1) })).join(", ")}
            </span>
          </span>
          <button type="button" className="ph-hit" aria-label={t("slides.import.dismiss")} onClick={notes.onHide}>
            <XIcon size={18} weight="bold" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <ol ref={list} className="ph-slide-list" aria-label={t("slides.editor.slides")}>
        {slides.map((slide, index) => (
          <SlideRow
            key={slide.id}
            props={props}
            index={index}
            onHold={(at, row) => {
              if (entriesFor(at).length > 0) setHeld({ index: at, row });
            }}
          />
        ))}
      </ol>
      {held && heldEntries.length > 0 ? (
        <ItemMenu
          className="ph-slide-menu"
          label={t("slides.editor.slideActions", { index: held.index + 1 })}
          row={held.row}
          note={lifts ? undefined : t("deck.slideThumb", { index: held.index + 1 })}
          lifted={lifts ? <div className="ph-slide-picture">{picture(held.index)}</div> : undefined}
          entries={heldEntries}
          onClose={() => setHeld(null)}
        />
      ) : null}
    </div>
  );
}
