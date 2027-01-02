import { ArrowLineDownIcon, ArrowsMergeIcon, XIcon } from "@phosphor-icons/react";
import { ColumnsIcon } from "../../components/icons.tsx";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Deck,
  DeckThemeName,
  Design,
  DocumentContent,
  HtmlDeck,
  boardKindSpec,
  documentBlockText,
  documentCellContent,
  documentInlineText,
  type BoardScene,
  type DocumentBlock,
  type DriveBlobRef,
  type DriveItem,
  Video,
} from "@polen/shared";
import { liveRoomSnapshot, type LiveRoomSnapshot } from "@polen/shared/live-room";
import { Workbook } from "@polen/shared/spreadsheet";
import { useI18n } from "../../lib/i18n.tsx";
import { useArtifact, useArtifactVersion } from "../work/artifacts/api.ts";
import { bringBoardCopy, compareBoardCopy, type BoardChange } from "../work/board/copy-changes.ts";
import { compareCopy, copyOperations, type CopyChange } from "../work/editable/document/copy-changes.ts";
import type { DocumentRoomBinding } from "../work/editable/document/document-room.ts";
import { bringHtmlDeckCopy, compareHtmlDeckCopy } from "../work/editable/deck/copy-changes.ts";
import { bringDesignCopy, compareDesignCopy } from "../work/editable/design/copy-changes.ts";
import {
  settingsPieceId,
  type PieceChange,
  type PieceCopyComparison,
  type PieceView,
} from "../work/editable/piece-copy-changes.ts";
import { bringDeckCopy, compareDeckCopy } from "../work/editable/presentation/copy-changes.ts";
import {
  bringSheetCopy,
  compareSheetCopy,
  type LineName,
  type SheetChange,
  type SheetField,
} from "../work/editable/spreadsheet/copy-changes.ts";
import { bringVideoCopy, compareVideoCopy } from "../work/editable/video/copy-changes.ts";
import { useDriveFileText, useDriveLinks, useDriveVersion } from "./api.ts";

const dismissedPrefix = "polen.copy.dismissed.";
const settleMs = 400;
const noContent: DriveBlobRef = { sha256: "0".repeat(64), size: 0, mediaType: "application/json", name: "none" };

type Translate = ReturnType<typeof useI18n>["t"];
type Plural = ReturnType<typeof useI18n>["plural"];

export type CopyKind = "document" | "spreadsheet" | "board" | "presentation" | "deck" | "design" | "video";

export type CopyValueView = { text: string } | { fields: SheetField[] } | null;

export type CopyChangeView = { title: string; detail: string | null; copy: CopyValueView; now: CopyValueView };

export type PendingCopy = {
  kind: CopyKind;
  date: string;
  summary: string;
  mine: CopyChangeView[];
  later: CopyChangeView[];
  bring: () => void;
  notNow: () => void;
};

export const copyText = {
  document: {
    pending: "drive.copy.pending",
    bring: "drive.copy.bring",
    lead: "drive.copy.compareLead",
    later: "drive.copy.later",
    now: "drive.copy.documentNow",
    missing: "drive.copy.missing",
  },
  spreadsheet: {
    pending: "drive.copy.sheetPending",
    bring: "drive.copy.bringSheet",
    lead: "drive.copy.sheetCompareLead",
    later: "drive.copy.sheetLater",
    now: "drive.copy.sheetNow",
    missing: "drive.copy.sheetMissing",
  },
  board: {
    pending: "drive.copy.boardPending",
    bring: "drive.copy.bringBoard",
    lead: "drive.copy.boardCompareLead",
    later: "drive.copy.boardLater",
    now: "drive.copy.boardNow",
    missing: "drive.copy.boardMissing",
  },
  presentation: {
    pending: "drive.copy.presentationPending",
    bring: "drive.copy.bringPresentation",
    lead: "drive.copy.presentationCompareLead",
    later: "drive.copy.presentationLater",
    now: "drive.copy.presentationNow",
    missing: "drive.copy.presentationMissing",
  },
  deck: {
    pending: "drive.copy.presentationPending",
    bring: "drive.copy.bringPresentation",
    lead: "drive.copy.presentationCompareLead",
    later: "drive.copy.presentationLater",
    now: "drive.copy.presentationNow",
    missing: "drive.copy.presentationMissing",
  },
  design: {
    pending: "drive.copy.designPending",
    bring: "drive.copy.bringDesign",
    lead: "drive.copy.designCompareLead",
    later: "drive.copy.designLater",
    now: "drive.copy.designNow",
    missing: "drive.copy.designMissing",
  },
  video: {
    pending: "drive.copy.videoPending",
    bring: "drive.copy.bringVideo",
    lead: "drive.copy.videoCompareLead",
    later: "drive.copy.videoLater",
    now: "drive.copy.videoNow",
    missing: "drive.copy.videoMissing",
  },
} as const;

