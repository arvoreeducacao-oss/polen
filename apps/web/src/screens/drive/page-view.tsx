import { XIcon } from "@phosphor-icons/react";
import {
  ArrowSquareOutIcon,
  BrowsersIcon,
  ClockCounterClockwiseIcon,
  SparkleIcon,
  WarningCircleIcon,
} from "../../components/icons.tsx";
import { Fragment, useRef } from "react";
import {
  DrivePageTab,
  drivePageContextTab,
  drivePageTabs,
  drivePageTrail,
  statusOfLabel,
  type DriveBlobRef,
  type DriveItem,
  type DriveMe,
  type DrivePageManifest,
  type DrivePageTabVersion,
  type DriveVersionSummary,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useAppliedThemeName } from "../work/shared/hooks.ts";
import { useDriveFileText, useDrivePagePreviewUrl, useDriveVersions } from "./api.ts";
import { StatusPill } from "./status.tsx";
import { driveFrameSandbox } from "./frame-sandbox.ts";
import { ArtifactLoading } from "./item-skeleton.tsx";
import { usePagePassages, type PagePassages } from "./page-passages.ts";
import { FramePresentation } from "./frame-presentation.tsx";

export type PageSelection = { tab: DrivePageTab; entry: number | null };

export const pageTabName: Record<DrivePageTab, MessageKey> = {
  document: "drive.page.tab.document",
  screens: "drive.page.tab.screens",
  plan: "drive.page.tab.plan",
  lens: "drive.page.tab.lens",
  context: "drive.page.tab.context",
};

export function pageSelectionFromQuery(tab: string | null, version: string | null): PageSelection | null {
  const parsed = DrivePageTab.safeParse(tab);
  if (!parsed.success) return null;
  const number = Number(version);
  return { tab: parsed.data, entry: Number.isInteger(number) && number > 0 ? number : null };
}

export function pageTabsOf(manifest: DrivePageManifest): DrivePageTab[] {
  return drivePageTabs.filter((tab) => tab !== drivePageContextTab && drivePageTrail(manifest, tab).length > 0);
}

export function pageHasContext(manifest: DrivePageManifest): boolean {
  return drivePageTrail(manifest, drivePageContextTab).length > 0;
}

export function firstPageTab(manifest: DrivePageManifest): DrivePageTab {
  return pageTabsOf(manifest)[0] ?? "document";
}

export function pageEntry(manifest: DrivePageManifest, selection: PageSelection): DrivePageTabVersion | null {
  const trail = drivePageTrail(manifest, selection.tab);
  const latest = trail.at(-1) ?? null;
  if (selection.entry === null) return latest;
  return trail.find((version) => version.number === selection.entry) ?? latest;
}

export function isLatestEntry(manifest: DrivePageManifest, selection: PageSelection): boolean {
  const latest = drivePageTrail(manifest, selection.tab).at(-1);
  return selection.entry === null || latest === undefined || latest.number === selection.entry;
}

export function PageTabs({
  manifest,
  selection,
  onSelect,
}: {
  manifest: DrivePageManifest;
  selection: PageSelection;
  onSelect: (selection: PageSelection) => void;
}) {
  const { t } = useI18n();
  const tabs = pageTabsOf(manifest);
  const contextOpen = selection.tab === drivePageContextTab;
  if (tabs.length < 2 && !contextOpen) return null;
  return (
    <div className="seg" role="tablist" aria-label={t("drive.page.tabs")}>
      {tabs.map((tab) => (
        <button
          key={tab}
          role="tab"
          aria-selected={selection.tab === tab}
          className={selection.tab === tab ? "on" : ""}
          onClick={() => onSelect({ tab, entry: null })}
        >
          {t(pageTabName[tab])}
        </button>
      ))}
      {contextOpen ? (
        <span className="drive-page-context-tab">
          <button role="tab" aria-selected className="on">
            <SparkleIcon size={14} aria-hidden="true" />
            {t(pageTabName.context)}
          </button>
          <button
            type="button"
            className="drive-page-context-close"
            aria-label={t("drive.page.context.close")}
            title={t("drive.page.context.close")}
            onClick={() => onSelect({ tab: firstPageTab(manifest), entry: null })}
          >
            <XIcon size={12} weight="bold" />
          </button>
        </span>
      ) : null}
    </div>
  );
}

