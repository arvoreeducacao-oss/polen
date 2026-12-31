import type * as Y from "yjs";
import { liveRoomSnapshot, writeLiveRoomChange, type LiveRoomSnapshot } from "@polen/shared/live-room";

export const settingsPieceId = "settings";

export type PieceSpec<Content, Piece extends { id: string }> = {
  pieces: (content: Content) => readonly Piece[];
  title: (piece: Piece) => string;
  settings: (content: Content) => Record<string, unknown>;
  settingsTitle?: (content: Content) => string;
  rebuild: (now: Content, pieces: Piece[], settings: Record<string, unknown> | null) => Content | null;
};

export type PieceView = { number: number; title: string; settings?: Record<string, unknown> };

export type PieceChange = { id: string; inBase: boolean; copy: PieceView | null; now: PieceView | null };

export type PieceCopyComparison = { mine: PieceChange[]; later: PieceChange[] };

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, entry]) => [key, sorted(entry)]),
  );
}

function signature(value: unknown): string {
  return JSON.stringify(sorted(value));
}

function signatures<Content, Piece extends { id: string }>(
  spec: PieceSpec<Content, Piece>,
  content: Content,
): Map<string, string> {
  const entries = new Map(spec.pieces(content).map((piece) => [piece.id, signature(piece)]));
  entries.set(settingsPieceId, signature(spec.settings(content)));
  return entries;
}

function pieceView<Content, Piece extends { id: string }>(
  spec: PieceSpec<Content, Piece>,
  content: Content,
  id: string,
): PieceView | null {
  if (id === settingsPieceId) {
    return { number: 0, title: spec.settingsTitle?.(content) ?? "", settings: spec.settings(content) };
  }
  const pieces = spec.pieces(content);
  const at = pieces.findIndex((piece) => piece.id === id);
  const piece = pieces[at];
  return piece ? { number: at + 1, title: spec.title(piece) } : null;
}

export function comparePieceCopy<Content, Piece extends { id: string }>(
  spec: PieceSpec<Content, Piece>,
  base: Content,
  copy: Content,
  now: Content,
): PieceCopyComparison {
  const baseEntries = signatures(spec, base);
  const copyEntries = signatures(spec, copy);
  const nowEntries = signatures(spec, now);
  const ids = [...new Set([...copyEntries.keys(), ...nowEntries.keys(), ...baseEntries.keys()])];
  const mine: PieceChange[] = [];
  const later: PieceChange[] = [];
  for (const id of ids) {
    const inBase = baseEntries.get(id);
    const inCopy = copyEntries.get(id);
    const inNow = nowEntries.get(id);
    const change = {
      id,
      inBase: inBase !== undefined,
      copy: pieceView(spec, copy, id),
      now: pieceView(spec, now, id),
    };
    if (inCopy !== inBase && inCopy !== inNow) mine.push(change);
    else if (inNow !== inBase && inCopy === inBase) later.push(change);
  }
  return { mine, later };
}

function placeNewPieces<Piece extends { id: string }>(
  pieces: Piece[],
  copy: readonly Piece[],
  added: ReadonlySet<string>,
): Piece[] {
  const next = [...pieces];
  for (const [at, piece] of copy.entries()) {
    if (!added.has(piece.id)) continue;
    const before = copy
      .slice(0, at)
      .reverse()
      .find((candidate) => next.some((kept) => kept.id === candidate.id));
    const position = before ? next.findIndex((kept) => kept.id === before.id) + 1 : 0;
    next.splice(position, 0, piece);
  }
  return next;
}

function changedSettings(base: Record<string, unknown>, copy: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(copy).filter(([key, value]) => signature(value) !== signature(base[key])));
}

function copyOverBase<Content, Piece extends { id: string }>(
  spec: PieceSpec<Content, Piece>,
  base: Content,
  copy: Content,
  now: Content,
): Content | null {
  const { mine } = comparePieceCopy(spec, base, copy, now);
  const brought = mine.filter((change) => !(change.copy !== null && change.now === null && change.inBase));
  if (brought.length === 0) return base;
  const copyPieces = spec.pieces(copy);
  const basePieces = spec.pieces(base);
  const fromCopy = new Map(copyPieces.map((piece) => [piece.id, piece]));
  const replaced = new Set(brought.filter((change) => change.copy !== null).map((change) => change.id));
  const removed = new Set(brought.filter((change) => change.copy === null).map((change) => change.id));
  const kept = basePieces
    .filter((piece) => !removed.has(piece.id))
    .map((piece) => (replaced.has(piece.id) ? (fromCopy.get(piece.id) ?? piece) : piece));
  const added = new Set([...replaced].filter((id) => !basePieces.some((piece) => piece.id === id)));
  const pieces = placeNewPieces(kept, copyPieces, added);
  if (pieces.length === 0) return null;
  const settings = replaced.has(settingsPieceId) ? changedSettings(spec.settings(base), spec.settings(copy)) : null;
  return spec.rebuild(base, pieces, settings);
}

export function bringPieceCopy<Content extends object, Piece extends { id: string }>(
  doc: Y.Doc,
  spec: PieceSpec<Content, Piece>,
  readNow: (room: LiveRoomSnapshot) => Content | null,
  base: Content,
  copy: Content,
  origin: unknown = null,
): boolean {
  const room = liveRoomSnapshot(doc);
  const now = room ? readNow(room) : null;
  if (!room || !now) return false;
  const next = copyOverBase(spec, base, copy, now);
  if (!next) return false;
  if (next === base) return true;
  const stored = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
  return writeLiveRoomChange(doc, { kind: room.kind, stored, content: stored }, next, origin) !== null;
}