type CopyContent =
  | { kind: "document"; blocks: DocumentBlock[] }
  | { kind: "spreadsheet"; workbook: Workbook }
  | { kind: "board"; scene: BoardScene }
  | { kind: "presentation"; deck: Deck }
  | { kind: "deck"; htmlDeck: HtmlDeck }
  | { kind: "design"; design: Design }
  | { kind: "video"; video: Video };

function contentOf(kind: CopyKind, raw: string | undefined): CopyContent | null {
  if (raw === undefined) return null;
  try {
    const json: unknown = JSON.parse(raw);
    if (kind === "document") {
      const parsed = DocumentContent.safeParse(json);
      return parsed.success ? { kind, blocks: parsed.data.blocks } : null;
    }
    if (kind === "board") {
      const parsed = boardKindSpec.content.safeParse(json);
      return parsed.success ? { kind, scene: parsed.data } : null;
    }
    if (kind === "presentation") {
      const parsed = Deck.safeParse(json);
      return parsed.success ? { kind, deck: parsed.data } : null;
    }
    if (kind === "deck") {
      const parsed = HtmlDeck.safeParse(json);
      return parsed.success ? { kind, htmlDeck: parsed.data } : null;
    }
    if (kind === "design") {
      const parsed = Design.safeParse(json);
      return parsed.success ? { kind, design: parsed.data } : null;
    }
    if (kind === "video") {
      const parsed = Video.safeParse(json);
      return parsed.success ? { kind, video: parsed.data } : null;
    }
    const parsed = Workbook.safeParse(json);
    return parsed.success ? { kind, workbook: parsed.data } : null;
  } catch {
    return null;
  }
}

function dismissedVersion(artifactId: string): number {
  try {
    return Number(window.localStorage.getItem(`${dismissedPrefix}${artifactId}`) ?? "0");
  } catch {
    return 0;
  }
}

function dismiss(artifactId: string, version: number): void {
  try {
    window.localStorage.setItem(`${dismissedPrefix}${artifactId}`, String(version));
  } catch {
    return;
  }
}

function useRoomRevision(binding: DocumentRoomBinding | null): number {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const doc = binding?.doc;
    if (!doc) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const bump = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setRevision((value) => value + 1), settleMs);
    };
    doc.on("update", bump);
    bump();
    return () => {
      if (timer) clearTimeout(timer);
      doc.off("update", bump);
    };
  }, [binding]);
  return revision;
}

function documentValue(change: CopyChange, value: CopyChange["copy"]): CopyValueView {
  if (value === null) return null;
  if (change.kind === "row" && !Array.isArray(value) && "cells" in value) {
    return {
      fields: value.cells.flatMap((cell, column) => {
        const text = documentInlineText(documentCellContent(cell)).trim();
        return text ? [{ key: change.columnLabels[column] ?? "", text }] : [];
      }),
    };
  }
  if (Array.isArray(value)) return { text: documentInlineText(value).trim() };
  return { text: "cells" in value ? "" : documentBlockText(value).trim() };
}

function documentSummary(change: CopyChange, t: Translate): string {
  if (change.kind === "cell") return t("drive.copy.cell", { column: change.columnLabel, row: change.rowLabel });
  if (change.kind === "row") {
    return t(change.copy ? "drive.copy.row" : "drive.copy.rowRemoved", { row: change.rowLabel });
  }
  const block = change.copy ?? change.now;
  return t("drive.copy.block", { text: block ? documentBlockText(block).slice(0, 80) : "" });
}

function documentView(change: CopyChange, mine: boolean, t: Translate): CopyChangeView {
  const added = mine ? change.copy !== null : change.now !== null;
  return {
    title: change.kind === "block" ? t("drive.copy.paragraph") : change.rowLabel,
    detail:
      change.kind === "cell"
        ? change.columnLabel
        : change.kind === "row"
          ? t(added ? "drive.copy.newRow" : "drive.copy.removedRow")
          : null,
    copy: documentValue(change, change.copy),
    now: documentValue(change, change.now),
  };
}

