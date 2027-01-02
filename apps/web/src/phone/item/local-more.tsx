import {
  ClockCounterClockwiseIcon,
  CodeIcon,
  DownloadSimpleIcon,
  EyeIcon,
  FolderSimpleDashedIcon,
  HardDrivesIcon,
  InfoIcon,
  ListDashesIcon,
  MagnifyingGlassIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router";
import type { ArtifactVersionInfo } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { formatBytes } from "../../components/composer.tsx";
import { canGiveFile, insideApp } from "../../lib/give-file.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveLink, useDriveStatus } from "../../screens/drive/api.ts";
import { entryTypeLabel } from "../../screens/files/entry-view.tsx";
import type { LibraryItem } from "../../screens/files/library.ts";
import { askDocument } from "../../screens/work/editable/document/document-requests.ts";
import { editableKindViewFor } from "../../screens/work/editable/registry.ts";
import { useProject } from "../../screens/work/projects/api.ts";
import { useAppliedThemeName } from "../../screens/work/shared/hooks.ts";
import type { PanelFile, PanelToggle } from "../../screens/work/shared/panel-place.ts";
import type { DriveActions } from "../drive/drive-actions.tsx";
import { localOriginal } from "../drive/originals.ts";
import { homePath } from "../drive/paths.ts";
import { FileTile } from "../drive/tiles.tsx";
import { ExportPage } from "../file/export-page.tsx";
import { exportsOf } from "../file/file-exports.ts";
import { GiveRow } from "../file/give-list.tsx";
import { ChatIcon } from "../../components/icons.tsx";
import { ChoiceRow, OpenRow } from "../rows.tsx";
import { useSheetPages } from "../sheet-pages.tsx";
import { Sheet } from "../sheet.tsx";
import { VersionNumber } from "./versions-page.tsx";

export type LocalVersions = {
  list: readonly ArtifactVersionInfo[];
  shown: number;
  latest: number;
  onPick: (version: number | null) => void;
};

export type LocalMade = Pick<PanelFile, "artifact" | "version" | "raw" | "onSend">;

type MorePage = "all" | "versions" | "download" | "about";

const pageTitles: Record<Exclude<MorePage, "all">, MessageKey> = {
  versions: "files.page.versions",
  download: "files.download",
  about: "drive.item.aboutFile",
};

const probe = new File(["#"], "file.txt", { type: "text/plain" });

function VersionRows({ versions, onDone }: { versions: LocalVersions; onDone: () => void }) {
  const { t, relativeTime } = useI18n();
  const { list, shown, latest, onPick } = versions;
  return (
    <div className="ph-sheet-rows ph-versions" role="radiogroup" aria-label={t("files.page.versions")}>
      {list.map(({ version, createdAt }) => (
        <ChoiceRow
          key={version}
          lead={<VersionNumber number={version} />}
          label={[t("work.artifact.version", { version }), version === latest ? t("drive.versions.current") : null]
            .filter(Boolean)
            .join(" · ")}
          line={relativeTime(createdAt)}
          chosen={version === shown}
          onPick={() => {
            onPick(version === latest ? null : version);
            onDone();
          }}
        />
      ))}
    </div>
  );
}

function AboutLocal({ local, go }: { local: LibraryItem; go: (to: string) => void }) {
  const { t, relativeTime } = useI18n();
  const ready = useDriveStatus().data?.state === "ready";
  const link = useDriveLink(local.type, local.id, ready);
  const projectId = local.type === "artifact" ? local.artifact.projectId : null;
  const project = useProject(projectId);
  const { chat } = local;
  const kind = t(entryTypeLabel(local.category));
  const facts: [MessageKey, string][] = [];
  if (local.type === "file") {
    const { size, createdAt } = local.file;
    const from = t(local.origin === "uploaded" ? "files.uploaded" : "files.origin.made");
    facts.push(["files.page.kind", `${kind} · ${formatBytes(size)}`]);
    facts.push(["files.page.added", `${from} · ${relativeTime(createdAt)}`]);
  } else facts.push(["files.page.kind", kind]);
  facts.push(["files.page.shared", t(link.data ? "drive.save.inDrive" : "files.page.onlyYou")]);
  if (!chat) facts.push(["files.page.madeIn", t("files.noChat")]);
  if (local.type === "artifact" && !projectId) facts.push(["files.page.where", t("files.page.noProject")]);
  return (
    <>
      <dl className="ph-item-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{t(label)}</dt>
            <dd className="num">{value}</dd>
          </div>
        ))}
      </dl>
      {chat || projectId ? (
        <div className="ph-sheet-rows">
          {chat ? (
            <OpenRow
              icon={ChatIcon}
              label={t("files.page.madeIn")}
              value={chat.title || t("chat.untitled")}
              onOpen={() => go(`/c/${chat.id}`)}
            />
          ) : null}
          {projectId ? (
            <OpenRow
              icon={FolderSimpleDashedIcon}
              label={t("files.page.where")}
              value={project.data?.project.name ?? null}
              onOpen={() => go(`/projects/${projectId}`)}
            />
          ) : null}
        </div>
      ) : null}
    </>
  );
}

