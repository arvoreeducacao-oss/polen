import { SparkleIcon, WarningCircleIcon } from "../../../../components/icons.tsx";
import { boardKindSpec, type BoardScene } from "@polen/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { boardPieceAnchor, boardPieces, type BoardElement } from "@polen/shared/board";
import { useI18n } from "../../../../lib/i18n.tsx";
import type { EditableEditorProps } from "../kind-view.tsx";
import { LazyBoardEditor } from "../../board/lazy-board-editor.tsx";
import type { BoardCommentPin } from "../../board/board-editor.tsx";
import { useBoardComments } from "./board-comments.ts";
import { selectionText, type BoardSceneData } from "../../board/scene-data.ts";
import "./board-kind.css";

const maxSelectionTargets = 200;

export default function BoardKindEditor({
  artifactId,
  version,
  content,
  readOnly,
  theme,
  onChange,
  onAskPolen,
  madeByPolen = false,
  room = null,
}: EditableEditorProps<BoardScene>) {
  const { t, plural } = useI18n();
  const [selection, setSelection] = useState<string[]>([]);
  const [saveFailed, setSaveFailed] = useState(false);
  const scene = content as unknown as BoardSceneData;
  const comments = useBoardComments();
  const [picked, setPicked] = useState<string | null>(null);
  const onPieces = comments?.onPieces;
  const onTarget = comments?.onTarget;
  const canComment = comments?.canComment ?? false;
  const reportedPieces = useRef<string | null>(null);
  const [shownElements, setShownElements] = useState<readonly BoardElement[]>(content.elements);

  useEffect(() => {
    if (!onPieces) return;
    const pieces = boardPieces(shownElements);
    const signature = [...pieces].map(([id, kind]) => `${id}:${kind}`).join(",");
    if (signature === reportedPieces.current) return;
    reportedPieces.current = signature;
    onPieces(pieces);
  }, [onPieces, shownElements]);

  const target = useMemo(
    () => (canComment ? boardPieceAnchor(shownElements, picked !== null ? [picked] : selection) : null),
    [canComment, shownElements, picked, selection],
  );

  useEffect(() => {
    onTarget?.(target);
  }, [onTarget, target]);

  useEffect(() => () => onTarget?.(null), [onTarget]);

  const focusedPiece = comments?.marks.find((mark) => mark.commentId === comments.focused)?.piece ?? null;
  const pins = useMemo<BoardCommentPin[]>(
    () =>
      (comments?.marks ?? []).map((mark) => ({
        key: mark.commentId,
        piece: mark.piece,
        initials: mark.initials,
        label: mark.initials ? t("board.commentBy", { initials: mark.initials }) : t("board.comment"),
        focused: mark.commentId === comments?.focused,
      })),
    [comments?.marks, comments?.focused, t],
  );

  const change = (next: BoardSceneData) => {
    const checked = boardKindSpec.content.safeParse(next);
    setSaveFailed(!checked.success);
    if (checked.success) onChange(checked.data);
  };

  const ask = () => {
    const targets = selection.slice(0, maxSelectionTargets);
    const label = selectionText(scene.elements, targets) ?? plural("board.selection", targets.length);
    onAskPolen?.({ artifactId, version, targets, label });
  };

  return (
    <div className="board-kind">
      <LazyBoardEditor
        scene={scene}
        theme={theme}
        readOnly={readOnly}
        drawIn={madeByPolen}
        onChange={change}
        onSelectionChange={setSelection}
        room={room}
        commentPins={pins}
        outlinedPiece={focusedPiece ?? picked}
        focusPiece={focusedPiece ? { piece: focusedPiece, request: comments?.focusRequest ?? 0 } : null}
        onPinOpen={comments?.onOpen}
        onPick={canComment ? setPicked : undefined}
        onElements={comments ? setShownElements : undefined}
      />
      {saveFailed ? (
        <div className="notice error board-save-failed" role="alert">
          <WarningCircleIcon size={16} />
          <span>{t("board.saveFailed")}</span>
        </div>
      ) : null}
      {selection.length > 0 && !readOnly && onAskPolen ? (
        <div className="board-ask">
          <button className="btn sm" onClick={ask}>
            <SparkleIcon size={15} className="accent" />
            {t("board.askAboutSelection")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