function lineLabel(name: LineName, t: Translate): string {
  return name.label || t("drive.copy.rowAt", { number: name.number });
}

function sheetSummary(change: SheetChange, t: Translate): string {
  if (change.kind === "cell") {
    return t("drive.copy.cell", { column: change.column.label, row: lineLabel(change.row, t) });
  }
  if (change.kind === "sheet") return t("drive.copy.sheet", { name: change.name });
  if (change.kind === "row") {
    return t(change.copy ? "drive.copy.row" : "drive.copy.rowRemoved", { row: lineLabel(change.name, t) });
  }
  return t(change.copy ? "drive.copy.column" : "drive.copy.columnRemoved", { column: change.name.label });
}

function sheetView(change: SheetChange, mine: boolean, t: Translate): CopyChangeView {
  if (change.kind === "cell") {
    return {
      title: lineLabel(change.row, t),
      detail: change.column.label,
      copy: change.copy === null ? null : { text: change.copy },
      now: change.now === null ? null : { text: change.now },
    };
  }
  const value = (fields: SheetField[] | null): CopyValueView => (fields === null ? null : { fields });
  const added = mine ? change.copy !== null : change.now !== null;
  const title =
    change.kind === "sheet" ? change.name : change.kind === "row" ? lineLabel(change.name, t) : change.name.label;
  const detail =
    change.kind === "sheet"
      ? t("drive.copy.newSheet")
      : change.kind === "row"
        ? t(added ? "drive.copy.newRow" : "drive.copy.removedRow")
        : t(added ? "drive.copy.newColumn" : "drive.copy.removedColumn");
  return { title, detail, copy: value(change.copy), now: value(change.now) };
}

const boardShapeKinds = [
  "rectangle",
  "ellipse",
  "diamond",
  "arrow",
  "line",
  "freedraw",
  "text",
  "image",
  "frame",
] as const;

function shapeName(type: string | undefined, t: Translate): string {
  const kind = boardShapeKinds.find((candidate) => candidate === type);
  return kind ? t(`drive.copy.shapeKind.${kind}`) : t("drive.copy.shape");
}

function boardView(change: BoardChange, mine: boolean, t: Translate): CopyChangeView {
  const shape = shapeName(change.copy?.type ?? change.now?.type, t);
  const text = change.copy?.text || change.now?.text || "";
  const added = mine ? change.now === null && !change.inBase : change.copy === null;
  const removed = mine ? change.copy === null : change.now === null;
  return {
    title: text || shape,
    detail: t(added ? "drive.copy.newShape" : removed ? "drive.copy.removedShape" : "drive.copy.changedShape"),
    copy: change.copy ? { text: change.copy.text || shape } : null,
    now: change.now ? { text: change.now.text || shape } : null,
  };
}

type PieceKind = "presentation" | "deck" | "design" | "video";

function themeName(value: unknown, t: Translate): string {
  const theme = DeckThemeName.safeParse(value);
  return theme.success ? t(`slides.theme.${theme.data}`) : "";
}

function piecesSummary(mine: readonly PieceChange[], t: Translate): string {
  const first = mine.find((change) => change.id !== settingsPieceId);
  const title = first?.copy?.title || first?.now?.title;
  return title ? t("drive.copy.block", { text: title.slice(0, 80) }) : "";
}

function settingsText(kind: PieceKind, view: PieceView | null, t: Translate, plural: Plural): CopyValueView {
  const settings = view?.settings;
  if (!settings) return null;
  const parts =
    kind === "presentation"
      ? [themeName(settings.theme, t), view.title]
      : [
          kind === "design" && view.title ? t("drive.copy.startScreen", { name: view.title }) : "",
          plural("drive.copy.cssSize", typeof settings.css === "string" ? settings.css.length : 0),
        ];
  return { text: parts.filter(Boolean).join(" · ") };
}

