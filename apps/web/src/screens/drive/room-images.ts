import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Deck,
  Design,
  HtmlDeck,
  deckSpec,
  designSpec,
  documentImageIds,
  maxDriveRoomFilesPerCall,
  presentationSpec,
  type DriveArtifactFile,
  type DriveRoomFiles,
  Video,
  videoSpec,
} from "@polen/shared";
import { liveRoomSnapshot } from "@polen/shared/live-room";
import { storedFileIdsIn } from "../work/board/board-images.ts";
import type { DocumentRoomBinding } from "../work/editable/document/document-room.ts";
import { editableImageUrl, type EditableImageSource } from "../work/editable/images.tsx";
import { driveApi, driveKeys } from "./api.ts";
import { driveBlobUrl } from "./drive-blobs.ts";

const settleMs = 800;
const waitingRefetchMs = 5_000;
const slowRefetchMs = 60_000;
const quickWaitMs = 60_000;

export function missingRefetchMs(missingSince: number | null, now: number): number | false {
  if (missingSince === null) return false;
  return now - missingSince < quickWaitMs ? waitingRefetchMs : slowRefetchMs;
}

export function driveImageSource(itemId: string, files: readonly DriveArtifactFile[] | undefined): EditableImageSource {
  const blobs = new Map((files ?? []).map((file) => [file.id, file.blob.sha256]));
  return (fileId) => {
    const sha256 = blobs.get(fileId);
    return sha256 ? driveBlobUrl(itemId, sha256) : editableImageUrl(fileId);
  };
}

export function unknownImageIds(
  room: Pick<DocumentRoomBinding, "bridge" | "doc">,
  known: ReadonlySet<string>,
): string[] | null {
  return roomImageIds(room)?.filter((id) => !known.has(id)) ?? null;
}

function roomImageIds(room: Pick<DocumentRoomBinding, "bridge" | "doc">): string[] | null {
  const blocks = room.bridge.read();
  if (blocks) return [...new Set(documentImageIds({ schemaVersion: 1, blocks }))];
  const snapshot = liveRoomSnapshot(room.doc);
  if (snapshot?.kind === "presentation") {
    const deck = Deck.safeParse(snapshot.content);
    return deck.success ? [...new Set(presentationSpec.files?.ids(deck.data) ?? [])] : null;
  }
  if (snapshot?.kind === "deck") {
    const deck = HtmlDeck.safeParse(snapshot.content);
    return deck.success ? [...new Set(deckSpec.files?.ids(deck.data) ?? [])] : null;
  }
  if (snapshot?.kind === "design") {
    const design = Design.safeParse(snapshot.content);
    return design.success ? [...new Set(designSpec.files?.ids(design.data) ?? [])] : null;
  }
  if (snapshot?.kind === "video") {
    const video = Video.safeParse(snapshot.content);
    return video.success ? [...new Set(videoSpec.files?.ids(video.data) ?? [])] : null;
  }
  if (snapshot?.kind !== "board") return null;
  return storedFileIdsIn((snapshot.content as { files?: unknown }).files);
}

export function useDriveImageSource(
  itemId: string,
  versionFiles: readonly DriveArtifactFile[] | undefined,
  room: DocumentRoomBinding | null,
): EditableImageSource {
  const queryClient = useQueryClient();
  const [unknown, setUnknown] = useState<string[]>([]);
  const offered = useRef(new Set<string>());
  const missingSince = useRef<number | null>(null);
  if (unknown.length === 0) missingSince.current = null;
  else missingSince.current ??= Date.now();
  const roomFiles = useQuery({
    queryKey: driveKeys.roomFiles(itemId),
    queryFn: () => driveApi.roomFiles(itemId),
    enabled: room !== null,
    refetchInterval: () => missingRefetchMs(missingSince.current, Date.now()),
  });
  const files = useMemo(
    () => [...(versionFiles ?? []), ...(room ? (roomFiles.data?.files ?? []) : [])],
    [versionFiles, room, roomFiles.data],
  );
  const known = useMemo(() => new Set(files.map((file) => file.id)), [files]);

  useEffect(() => {
    if (!room) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      timer = null;
      const missing = unknownImageIds(room, known);
      if (!missing) return;
      setUnknown((current) => (current.join(",") === missing.join(",") ? current : missing));
      if (!room.canWrite) return;
      const fresh = missing.filter((id) => !offered.current.has(id)).slice(0, maxDriveRoomFilesPerCall);
      if (fresh.length === 0) return;
      for (const id of fresh) offered.current.add(id);
      driveApi.shareRoomImages(itemId, fresh).then(
        (shared: DriveRoomFiles) => queryClient.setQueryData(driveKeys.roomFiles(itemId), shared),
        () => {
          for (const id of fresh) offered.current.delete(id);
        },
      );
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(check, settleMs);
    };
    schedule();
    room.doc.on("update", schedule);
    return () => {
      room.doc.off("update", schedule);
      if (timer) clearTimeout(timer);
    };
  }, [room, known, itemId, queryClient]);

  return useMemo(() => driveImageSource(itemId, files), [itemId, files]);
}
