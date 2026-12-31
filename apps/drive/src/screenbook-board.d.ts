declare module "@arvoreeducacao/screenbook/viewer-beta/board-model.js" {
  export type BoardType =
    | "sticky"
    | "shape"
    | "text"
    | "connector"
    | "path"
    | "section"
    | "stamp"
    | "screen"
    | "table"
    | "image"
    | "link"
    | "code";

  export type BoardEnd = { id: string; side?: "n" | "s" | "e" | "w" } | { x: number; y: number };

  export type BoardItem = {
    id: string;
    type: BoardType;
    x?: number;
    y?: number;
    w?: number;
    h?: number;
    z?: number;
    text?: string;
    color?: string;
    src?: string;
    screen?: string;
    from?: BoardEnd;
    to?: BoardEnd;
    [field: string]: unknown;
  };

  export type BoardItems = Record<string, BoardItem>;

  export type Board = { rev: number; items: BoardItems };

  export type BoardChange =
    | { op: "add"; item: BoardItem }
    | { op: "update"; id: string; set: Record<string, unknown> }
    | { op: "delete"; id: string };

  export type BoardWhere = { type?: string; color?: string; shape?: string; text?: string; in?: string };

  export type BoardSummary = {
    rev: number;
    count: number;
    bounds: [number, number, number, number] | null;
    items: Record<string, unknown>[];
    truncated?: string;
  };

  export const BOARD_TYPES: readonly [BoardType, ...BoardType[]];
  export const IMAGE_FILE: RegExp;
  export const MAX_ITEMS: number;
  export const MAX_OPS: number;

  export function emptyBoard(): Board;

  export function cleanItem(raw: Record<string, unknown>, id: string): BoardItem;

  export function expandOps(
    board: Board,
    ops: unknown,
    options?: { by?: string; makeId?: () => string },
  ): { items: BoardItems; ops: BoardChange[]; refs: Record<string, string>; copies: Record<string, string> };

  export function summarize(board: Board, options?: { limit?: number; all?: BoardItems | null }): BoardSummary;

  export function nearFilter(
    board: Board,
    filter?: { section?: string; near?: readonly number[]; where?: BoardWhere; ids?: readonly string[] },
  ): Board;
}