function pieceView(kind: PieceKind, change: PieceChange, mine: boolean, t: Translate, plural: Plural): CopyChangeView {
  if (change.id === settingsPieceId) {
    return {
      title: t(
        kind === "presentation"
          ? "drive.copy.deckSettings"
          : kind === "deck" || kind === "video"
            ? "drive.copy.deckStyles"
            : "drive.copy.designSettings",
      ),
      detail: null,
      copy: settingsText(kind, change.copy, t, plural),
      now: settingsText(kind, change.now, t, plural),
    };
  }
  const shown = change.copy ?? change.now;
  const name = (view: PieceView | null) =>
    !view
      ? ""
      : kind === "design"
        ? view.title || t("drive.copy.untitledScreen")
        : kind === "video"
          ? t("drive.copy.sceneNamed", { number: view.number, title: view.title || t("drive.copy.untitledScene") })
          : t("drive.copy.slideNamed", { number: view.number, title: view.title || t("drive.copy.untitledSlide") });
  const added = mine ? change.now === null && !change.inBase : change.copy === null;
  const removed = mine ? change.copy === null : change.now === null;
  const details =
    kind === "design"
      ? (["drive.copy.newScreen", "drive.copy.removedScreen", "drive.copy.changedScreen"] as const)
      : kind === "video"
        ? (["drive.copy.newScene", "drive.copy.removedScene", "drive.copy.changedScene"] as const)
        : (["drive.copy.newSlide", "drive.copy.removedSlide", "drive.copy.changedSlide"] as const);
  return {
    title: name(shown),
    detail: t(added ? details[0] : removed ? details[1] : details[2]),
    copy: change.copy ? { text: name(change.copy) } : null,
    now: change.now ? { text: name(change.now) } : null,
  };
}

type RoomComparison = { summary: string; mine: CopyChangeView[]; later: CopyChangeView[] };

function piecesInRoom(
  base: CopyContent,
  copy: CopyContent,
  room: LiveRoomSnapshot,
): (PieceCopyComparison & { kind: PieceKind }) | null {
  if (room.kind !== base.kind) return null;
  if (base.kind === "presentation" && copy.kind === "presentation") {
    return { kind: base.kind, ...compareDeckCopy(base.deck, copy.deck, room) };
  }
  if (base.kind === "deck" && copy.kind === "deck") {
    return { kind: base.kind, ...compareHtmlDeckCopy(base.htmlDeck, copy.htmlDeck, room) };
  }
  if (base.kind === "design" && copy.kind === "design") {
    return { kind: base.kind, ...compareDesignCopy(base.design, copy.design, room) };
  }
  if (base.kind === "video" && copy.kind === "video") {
    return { kind: base.kind, ...compareVideoCopy(base.video, copy.video, room) };
  }
  return null;
}

function compareInRoom(
  base: CopyContent,
  copy: CopyContent,
  binding: DocumentRoomBinding,
  t: Translate,
  plural: Plural,
): RoomComparison | null {
  if (base.kind === "document" && copy.kind === "document") {
    const now = binding.bridge.read();
    if (!now) return null;
    const { mine, later } = compareCopy(base.blocks, copy.blocks, now);
    return {
      summary: mine[0] ? documentSummary(mine[0], t) : "",
      mine: mine.map((change) => documentView(change, true, t)),
      later: later.map((change) => documentView(change, false, t)),
    };
  }
  if (base.kind === "spreadsheet" && copy.kind === "spreadsheet") {
    const room = liveRoomSnapshot(binding.doc);
    if (room?.kind !== "spreadsheet") return null;
    const { mine, later } = compareSheetCopy(base.workbook, copy.workbook, room);
    return {
      summary: mine[0] ? sheetSummary(mine[0], t) : "",
      mine: mine.map((change) => sheetView(change, true, t)),
      later: later.map((change) => sheetView(change, false, t)),
    };
  }
  if (base.kind === "board" && copy.kind === "board") {
    const room = liveRoomSnapshot(binding.doc);
    if (room?.kind !== "board") return null;
    const { mine, later } = compareBoardCopy(base.scene, copy.scene, room);
    const first = mine[0]?.copy?.text || mine[0]?.now?.text;
    return {
      summary: first ? t("drive.copy.block", { text: first.slice(0, 80) }) : "",
      mine: mine.map((change) => boardView(change, true, t)),
      later: later.map((change) => boardView(change, false, t)),
    };
  }
  const room = liveRoomSnapshot(binding.doc);
  const compared = room ? piecesInRoom(base, copy, room) : null;
  if (!compared) return null;
  const { kind, mine, later } = compared;
  return {
    summary: piecesSummary(mine, t),
    mine: mine.map((change) => pieceView(kind, change, true, t, plural)),
    later: later.map((change) => pieceView(kind, change, false, t, plural)),
  };
}

