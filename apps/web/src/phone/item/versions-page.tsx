import { useState } from "react";
import { canDo, drivePageTrail, statusOfLabel, type DriveItem, type DriveMe } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveVersions } from "../../screens/drive/api.ts";
import {
  versionAuthor,
  versionsInScope,
  type ItemParts,
  type PageTrailState,
} from "../../screens/drive/item-screen.tsx";
import { pageEntry, trailAuthor } from "../../screens/drive/page-view.tsx";
import { VersionFrames } from "../../screens/drive/version-frames.tsx";
import { PageFailure } from "../page-parts.tsx";
import { ChoiceRow } from "../rows.tsx";
import { Segments } from "../segments.tsx";
import { PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { StatusMark } from "./item-by.tsx";

export function VersionNumber({ number }: { number: number }) {
  return (
    <span className="ph-round ph-version num" aria-hidden="true">
      {number}
    </span>
  );
}

function TrailRows({
  item,
  me,
  page,
  onDone,
}: {
  item: DriveItem;
  me: DriveMe;
  page: PageTrailState;
  onDone: () => void;
}) {
  const { t, relativeTime } = useI18n();
  const { manifest, selection, onSelect } = page;
  const versions = useDriveVersions(item.id, item.currentVersion);
  const authors = new Map((versions.data ?? []).map((version) => [version.number, version.author]));
  const trail = [...drivePageTrail(manifest, selection.tab)].reverse();
  const shown = pageEntry(manifest, selection)?.number;
  if (versions.isError)
    return <PageFailure text={t("drive.versions.loadFailed")} onRetry={() => void versions.refetch()} />;
  return (
    <>
      <div className="ph-sheet-rows ph-versions" role="radiogroup" aria-label={t("drive.versions.tab")}>
        {trail.map((version, index) => (
          <ChoiceRow
            key={version.number}
            lead={<VersionNumber number={version.number} />}
            label={[
              t("drive.versions.label", { number: version.number }),
              index === 0 ? t("drive.versions.current") : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            line={`${trailAuthor(version, authors, me, t)} · ${relativeTime(version.createdAt)}`}
            end={version.label ? <StatusMark status={statusOfLabel(version.label)} /> : null}
            chosen={version.number === shown}
            onPick={() => {
              onSelect({ tab: selection.tab, entry: index === 0 ? null : version.number });
              onDone();
            }}
          />
        ))}
      </div>
      <p className="ph-page-foot">{t("drive.page.trailHelp")}</p>
    </>
  );
}

function VersionRows({ parts, onDone }: { parts: ItemParts; onDone: () => void }) {
  const { t, relativeTime } = useI18n();
  const { item, me, versions, room } = parts;
  const { scope, shown, openFrame, pressedFrame, onView, onViewFrame } = versions;
  const list = useDriveVersions(item.id, item.currentVersion);
  const [among, setAmong] = useState<"all" | "frame">("all");
  if (list.isPending) return <PhoneListSkeleton label={t("common.loading")} count={4} />;
  if (list.isError) return <PageFailure text={t("drive.versions.loadFailed")} onRetry={() => void list.refetch()} />;
  const scoped = scope && among === "frame" ? versionsInScope(list.data, scope, t) : null;
  const explains = room.state !== "ready" && item.kind === "artifact" && canDo(item.access, "write", item.kind);
  return (
    <>
      {scope ? (
        <Segments
          label={t("drive.versions.scope")}
          options={[
            { value: "all", label: t("drive.versions.scopeDesign") },
            { value: "frame", label: t("drive.versions.scopeFrame") },
          ]}
          value={among}
          onPick={setAmong}
        />
      ) : null}
      {scoped ? <p className="ph-page-foot">{scoped.note}</p> : null}
      <div className="ph-sheet-rows ph-versions" role="radiogroup" aria-label={t("drive.versions.tab")}>
        {(scoped?.listed ?? list.data).map((version) => {
          const current = version.number === item.currentVersion;
          const { frames } = version;
          return (
            <div key={version.number} className="ph-version-row">
              <ChoiceRow
                lead={<VersionNumber number={version.number} />}
                label={[
                  t("drive.versions.label", { number: version.number }),
                  current ? t("drive.versions.current") : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                line={`${versionAuthor(version, me, t)} · ${relativeTime(version.createdAt)}`}
                chosen={!openFrame && version.number === shown}
                onPick={() => {
                  onView(current ? null : version.number);
                  onDone();
                }}
              />
              {frames && frames.length > 0 ? (
                <VersionFrames
                  number={version.number}
                  frames={frames}
                  openId={pressedFrame?.chosenIn === version.number ? pressedFrame.frameId : null}
                  onOpen={(frame) => {
                    feel("pick");
                    onViewFrame(version.number, frame);
                    onDone();
                  }}
                />
              ) : null}
            </div>
          );
        })}
      </div>
      {explains ? (
        <p className="ph-page-foot">
          {t("drive.edit.explainerLead")} {t("drive.edit.explainer", { number: item.currentVersion + 1 })}
        </p>
      ) : null}
    </>
  );
}

export function VersionsPage({ parts, onDone }: { parts: ItemParts; onDone: () => void }) {
  const { item, me, page } = parts;
  return page ? (
    <TrailRows item={item} me={me} page={page} onDone={onDone} />
  ) : (
    <VersionRows parts={parts} onDone={onDone} />
  );
}
