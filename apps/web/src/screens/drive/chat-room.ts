import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  canDo,
  isEditableArtifactKind,
  type ArtifactSummary,
  type DriveBlobRef,
  type DriveEdit,
  type DriveItem,
} from "@polen/shared";
import { artifactKeys } from "../work/artifacts/api.ts";
import { driveApi, driveKeys, useDriveFileText, useDriveItem, useDriveStatus, useDriveVersion } from "./api.ts";
import type { ArtifactManifest } from "./artifact-preview.tsx";
import { isRoomKind, useDocumentRoom, useRoomStatus, type DocumentRoomState, type RoomKind } from "./document-room.tsx";
import { useArtifactEdit } from "./edit-in-polen.tsx";

const noContent: DriveBlobRef = { sha256: "0".repeat(64), size: 0, mediaType: "application/json", name: "none" };

export type ChatRoom = {
  room: DocumentRoomState;
  item: DriveItem;
  manifest: ArtifactManifest;
  version: number;
  raw: string;
};

export function isLinkedCopy(
  artifact: Pick<ArtifactSummary, "kind" | "latestVersion">,
  shownVersion: number,
  linked: DriveEdit | null,
): linked is DriveEdit {
  return (
    isEditableArtifactKind(artifact.kind) &&
    shownVersion === artifact.latestVersion &&
    linked !== null &&
    linked.state !== "conflict"
  );
}

export function roomKindOf(manifest: ArtifactManifest | undefined): RoomKind | null {
  const kind = manifest?.artifactKind;
  return kind && isRoomKind(kind) ? kind : null;
}

export function listedRoomKind(item: Pick<DriveItem, "artifactKind">): RoomKind | null {
  return item.artifactKind && isRoomKind(item.artifactKind) ? item.artifactKind : null;
}

export function useChatRoom({
  artifact,
  shownVersion,
  busy,
}: {
  artifact: ArtifactSummary;
  shownVersion: number;
  busy: boolean;
}): { live: ChatRoom | null; state: DocumentRoomState["state"] } {
  const client = useQueryClient();
  const status = useDriveStatus();
  const person = status.data?.state === "ready" ? status.data.person : null;
  const { edit } = useArtifactEdit(artifact);
  const linked = edit.data ?? null;
  const candidate = isLinkedCopy(artifact, shownVersion, linked);
  const itemId = candidate ? linked.itemId : null;
  const roomStatus = useRoomStatus(itemId);
  const open = Boolean(roomStatus.data?.identity);
  const current = roomStatus.data?.currentVersion ?? 0;
  const [joinedAt, setJoinedAt] = useState<{ itemId: string; version: number } | null>(null);
  const joined = joinedAt !== null && joinedAt.itemId === itemId ? joinedAt.version : current;
  const item = useDriveItem(itemId ?? undefined);
  const version = useDriveVersion(itemId ?? "", open ? joined : 0);
  const manifest = version.data?.manifest;
  const artifactManifest = manifest?.kind === "artifact" ? manifest : undefined;
  const kind = roomKindOf(artifactManifest);
  const shared = kind && artifactManifest ? artifactManifest : null;
  const source = useDriveFileText(itemId ?? "", shared?.content ?? noContent, open && shared !== null);
  const raw = open && shared ? (source.data ?? null) : null;
  const room = useDocumentRoom({
    itemId: itemId ?? "",
    version: joined,
    raw: item.data ? raw : null,
    canWrite: item.data ? canDo(item.data.access, "write", item.data.kind) : false,
    person: person ? { id: person.id, name: person.name ?? person.email } : null,
    seed: false,
    kind: kind ?? "document",
  });

  useEffect(() => {
    if (room.state === "ready" && itemId !== null) {
      setJoinedAt((pinned) => (pinned?.itemId === itemId ? pinned : { itemId, version: joined }));
    } else if (room.state === "off") setJoinedAt(null);
  }, [room.state, itemId, joined]);

  const followed = useRef<string | null>(null);
  const polledAt = roomStatus.dataUpdatedAt;
  const behind = candidate && !open && !busy && linked.state === "saved" && current > linked.driveVersion;
  useEffect(() => {
    if (!behind) return;
    const key = `${artifact.id}:${current}`;
    if (followed.current === key) return;
    followed.current = key;
    void driveApi
      .followEdit(artifact.id)
      .then(() => {
        void client.invalidateQueries({ queryKey: artifactKeys.detail(artifact.id) });
        void client.invalidateQueries({ queryKey: driveKeys.edit(artifact.id) });
      })
      .catch(() => {
        if (followed.current === key) followed.current = null;
      });
  }, [behind, artifact.id, current, client, polledAt]);

  if (room.state === "off" || !item.data || !shared || raw === null) return { live: null, state: room.state };
  return { live: { room, item: item.data, manifest: shared, version: joined, raw }, state: room.state };
}