function bringIntoRoom(base: CopyContent, copy: CopyContent, binding: DocumentRoomBinding): boolean {
  if (base.kind === "document" && copy.kind === "document") {
    const now = binding.bridge.read();
    if (!now) return false;
    return binding.bridge.apply(copyOperations(now, copy.blocks, compareCopy(base.blocks, copy.blocks, now).mine));
  }
  if (base.kind === "spreadsheet" && copy.kind === "spreadsheet") {
    return bringSheetCopy(binding.doc, base.workbook, copy.workbook);
  }
  if (base.kind === "board" && copy.kind === "board") return bringBoardCopy(binding.doc, base.scene, copy.scene);
  if (base.kind === "presentation" && copy.kind === "presentation") {
    return bringDeckCopy(binding.doc, base.deck, copy.deck);
  }
  if (base.kind === "deck" && copy.kind === "deck") return bringHtmlDeckCopy(binding.doc, base.htmlDeck, copy.htmlDeck);
  if (base.kind === "design" && copy.kind === "design") return bringDesignCopy(binding.doc, base.design, copy.design);
  if (base.kind === "video" && copy.kind === "video") return bringVideoCopy(binding.doc, base.video, copy.video);
  return false;
}

export function usePendingCopy(
  item: DriveItem,
  binding: DocumentRoomBinding | null,
  kind: CopyKind,
): PendingCopy | null {
  const { locale, t, plural } = useI18n();
  const live = binding !== null && binding.canWrite;
  const links = useDriveLinks(live);
  const link = links.data?.find((entry) => entry.kind === "artifact" && entry.itemId === item.id) ?? null;
  const artifactId = link?.localId ?? null;
  const synced = link?.syncedVersion ?? null;
  const artifact = useArtifact(live ? artifactId : null);
  const latest = artifact.data?.artifact.latestVersion ?? null;
  const ahead = live && latest !== null && (synced === null || synced < latest);
  const copyVersion = useArtifactVersion(ahead ? artifactId : null, latest);
  const syncedVersion = useArtifactVersion(ahead ? artifactId : null, synced);
  const baseVersion = useDriveVersion(item.id, ahead && link && synced === null ? link.version : 0);
  const baseManifest = baseVersion.data?.manifest;
  const baseRef = baseManifest?.kind === "artifact" ? baseManifest.content : null;
  const baseText = useDriveFileText(item.id, baseRef ?? noContent, baseRef !== null);
  const revision = useRoomRevision(ahead ? binding : null);
  const [dismissedHere, setDismissedHere] = useState<string | null>(null);
  const dismissKey = artifactId !== null && latest !== null ? `${artifactId}:${latest}` : null;

  const baseRaw = synced === null ? baseText.data : syncedVersion.data?.content;
  const base = useMemo(() => contentOf(kind, baseRaw), [kind, baseRaw]);
  const copy = useMemo(() => contentOf(kind, copyVersion.data?.content), [kind, copyVersion.data]);
  const comparison = useMemo(() => {
    if (!binding || !base || !copy || revision === 0) return null;
    return compareInRoom(base, copy, binding, t, plural);
  }, [binding, base, copy, revision, t, plural]);

  const notNow = useCallback(() => {
    if (!artifactId || latest === null) return;
    dismiss(artifactId, latest);
    setDismissedHere(`${artifactId}:${latest}`);
  }, [artifactId, latest]);

  const bring = useCallback(() => {
    if (!binding || !base || !copy || !artifactId || latest === null) return;
    if (bringIntoRoom(base, copy, binding)) {
      dismiss(artifactId, latest);
      setDismissedHere(`${artifactId}:${latest}`);
    }
  }, [artifactId, base, binding, copy, latest]);

  if (!ahead || !artifactId || latest === null || !comparison || comparison.mine.length === 0) return null;
  if (dismissedHere === dismissKey || dismissedVersion(artifactId) >= latest) return null;
  const updatedAt = artifact.data?.artifact.updatedAt;
  const date = updatedAt
    ? new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(updatedAt))
    : "";
  return { kind, date, ...comparison, bring, notNow };
}

