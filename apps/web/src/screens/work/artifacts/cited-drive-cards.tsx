import type { DriveLink } from "@polen/shared";
import { ArtifactPlace } from "../../drive/artifact-place.tsx";
import { useDriveLinks, useDriveStatus } from "../../drive/api.ts";
import { useArtifact } from "./api.ts";
import { ArtifactCard } from "./artifact-card.tsx";

const citedItemLink = /\]\(\/drive\/i\/([\w-]+)(?:\?[^)\s]*)?\)/g;

export function citedDriveItemIds(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(citedItemLink)) {
    if (match[1]) found.add(match[1]);
  }
  return [...found];
}

export function citedArtifactIds(
  itemIds: readonly string[],
  links: readonly DriveLink[],
  shown: ReadonlySet<string>,
): string[] {
  const byItem = new Map<string, string>();
  for (const link of links) {
    if (link.kind === "artifact" && !byItem.has(link.itemId)) byItem.set(link.itemId, link.localId);
  }
  const artifactIds = new Set<string>();
  for (const itemId of itemIds) {
    const artifactId = byItem.get(itemId);
    if (artifactId && !shown.has(artifactId)) artifactIds.add(artifactId);
  }
  return [...artifactIds];
}

function CitedArtifactCard({ artifactId }: { artifactId: string }) {
  const detail = useArtifact(artifactId);
  const artifact = detail.data?.artifact;
  if (!artifact) return null;
  return (
    <ArtifactCard
      artifactId={artifact.id}
      version={artifact.latestVersion}
      title={artifact.title}
      kind={artifact.kind}
      place={<ArtifactPlace artifactId={artifact.id} />}
    />
  );
}

export function CitedDriveCards({ text, shown }: { text: string; shown: ReadonlySet<string> }) {
  const itemIds = citedDriveItemIds(text);
  const status = useDriveStatus();
  const ready = status.data?.state === "ready" && itemIds.length > 0;
  const links = useDriveLinks(ready);
  if (!ready || !links.data) return null;
  return (
    <>
      {citedArtifactIds(itemIds, links.data, shown).map((artifactId) => (
        <CitedArtifactCard key={`cited:${artifactId}`} artifactId={artifactId} />
      ))}
    </>
  );
}
