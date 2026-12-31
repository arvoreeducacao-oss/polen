import { ArrowRightIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { ArtifactKind, type ArtifactChange } from "@polen/shared";
import type { PluralKey } from "@polen/shared/i18n";
import { useI18n } from "../../../lib/i18n.tsx";
import { withoutScreens } from "../screens-panel.tsx";
import { kindLabelKey } from "./kind.tsx";
import { KindTile } from "../shared/kind-tile.tsx";

export type ArtifactView = "latest" | "file" | "changes" | "versions";

export function artifactHref(
  pathname: string,
  search: string,
  artifactId: string,
  version: number,
  view: ArtifactView = "file",
): string {
  const params = withoutScreens(new URLSearchParams(search));
  params.delete("changes");
  params.delete("versions");
  params.set("artifact", artifactId);
  if (view === "latest") params.delete("v");
  else params.set("v", String(version));
  if (view === "changes") params.set("changes", "1");
  if (view === "versions") params.set("versions", "1");
  return `${pathname}?${params.toString()}`;
}

export function changeSummary(
  change: ArtifactChange | null | undefined,
  plural: (key: PluralKey, count: number) => string,
): string {
  if (!change) return "";
  const parts: string[] = [];
  if (change.changed > 0) parts.push(plural(`work.change.${change.unit}.changed`, change.changed));
  if (change.added > 0) parts.push(plural(`work.change.${change.unit}.added`, change.added));
  if (change.removed > 0) parts.push(plural(`work.change.${change.unit}.removed`, change.removed));
  return parts.join(", ");
}

export function ArtifactCard({
  artifactId,
  version,
  title,
  kind,
  edits = 0,
  live = false,
  place = null,
}: {
  artifactId: string;
  version: number;
  title: string;
  kind: string;
  edits?: number;
  live?: boolean;
  place?: ReactNode;
}) {
  const { t, plural } = useI18n();
  const location = useLocation();
  const parsedKind = ArtifactKind.safeParse(kind);
  const label = parsedKind.success ? t(kindLabelKey[parsedKind.data]) : kind;
  const meta = t("work.artifact.cardMeta", { kind: label, version });
  const open = new URLSearchParams(location.search).get("artifact") === artifactId;
  const cardClass = ["card", "artifact-card", live ? "live" : "", open ? "open" : ""].filter(Boolean).join(" ");
  const summary = edits > 0 ? `${meta} · ${plural("work.artifact.editsHere", edits)}` : meta;
  return (
    <div className={cardClass}>
      <KindTile kind={kind} />
      <div className="artifact-card-text">
        <div className="artifact-card-title">{title}</div>
        <div className="artifact-card-meta">
          {live ? (
            <span className="artifact-card-now">
              <span className="artifact-card-dot" aria-hidden="true" />
              {`${meta} · ${t("work.artifact.changingNow")}`}
            </span>
          ) : (
            <>
              <span>{open ? `${summary} · ${t("work.artifact.openBeside")}` : summary}</span>
              {place}
            </>
          )}
        </div>
      </div>
      <ArrowRightIcon className="artifact-card-go" size={15} weight="bold" aria-hidden="true" />
      <Link
        className="artifact-card-open"
        to={artifactHref(location.pathname, location.search, artifactId, version, "latest")}
        replace
        aria-label={`${t("work.artifact.open")}: ${title}`}
      />
    </div>
  );
}