export function CopyNotice({ pending, onCompare }: { pending: PendingCopy; onCompare: () => void }) {
  const { t, plural } = useI18n();
  const text = copyText[pending.kind];
  return (
    <div className="drive-item-alert">
      <div className="notice info copy-notice" role="status">
        <ArrowsMergeIcon size={18} weight="fill" aria-hidden="true" />
        <span className="nx">
          <span className="nt">{plural(text.pending, pending.mine.length, { date: pending.date })}</span>
          <span className="copy-notice-sub">
            {pending.summary ? `${pending.summary} ` : ""}
            {t("drive.copy.kept")}
          </span>
        </span>
        <button type="button" className="btn sm" onClick={onCompare}>
          <ColumnsIcon size={14} weight="bold" />
          {t("drive.copy.compare")}
        </button>
        <button type="button" className="btn sm p" onClick={pending.bring}>
          <ArrowLineDownIcon size={14} weight="bold" />
          {t(text.bring)}
        </button>
      </div>
    </div>
  );
}

function ChangeValueText({ value, absent }: { value: CopyValueView; absent: string }) {
  const { t } = useI18n();
  if (value === null) return <span className="faint">{absent}</span>;
  if ("fields" in value) {
    if (value.fields.length === 0) return <span className="faint">{t("drive.copy.empty")}</span>;
    return (
      <span className="copy-change-fields">
        {value.fields.map((field, index) => (
          <span key={index}>
            <span className="copy-change-key">{field.key}</span> {field.text}
          </span>
        ))}
      </span>
    );
  }
  return value.text ? <>{value.text}</> : <span className="faint">{t("drive.copy.empty")}</span>;
}

function ChangeCard({ change, mine, kind }: { change: CopyChangeView; mine: boolean; kind: CopyKind }) {
  const { t } = useI18n();
  const text = copyText[kind];
  return (
    <div className="copy-change">
      <div className="copy-change-row">{change.title}</div>
      {change.detail ? <div className="copy-change-column">{change.detail}</div> : null}
      <div className="copy-change-pair">
        <div className={`copy-change-cell${mine ? " mine" : ""}`}>
          <div className="copy-change-key">{t("drive.copy.yourCopy")}</div>
          <ChangeValueText value={change.copy} absent={t("drive.copy.notInCopy")} />
        </div>
        <div className="copy-change-cell">
          <div className="copy-change-key">{t(text.now)}</div>
          <ChangeValueText value={change.now} absent={t(text.missing)} />
        </div>
      </div>
    </div>
  );
}

export function CopyChanges({ pending }: { pending: PendingCopy }) {
  const { t } = useI18n();
  const text = copyText[pending.kind];
  return (
    <>
      <p className="copy-compare-lead">{t(text.lead, { date: pending.date })}</p>
      <h3 className="copy-compare-group">
        <span className="copy-dot mine" aria-hidden="true" />
        {t("drive.copy.mine")}
      </h3>
      {pending.mine.map((change, index) => (
        <ChangeCard key={`mine-${index}`} change={change} mine kind={pending.kind} />
      ))}
      {pending.later.length > 0 ? (
        <>
          <h3 className="copy-compare-group">
            <span className="copy-dot later" aria-hidden="true" />
            {t(text.later)}
          </h3>
          {pending.later.map((change, index) => (
            <ChangeCard key={`later-${index}`} change={change} mine={false} kind={pending.kind} />
          ))}
        </>
      ) : null}
    </>
  );
}

export function CopyComparePanel({ pending, onClose }: { pending: PendingCopy; onClose: () => void }) {
  const { t } = useI18n();
  const text = copyText[pending.kind];
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [onClose]);
  return (
    <aside className="drive-item-side copy-compare" aria-label={t("drive.copy.compareTitle")}>
      <div className="drive-side-head">
        <h2 className="drive-side-title">{t("drive.copy.compareTitle")}</h2>
        <button type="button" className="ib drive-side-close" aria-label={t("drive.comments.close")} onClick={onClose}>
          <XIcon size={18} weight="bold" />
        </button>
      </div>
      <div className="copy-compare-body">
        <CopyChanges pending={pending} />
      </div>
      <div className="copy-compare-foot">
        <button
          type="button"
          className="btn"
          onClick={() => {
            pending.notNow();
            onClose();
          }}
        >
          {t("drive.copy.notNow")}
        </button>
        <button
          type="button"
          className="btn p"
          onClick={() => {
            pending.bring();
            onClose();
          }}
        >
          <ArrowLineDownIcon size={15} weight="bold" />
          {t(text.bring)}
        </button>
      </div>
    </aside>
  );
}
