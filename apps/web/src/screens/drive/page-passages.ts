import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import {
  PagePassageFromFrame,
  pagePassageFocusType,
  pagePassageMarksType,
  pagePieceCommentType,
  type DrivePagePassage,
  type DrivePagePiece,
  type DrivePageTab,
  type PagePassageMarks,
} from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";

export type PagePassageMark = { commentId: string; pin: number; page: DrivePagePassage };

export type PagePieceMark = { commentId: string; pin: number; piece: DrivePagePiece };

export type PagePassages = {
  marks: readonly PagePassageMark[];
  pieces: readonly PagePieceMark[];
  draft: DrivePagePiece | null;
  pointing: boolean;
  focused: string | null;
  onFocus: (commentId: string) => void;
  onComment: ((passage: DrivePagePassage) => void) | null;
  onPoint: ((piece: DrivePagePiece) => void) | null;
};

function pieceSpot({ point, element }: DrivePagePiece): NonNullable<PagePassageMarks["draft"]> {
  return { point, element: { path: element.path, selector: element.selector, label: element.label } };
}

export function marksMessage(
  {
    marks,
    pieces,
    draft,
    pointing,
    focused,
  }: Pick<PagePassages, "marks" | "pieces" | "draft" | "pointing" | "focused">,
  tab: DrivePageTab,
  labels: { pin: (number: number) => string; comment: string | null },
): PagePassageMarks {
  return {
    type: pagePassageMarksType,
    marks: marks
      .filter((mark) => mark.page.tab === tab)
      .map(({ commentId, pin, page }) => ({
        commentId,
        pin,
        label: labels.pin(pin),
        quote: page.quote,
        ...(page.prefix ? { prefix: page.prefix } : {}),
        ...(page.suffix ? { suffix: page.suffix } : {}),
      })),
    pieces: pieces
      .filter((mark) => mark.piece.tab === tab)
      .map(({ commentId, pin, piece }) => ({ commentId, pin, label: labels.pin(pin), ...pieceSpot(piece) })),
    draft: draft?.tab === tab ? pieceSpot(draft) : null,
    pointing: pointing && labels.comment !== null,
    focused,
    comment: labels.comment,
  };
}

export function usePagePassages(
  frame: RefObject<HTMLIFrameElement | null>,
  tab: DrivePageTab,
  passages: PagePassages,
): () => void {
  const { t } = useI18n();
  const latest = useRef(passages);
  useEffect(() => {
    latest.current = passages;
  });
  const { marks, pieces, draft, pointing, focused } = passages;
  const canComment = passages.onComment !== null;
  const message = useMemo(
    () =>
      marksMessage({ marks, pieces, draft, pointing, focused }, tab, {
        pin: (number) => t("drive.comments.pin", { number }),
        comment: canComment ? t("drive.comments.onSelection") : null,
      }),
    [marks, pieces, draft, pointing, tab, focused, canComment, t],
  );
  const send = useCallback(() => {
    frame.current?.contentWindow?.postMessage(message, "*");
  }, [frame, message]);
  useEffect(send, [send]);
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      const source = frame.current?.contentWindow;
      if (!source || event.source !== source) return;
      const parsed = PagePassageFromFrame.safeParse(event.data);
      if (!parsed.success) return;
      if (parsed.data.type === pagePassageFocusType) latest.current.onFocus(parsed.data.commentId);
      else if (parsed.data.type === pagePieceCommentType) latest.current.onPoint?.({ tab, ...parsed.data.piece });
      else latest.current.onComment?.({ tab, ...parsed.data.passage });
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [frame, tab]);
  return send;
}