export function LocalMore({
  local,
  made = null,
  versions = null,
  code = null,
  onStep,
  onClose,
}: {
  local: LibraryItem;
  made?: LocalMade | null;
  versions?: LocalVersions | null;
  code?: PanelToggle | null;
  onStep: DriveActions["start"];
  onClose: () => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const theme = useAppliedThemeName();
  const { page, open, lead } = useSheetPages<MorePage>("all");
  const ready = useDriveStatus().data?.state === "ready";
  const link = useDriveLink(local.type, local.id, ready);
  const gives = canGiveFile(probe);
  const choices = made && gives ? exportsOf(made, theme, !insideApp()) : [];
  const plays = made !== null && !insideApp() && Boolean(editableKindViewFor(made.artifact.kind)?.Download);
  const kept = link.data;
  const go = (to: string) => {
    flushSync(onClose);
    void navigate(to);
  };
  return (
    <Sheet
      title={page === "all" ? local.title : t(pageTitles[page])}
      sub={page === "all" ? t(entryTypeLabel(local.category)) : local.title}
      lead={lead ?? <FileTile file={{ category: local.category, local }} />}
      onClose={onClose}
    >
      {(close) => {
        if (page === "versions" && versions) return <VersionRows versions={versions} onDone={close} />;
        if (page === "download" && made)
          return (
            <ExportPage
              file={{ ...made, shownId: made.artifact.id, writing: false }}
              choices={choices}
              onDone={close}
            />
          );
        if (page === "about") return <AboutLocal local={local} go={go} />;
        return (
          <div className="ph-sheet-rows">
            {made?.artifact.kind === "document" && !code?.on ? (
              <>
                <OpenRow
                  icon={ListDashesIcon}
                  label={t("work.document.outline")}
                  acts
                  onOpen={() => {
                    close();
                    askDocument(made.artifact.id, "outline");
                  }}
                />
                <OpenRow
                  icon={MagnifyingGlassIcon}
                  label={t("work.document.find.open")}
                  acts
                  onOpen={() => {
                    close();
                    askDocument(made.artifact.id, "find");
                  }}
                />
              </>
            ) : null}
            {versions && versions.list.length > 1 ? (
              <OpenRow
                icon={ClockCounterClockwiseIcon}
                label={t("files.page.versions")}
                value={<span className="num">{versions.shown}</span>}
                onOpen={() => open("versions")}
              />
            ) : null}
            {code ? (
              <OpenRow
                icon={code.on ? EyeIcon : CodeIcon}
                label={t(code.on ? "phoneScreens.file.seePreview" : "phoneScreens.file.seeCode")}
                acts
                onOpen={() => {
                  close();
                  code.onToggle();
                }}
              />
            ) : null}
            {kept ? (
              <OpenRow
                icon={HardDrivesIcon}
                label={t("phoneScreens.item.openInDrive")}
                line={kept.syncError ? t("drive.save.syncFailed") : null}
                acts
                onOpen={() => go(`/drive/i/${kept.itemId}`)}
              />
            ) : ready && link.isSuccess ? (
              <OpenRow
                icon={HardDrivesIcon}
                label={t("files.saveToDrive")}
                onOpen={() => onStep({ kind: "save", local })}
              />
            ) : null}
            <OpenRow
              icon={FolderSimpleDashedIcon}
              label={t("phoneScreens.drive.toProject")}
              onOpen={() => onStep({ kind: "project", local })}
            />
            {local.type === "file" && gives ? (
              <GiveRow choice={{ id: "original", way: "file", make: () => localOriginal(local) }} onDone={close} />
            ) : null}
            {choices.length > 0 || plays ? (
              <OpenRow icon={DownloadSimpleIcon} label={t("files.download")} onOpen={() => open("download")} />
            ) : null}
            <OpenRow icon={InfoIcon} label={t("drive.item.aboutFile")} onOpen={() => open("about")} />
            {local.type === "artifact" ? (
              <OpenRow
                icon={TrashIcon}
                label={t("files.delete")}
                acts
                danger
                onOpen={() =>
                  onStep({ kind: "delete", local, onGone: () => void navigate(homePath, { replace: true }) })
                }
              />
            ) : null}
          </div>
        );
      }}
    </Sheet>
  );
}
