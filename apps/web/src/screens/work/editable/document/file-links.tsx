import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { ArtifactKind, DriveItemKind } from "@polen/shared";
import { driveItemQuery, useDriveStatus } from "../../../drive/api.ts";
import { knownItem, type KnownItem } from "../../../drive/known-item.ts";
import { drivePlaceOfLink } from "../../../drive/share-link.ts";
import { EntryIcon } from "../../../files/entry-view.tsx";
import { useCompanyAccount } from "../../../welcome/account.ts";
import { useDocumentReading } from "./document-reading.ts";
import type { DocumentBlockEditor } from "./document-tools.ts";
import {
  fileInk,
  fileLinkStyle,
  itemCategory,
  knownCategory,
  linkedFiles,
  sameFiles,
  type FileCategory,
  type PlaceOfLink,
} from "./file-link.ts";

const linkSelector = 'a[data-inline-content-type="link"]';
const freshMs = 5 * 60_000;
const quietMs = 400;

export function FileIcon({ category, size }: { category: FileCategory; size: number }) {
  return (
    <span className="document-file-icon" style={{ color: fileInk(category) }}>
      <EntryIcon category={category === "folder" ? "project" : category} size={size} />
    </span>
  );
}

export function usePlaceOfLink(): PlaceOfLink {
  const ready = useDriveStatus().data?.state === "ready";
  const account = useCompanyAccount(ready).data;
  return useCallback((href) => drivePlaceOfLink(href, account, window.location.origin), [account]);
}

export function useFileLinkOpening(placeOf: PlaceOfLink): (event: MouseEvent) => boolean {
  const navigate = useNavigate();
  return useCallback(
    (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>(linkSelector) : null;
      const place = link ? placeOf(link.href) : null;
      if (!place) return false;
      event.preventDefault();
      void navigate(place.path);
      return true;
    },
    [navigate, placeOf],
  );
}

export function openLinkElsewhere(event: MouseEvent): boolean {
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>(linkSelector) : null;
  if (!link?.href) return false;
  window.open(link.href, link.target, "noopener");
  return true;
}

function categoryOfKnown(item: KnownItem | null): FileCategory | null {
  const kind = DriveItemKind.safeParse(item?.kind);
  const artifactKind = ArtifactKind.nullable().safeParse(item?.artifactKind ?? null);
  if (!item || !kind.success || !artifactKind.success) return null;
  return knownCategory({ kind: kind.data, artifactKind: artifactKind.data, title: item.title ?? "" });
}

function IconDrawing({
  category,
  onDrawn,
}: {
  category: FileCategory;
  onDrawn: (category: FileCategory, drawing: string) => void;
}) {
  const holder = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    onDrawn(category, holder.current?.querySelector("svg")?.outerHTML ?? "");
  }, [category, onDrawn]);
  return (
    <span ref={holder} hidden>
      <FileIcon category={category} size={16} />
    </span>
  );
}

function useQuiet(): boolean {
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setQuiet(true), quietMs);
    return () => clearTimeout(timer);
  }, []);
  return quiet;
}

export function FileLinkIcons({ editor, placeOf }: { editor: DocumentBlockEditor; placeOf: PlaceOfLink }) {
  const client = useQueryClient();
  const ready = useDriveStatus().data?.state === "ready";
  const quiet = useQuiet();
  const read = useCallback((doc: Parameters<typeof linkedFiles>[0]) => linkedFiles(doc, placeOf), [placeOf]);
  const files = useDocumentReading(editor, read, sameFiles);
  const known = useMemo(
    () => files.map((file) => (file.folder ? "folder" : categoryOfKnown(knownItem(client, file.id)))),
    [client, files],
  );
  const asked = useQueries({
    queries: files.map((file, at) => ({
      ...driveItemQuery(file.id),
      staleTime: freshMs,
      enabled: ready && quiet && !known[at],
    })),
    combine: (answers) => answers.map(({ data }) => (data ? itemCategory(data) : null)),
  });
  const categories = files.map((_, at): FileCategory => asked[at] ?? known[at] ?? "other");
  const used = [...new Set(categories)];
  const [drawings, setDrawings] = useState<ReadonlyMap<FileCategory, string>>(() => new Map());
  const keep = useCallback(
    (category: FileCategory, drawing: string) => setDrawings((before) => new Map(before).set(category, drawing)),
    [],
  );
  if (files.length === 0) return null;
  return (
    <>
      <style>
        {files
          .map((file, at) => {
            const category = categories[at] ?? "other";
            return fileLinkStyle(file, category, drawings.get(category));
          })
          .join("")}
      </style>
      {used.map((category) => (
        <IconDrawing key={category} category={category} onDrawn={keep} />
      ))}
    </>
  );
}
