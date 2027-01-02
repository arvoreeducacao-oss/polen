import { CircleNotchIcon } from "@phosphor-icons/react";
import { UploadSimpleIcon, WarningCircleIcon } from "../../../../components/icons.tsx";
import { deckLayoutShows, type Deck, type DeckImage } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../../../lib/i18n.tsx";
import { EditableImageError, ImageFromFiles, uploadEditableImage, type EditableImage } from "../images.tsx";

export function deckImageFrom(image: EditableImage): DeckImage {
  return { fileId: image.fileId, alt: "", fit: "cover" };
}

export function placeDeckImage(deck: Deck, slideId: string | null, image: DeckImage): Deck | null {
  const slide = deck.slides.find((candidate) => candidate.id === slideId) ?? deck.slides[0];
  if (!slide || !deckLayoutShows(slide.layout, "image")) return null;
  return {
    ...deck,
    slides: deck.slides.map((candidate) => (candidate.id === slide.id ? { ...candidate, image } : candidate)),
  };
}

export function droppedImage(files: FileList | null | undefined): File | null {
  return [...(files ?? [])].find((file) => file.type.startsWith("image/")) ?? null;
}

export function uploadProblemKey(error: unknown): MessageKey {
  if (error instanceof EditableImageError) {
    return error.problem === "type" ? "work.editable.images.wrongType" : "work.editable.images.tooLarge";
  }
  return "work.editable.images.failed";
}

export function DeckImagePicker({ onDone }: { onDone: (image: DeckImage | null) => void }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onDone(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onDone]);

  const upload = async (file: File) => {
    setUploading(true);
    setProblem(null);
    try {
      onDone(deckImageFrom(await uploadEditableImage(file)));
    } catch (error) {
      setProblem(uploadProblemKey(error));
    } finally {
      setUploading(false);
    }
  };

  return createPortal(
    <div className="dialog-scrim" onMouseDown={(event) => event.target === event.currentTarget && onDone(null)}>
      <div className="dialog deck-image-picker" role="dialog" aria-modal="true" aria-labelledby="deck-image-title">
        <h2 className="h2" id="deck-image-title">
          {t("slides.editor.chooseImage")}
        </h2>
        <div className="deck-image-picker-list">
          <ImageFromFiles onPick={(image) => onDone(deckImageFrom(image))} />
        </div>
        {problem ? (
          <div className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {t(problem)}
          </div>
        ) : null}
        <div className="dialog-actions">
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void upload(file);
            }}
          />
          <button type="button" className="btn" disabled={uploading} onClick={() => input.current?.click()}>
            {uploading ? <CircleNotchIcon size={14} className="spin" /> : <UploadSimpleIcon size={14} />}
            {t("slides.editor.uploadImage")}
          </button>
          <span className="sp" />
          <button type="button" className="btn" onClick={() => onDone(null)}>
            {t("common.cancel")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
