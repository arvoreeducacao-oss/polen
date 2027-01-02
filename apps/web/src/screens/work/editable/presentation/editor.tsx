import { deckLayoutShows, type Deck, type DeckImage } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { WarningCircleIcon } from "../../../../components/icons.tsx";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import { DeckEditor, type DeckAskRequest, type DeckComments } from "../../../slides/deck-editor.tsx";
import type { EditableEditorProps } from "../kind-view.tsx";
import { uploadEditableImage } from "../images.tsx";
import { useEditorMode } from "../use-editor-mode.ts";
import { usePresentationRoom } from "./presentation-room.ts";
import { liveSlidesOf, liveSlidesSignature, slideAnchorOf, useSlideComments } from "./slide-comments.ts";
import { DeckImagePicker, deckImageFrom, droppedImage, placeDeckImage, uploadProblemKey } from "./image-picker.tsx";

export default function PresentationEditor({
  artifactId,
  version,
  title,
  content,
  readOnly,
  onChange,
  onAskPolen,
  onFocusTarget,
  room = null,
}: EditableEditorProps<Deck>) {
  const { t } = useI18n();
  const live = usePresentationRoom(room);
  const deck = live.deck ?? content;
  const change = live.deck ? live.change : onChange;
  const locked = readOnly || (room !== null && !live.writable);
  const { ref, mode } = useEditorMode();
  const [picking, setPicking] = useState(false);
  const pickResolve = useRef<((image: DeckImage | null) => void) | null>(null);
  const pickImage = useCallback(
    () =>
      new Promise<DeckImage | null>((resolve) => {
        pickResolve.current?.(null);
        pickResolve.current = resolve;
        setPicking(true);
      }),
    [],
  );
  const finishPick = useCallback((image: DeckImage | null) => {
    pickResolve.current?.(image);
    pickResolve.current = null;
    setPicking(false);
  }, []);
  const selected = useRef<string | null>(null);
  const latest = useRef(deck);
  useLayoutEffect(() => {
    latest.current = deck;
  });
  const slideComments = useSlideComments();
  const reportSlides = slideComments?.onSlides;
  const reportedSlides = useRef("");
  useEffect(() => {
    if (!reportSlides) return;
    const live = liveSlidesOf(deck);
    const signature = liveSlidesSignature(live);
    if (signature === reportedSlides.current) return;
    reportedSlides.current = signature;
    reportSlides(live);
  }, [deck, reportSlides]);
  const comments = useMemo<DeckComments | null>(() => {
    if (!slideComments) return null;
    const mark = slideComments.marks.find((candidate) => candidate.commentId === slideComments.focused);
    const anchor = mark?.anchor ?? slideComments.pending;
    return {
      counts: slideComments.counts,
      focus: anchor
        ? {
            slideId: anchor.slide,
            piece: anchor.piece?.id ?? null,
            request: slideComments.focusRequest,
            initials: mark?.initials ?? null,
          }
        : null,
      canComment: slideComments.canComment,
      onTarget: (target) => slideComments.onTarget(slideAnchorOf(latest.current, target.slideId, target.piece)),
    };
  }, [slideComments]);
  const [imageProblem, setImageProblem] = useState<MessageKey | null>(null);
  const focusSlide = useCallback(
    (slide: { id: string }) => {
      selected.current = slide.id;
      setImageProblem(null);
      onFocusTarget?.(slide.id);
    },
    [onFocusTarget],
  );
  const acceptsImage = () => {
    const slide =
      latest.current.slides.find((candidate) => candidate.id === selected.current) ?? latest.current.slides[0];
    return !locked && slide !== undefined && deckLayoutShows(slide.layout, "image");
  };
  const placeFile = async (file: File) => {
    const slideId = selected.current;
    setImageProblem(null);
    try {
      const image = deckImageFrom(await uploadEditableImage(file));
      const next = placeDeckImage(latest.current, slideId, image);
      if (next) change(next);
    } catch (error) {
      setImageProblem(uploadProblemKey(error));
    }
  };
  const ask = (request: DeckAskRequest) => {
    const slideNumber = request.index + 1;
    const targets = request.targets ?? [];
    const label =
      request.intent === "split"
        ? t("slides.ask.splitLabel", { index: slideNumber })
        : targets.length === 1
          ? t("slides.ask.elementLabel", { index: slideNumber })
          : targets.length > 1
            ? t("slides.ask.elementsLabel", { index: slideNumber, count: targets.length })
            : t("slides.ask.label", { index: slideNumber });
    onAskPolen?.({ artifactId, version, targets: [request.slideId, ...targets], label });
  };
  return (
    <div
      ref={ref}
      className="deck-editor-host"
      onPaste={(event) => {
        const file = droppedImage(event.clipboardData.files);
        if (!file || !acceptsImage()) return;
        event.preventDefault();
        void placeFile(file);
      }}
      onDragOver={(event) => {
        if (acceptsImage() && event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        const file = droppedImage(event.dataTransfer.files);
        if (!file || !acceptsImage()) return;
        event.preventDefault();
        void placeFile(file);
      }}
    >
      <DeckEditor
        deck={deck}
        title={title}
        onChange={change}
        readOnly={locked}
        history={live.deck ? live.history : undefined}
        people={live.people}
        onPresence={room ? live.publish : undefined}
        mode={mode}
        onAsk={onAskPolen ? ask : undefined}
        onSelectedSlideChange={focusSlide}
        showPresent={false}
        onPickImage={locked ? undefined : pickImage}
        comments={comments}
      />
      {imageProblem ? (
        <div className="notice error deck-image-problem" role="alert">
          <WarningCircleIcon size={16} />
          <span>{t(imageProblem)}</span>
        </div>
      ) : null}
      {picking ? <DeckImagePicker onDone={finishPick} /> : null}
    </div>
  );
}
