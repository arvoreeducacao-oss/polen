import { CaretRightIcon } from "@phosphor-icons/react";
import { useParams } from "react-router";
import { LoadingNote, SkeletonIcon, SkeletonText } from "../../components/states.tsx";
import type { ArtifactKind } from "@polen/shared";
import { ArtifactSkeleton, skeletonShapeFor } from "../work/motion/artifact-skeleton.tsx";
import { useKnownItem } from "./known-item.ts";
import { knownArtifactKind } from "./known-artifact-kind.ts";
import { ScreensSkeleton } from "./screens-chrome.tsx";

function PaperSkeleton() {
  return (
    <div className="drive-paper-skeleton">
      <ArtifactSkeleton kind="document" />
    </div>
  );
}

function PlainSkeleton() {
  return (
    <div className="drive-plain-skeleton">
      <LoadingNote />
    </div>
  );
}

export function ArtifactLoading({ kind }: { kind: ArtifactKind | null }) {
  const shape = skeletonShapeFor(kind);
  if (shape === null) return <PlainSkeleton />;
  if (shape === "document") return <PaperSkeleton />;
  return (
    <div className="drive-artifact-skeleton">
      <ArtifactSkeleton kind={kind} />
    </div>
  );
}

function ConversationLoading() {
  return (
    <div className="artifact-doc">
      <LoadingNote />
      <div className="prose" aria-hidden="true">
        <h1>
          <SkeletonText width="46%" />
        </h1>
        <p>
          <SkeletonText width="94%" />
          <SkeletonText width="88%" />
          <SkeletonText width="62%" />
        </p>
        <p>
          <SkeletonText width="91%" />
          <SkeletonText width="76%" />
        </p>
      </div>
    </div>
  );
}

export function ItemContentLoading({ kind, artifactKind }: { kind: string | null; artifactKind: ArtifactKind | null }) {
  return kind === "conversation" ? <ConversationLoading /> : <ArtifactLoading kind={artifactKind} />;
}

export function ItemSkeleton({ itemId }: { itemId: string }) {
  const known = useKnownItem(itemId);
  const parent = useKnownItem(known?.parentId ?? undefined);
  return (
    <>
      <div className="top b drive-item-top" aria-hidden="true">
        <span className="ib">
          <SkeletonIcon size={18} />
        </span>
        <span className="drive-crumbs">
          {parent?.title ? (
            <span className="drive-crumb">{parent.title}</span>
          ) : (
            <SkeletonText width={64} className="drive-crumb" />
          )}
          <CaretRightIcon size={12} weight="bold" className="faint" />
          {known?.title ? (
            <span className="drive-item-title">{known.title}</span>
          ) : (
            <SkeletonText width={180} className="drive-item-title" />
          )}
        </span>
        <span className="sp" />
        <span className="ib">
          <SkeletonIcon size={18} />
        </span>
        <span className="ib">
          <SkeletonIcon size={18} />
        </span>
      </div>
      <div className="drive-item">
        <div className="drive-item-main">
          <ItemContentLoading
            kind={known?.kind ?? null}
            artifactKind={known?.artifactKind ?? knownArtifactKind(itemId)}
          />
        </div>
      </div>
    </>
  );
}

export function DriveItemLoading({ itemId }: { itemId: string }) {
  return useKnownItem(itemId)?.kind === "screens" ? <ScreensSkeleton /> : <ItemSkeleton itemId={itemId} />;
}

export function DriveItemFallback() {
  const { itemId = "" } = useParams();
  return (
    <main className="main">
      <DriveItemLoading itemId={itemId} />
    </main>
  );
}
