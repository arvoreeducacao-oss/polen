import { createContext, useContext } from "react";
import type { DriveBoardAnchor, DriveBoardPieceKind } from "@polen/shared";

export type BoardMark = { commentId: string; piece: string; initials: string | null };

export type BoardComments = {
  marks: readonly BoardMark[];
  focused: string | null;
  focusRequest: number;
  canComment: boolean;
  onTarget: (anchor: DriveBoardAnchor | null) => void;
  onPieces: (pieces: ReadonlyMap<string, DriveBoardPieceKind>) => void;
  onOpen: (commentId: string) => void;
};

export const BoardCommentsContext = createContext<BoardComments | null>(null);

export function useBoardComments(): BoardComments | null {
  return useContext(BoardCommentsContext);
}