export function PageOldVersionBar({
  manifest,
  selection,
  onBack,
}: {
  manifest: DrivePageManifest;
  selection: PageSelection;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const entry = pageEntry(manifest, selection);
  if (!entry || isLatestEntry(manifest, selection)) return null;
  return (
    <div className="drive-old-version" role="status">
      <ClockCounterClockwiseIcon size={16} aria-hidden="true" />
      <span className="drive-old-version-text">
        <span>{t("drive.page.viewing", { number: entry.number, tab: t(pageTabName[selection.tab]) })}</span>
      </span>
      <button type="button" className="btn sm g" onClick={onBack}>
        {t("drive.page.backToLatest")}
      </button>
    </div>
  );
}

export function PageView({
  item,
  version,
  manifest,
  selection,
  passages,
}: {
  item: DriveItem;
  version: number;
  manifest: DrivePageManifest;
  selection: PageSelection;
  passages: PagePassages;
}) {
  const { t } = useI18n();
  const theme = useAppliedThemeName();
  const frame = useRef<HTMLIFrameElement>(null);
  const sendPassages = usePagePassages(frame, selection.tab, passages);
  const entry = pageEntry(manifest, selection);
  const html = entry?.content.type === "html";
  const url = useDrivePagePreviewUrl(item.id, version, theme, selection.tab, entry?.number ?? 1, html);
  if (!entry) {
    return <EmptyState icon={<BrowsersIcon size={26} />} title={t("drive.page.empty")} />;
  }
  if (entry.content.type === "markdown") {
    return <PageContext itemId={item.id} blob={entry.content.blob} />;
  }
  if (entry.content.type === "link") {
    return (
      <div className="scroll">
        <div className="work-page drive-page-link">
          <span className="drive-kind page" aria-hidden="true">
            <BrowsersIcon size={18} />
          </span>
          <h2 className="drive-page-link-title">{entry.content.title}</h2>
          <p className="sub2">{t("drive.page.linkHelp")}</p>
          <a className="btn p sm" href={entry.content.url} target="_blank" rel="noopener noreferrer">
            <ArrowSquareOutIcon size={15} />
            {t("drive.page.openLink")}
          </a>
          <p className="sub2 drive-page-link-url num">{new URL(entry.content.url).host}</p>
        </div>
      </div>
    );
  }
  if (url.isLoading) return <ArtifactLoading kind="html" />;
  if (url.error || !url.data) return <ErrorState error={url.error} onRetry={() => void url.refetch()} />;
  return (
    <iframe
      ref={frame}
      key={url.data.url}
      className="artifact-frame"
      onLoad={sendPassages}
      title={`${item.title} · ${t(pageTabName[selection.tab])}`}
      src={url.data.url}
      sandbox={driveFrameSandbox(url.data.links)}
      referrerPolicy="no-referrer"
    />
  );
}

function PageContext({ itemId, blob }: { itemId: string; blob: DriveBlobRef }) {
  const { t } = useI18n();
  const text = useDriveFileText(itemId, blob, true);
  if (text.isLoading) return <ArtifactLoading kind="markdown" />;
  if (text.error || text.data === undefined)
    return <ErrorState error={text.error} onRetry={() => void text.refetch()} />;
  if (text.data.trim() === "") {
    return <EmptyState icon={<SparkleIcon size={26} />} title={t("drive.page.context.empty")} />;
  }
  return (
    <div className="scroll">
      <pre className="drive-page-context" aria-label={t(pageTabName.context)}>
        {text.data.split("\n").map((line, index) => (
          <Fragment key={index}>
            {line.startsWith("#") ? <b>{line}</b> : line}
            {"\n"}
          </Fragment>
        ))}
      </pre>
    </div>
  );
}

export function pagePresentable(manifest: DrivePageManifest, selection: PageSelection): boolean {
  return pageEntry(manifest, selection)?.content.type === "html";
}

export function PagePresentation({
  item,
  version,
  manifest,
  selection,
  onExit,
}: {
  item: DriveItem;
  version: number;
  manifest: DrivePageManifest;
  selection: PageSelection;
  onExit: () => void;
}) {
  const { t } = useI18n();
  const theme = useAppliedThemeName();
  const entry = pageEntry(manifest, selection);
  const html = entry?.content.type === "html";
  const url = useDrivePagePreviewUrl(item.id, version, theme, selection.tab, entry?.number ?? 1, html);
  return (
    <FramePresentation title={item.title} onExit={onExit}>
      {url.data ? (
        <iframe
          key={url.data.url}
          className="drive-present-frame"
          title={`${item.title} · ${t(pageTabName[selection.tab])}`}
          src={url.data.url}
          sandbox={driveFrameSandbox(url.data.links)}
          referrerPolicy="no-referrer"
        />
      ) : null}
    </FramePresentation>
  );
}

export function trailAuthor(
  version: Pick<DrivePageTabVersion, "authorId" | "itemVersion">,
  authors: ReadonlyMap<number, DriveVersionSummary["author"]>,
  me: DriveMe,
  t: ReturnType<typeof useI18n>["t"],
): string {
  const author = authors.get(version.itemVersion);
  if ((author?.id ?? version.authorId) === me.id) return t("drive.owner.you");
  return author ? (author.name ?? author.email) : t("drive.owner.someone");
}

export function PageTrail({
  item,
  me,
  manifest,
  selection,
  onSelect,
}: {
  item: DriveItem;
  me: DriveMe;
  manifest: DrivePageManifest;
  selection: PageSelection;
  onSelect: (selection: PageSelection) => void;
}) {
  const { t, relativeTime } = useI18n();
  const versions = useDriveVersions(item.id, item.currentVersion);
  const trail = [...drivePageTrail(manifest, selection.tab)].reverse();
  const shown = pageEntry(manifest, selection)?.number ?? null;
  const authors = new Map((versions.data ?? []).map((version) => [version.number, version.author]));
  if (versions.error) {
    return (
      <p className="help err" role="alert">
        <WarningCircleIcon size={14} />
        {t("drive.versions.loadFailed")}
      </p>
    );
  }
  return (
    <>
      <ul className="drive-version-list">
        {trail.map((version, index) => (
          <li key={version.number}>
            <button
              type="button"
              className={`drive-version${version.number === shown ? " on" : ""}`}
              aria-current={version.number === shown ? "true" : undefined}
              onClick={() => onSelect({ tab: selection.tab, entry: index === 0 ? null : version.number })}
            >
              <span className="drive-version-title num">
                {t("drive.page.version", { number: version.number })}
                {index === 0 ? ` · ${t("drive.page.latest")}` : ""}
                {version.label ? <StatusPill status={statusOfLabel(version.label)} label={version.label} /> : null}
              </span>
              <span className="sub2">
                {trailAuthor(version, authors, me, t)} · {relativeTime(version.createdAt)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="sub2 drive-edit-explainer">{t("drive.page.trailHelp")}</p>
    </>
  );
}
