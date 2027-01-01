import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { drivePageTabs, drivePageTrail, type DriveManifest } from "@polen/shared";
import { editableKindViewFor } from "../work/editable/registry.ts";
import { driveFileTextQuery, driveVersionQuery } from "./api.ts";
import { driveItemIdOfLink } from "./share-link.ts";
import { warmDriveItem } from "./warm-item.ts";

export function itemsLinkedIn(manifest: DriveManifest, origin: string): string[] {
  if (manifest.kind !== "page") return [];
  const ids = drivePageTabs.flatMap((tab) => {
    const content = drivePageTrail(manifest, tab).at(-1)?.content;
    const id = content?.type === "link" ? driveItemIdOfLink(content.url, undefined, origin) : null;
    return id ? [id] : [];
  });
  return [...new Set(ids)];
}

export async function warmVersion(
  client: QueryClient,
  itemId: string,
  number: number,
  withLinked = false,
): Promise<void> {
  const { manifest } = await client.fetchQuery(driveVersionQuery(itemId, number));
  const linked = withLinked ? itemsLinkedIn(manifest, window.location.origin) : [];
  for (const id of linked) if (id !== itemId) warmDriveItem(client, id, false);
  if (manifest.kind !== "artifact") return;
  const editor = editableKindViewFor(manifest.artifactKind);
  if (!editor) return;
  editor.preload();
  await client.fetchQuery(driveFileTextQuery(itemId, manifest.content));
}

export function useSettledVersion(itemId: string, current: number): number {
  const client = useQueryClient();
  const [settled, setSettled] = useState(current);
  useEffect(() => {
    if (current === settled) return;
    let live = true;
    const settle = () => {
      if (live) setSettled(current);
    };
    void warmVersion(client, itemId, current).then(settle, settle);
    return () => {
      live = false;
    };
  }, [client, itemId, current, settled]);
  return settled;
}
