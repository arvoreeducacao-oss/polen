import { CaretRightIcon } from "@phosphor-icons/react";
import { useParams } from "react-router";
import { LoadingNote, SkeletonIcon, SkeletonText } from "../../components/states.tsx";
import type { ArtifactKind } from "@polen/shared";
import { ArtifactSkeleton, skeletonShapeFor } from "../work/motion/artifact-skeleton.tsx";
import { useKnownItemKind } from "./full-page.ts";
import { knownArtifactKind } from "./known-artifact-kind.ts";
import { ScreensSkeleton } from "./screens-chrome.tsx";

export function PaperSkeleton() {
  return (
    <div className="drive-paper-skeleton">
      <ArtifactSkeleton kind="document" />
    </div>
  );
}

export function ArtifactLoading({ kind }: { kind: ArtifactKind | null }) {
  const shape = skeletonShapeFor(kind);
  if (shape === null || shape === "document") return <PaperSkeleton />;
  return (
    <div className="drive-artifact-skeleton">
      <ArtifactSkeleton kind={kind} />
    </div>
  );
}

export function ItemSkeleton({
  kind = null,
  artifactKind = null,
}: {
  kind?: string | null;
  artifactKind?: ArtifactKind | null;
}) {
  return (
    <>
      <LoadingNote />
      <div className="top b drive-item-top" aria-hidden="true">
        <span className="ib">
          <SkeletonIcon size={18} />
        </span>
        <span className="drive-crumbs">
          <SkeletonText width={64} className="drive-crumb" />
          <CaretRightIcon size={12} weight="bold" className="faint" />
          <SkeletonText width={180} className="drive-item-title" />
        </span>
        <span className="sp" />
        <span className="ib">
          <SkeletonIcon size={18} />
        </span>
        <span className="ib">
          <SkeletonIcon size={18} />
        </span>
      </div>
      <div className="drive-item" aria-hidden="true">
        <div className="drive-item-main">
          {kind === "conversation" ? (
            <div className="artifact-doc">
              <div className="prose">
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
          ) : (
            <ArtifactLoading kind={artifactKind} />
          )}
        </div>
      </div>
    </>
  );
}

export function DriveItemFallback() {
  const { itemId = "" } = useParams();
  const knownKind = useKnownItemKind(itemId);
  return (
    <main className="main">
      {knownKind === "screens" ? (
        <ScreensSkeleton />
      ) : (
        <ItemSkeleton kind={knownKind} artifactKind={knownArtifactKind(itemId)} />
      )}
    </main>
  );
}
