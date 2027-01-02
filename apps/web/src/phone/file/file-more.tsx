import { CheckIcon } from "@phosphor-icons/react";
import {
  ArrowSquareOutIcon,
  ClockCounterClockwiseIcon,
  CodeIcon,
  ComposeIcon,
  CopyIcon,
  DownloadSimpleIcon,
  EyeIcon,
  GitDiffIcon,
  TerminalWindowIcon,
} from "../../components/icons.tsx";
import { useRef } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router";
import type { ArtifactSummary } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { canGiveFile, insideApp } from "../../lib/give-file.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useOpenInCode } from "../../screens/work/artifacts/artifact-panel.tsx";
import { kindLabelKey } from "../../screens/work/artifacts/kind.tsx";
import { useMakeDocument } from "../../screens/work/editable/document/make-document-button.tsx";
import { editableKindViewFor } from "../../screens/work/editable/registry.ts";
import { useAppliedThemeName, useCopy } from "../../screens/work/shared/hooks.ts";
import type { PanelFile } from "../../screens/work/shared/panel-place.ts";
import { ChoiceRow, OpenRow } from "../rows.tsx";
import { useSheetPages } from "../sheet-pages.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";
import { ExportPage } from "./export-page.tsx";
import { exportsOf } from "./file-exports.ts";

export type FileMorePage = "all" | "versions" | "export" | "code";

const pageTitles: Record<Exclude<FileMorePage, "all">, MessageKey> = {
  versions: "work.artifact.versions",
  export: "work.editable.export",
  code: "work.artifact.sessionFailed",
};

function VersionsPage({ file, onDone }: { file: PanelFile; onDone: () => void }) {
  const { t, relativeTime } = useI18n();
  const { versions, names, version } = file;
  const latest = versions[0]?.version;
  return (
    <>
      <div className="ph-sheet-rows" role="radiogroup" aria-label={t("work.artifact.versions")}>
        {versions.map((item) => (
          <ChoiceRow
            key={item.version}
            label={names ? names.long(item.version) : t("work.artifact.version", { version: item.version })}
            line={item.version === latest ? t("work.artifact.latest") : relativeTime(item.createdAt)}
            chosen={item.version === version.version}
            onPick={() => {
              file.onPickVersion(item.version);
              onDone();
            }}
          />
        ))}
      </div>
      {names ? <p className="ph-help">{names.footer}</p> : null}
    </>
  );
}

function DocumentRow({
  artifact,
  version,
  onDone,
}: {
  artifact: ArtifactSummary;
  version: number;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const make = useMakeDocument(artifact, version);
  return (
    <OpenRow
      icon={ComposeIcon}
      label={t("work.document.make")}
      line={make.isError ? t("work.document.makeFailed") : make.isPending ? t("phoneScreens.file.making") : null}
      acts
      disabled={make.isPending}
      onOpen={() => make.mutate(undefined, { onSuccess: onDone, onError: () => feel("wrong") })}
    />
  );
}

function CodePage({ code }: { code: ReturnType<typeof useOpenInCode> }) {
  const { t } = useI18n();
  const { copied, copy } = useCopy();
  const { failed, problem, folder } = code;
  if (failed) return <p className="ph-help">{t("common.somethingWrong")}</p>;
  return (
    <>
      {problem ? <p className="ph-help">{t(problem)}</p> : null}
      {folder ? (
        <>
          <p className="ph-help">{t("work.artifact.folderReady")}</p>
          <code className="ph-file-path">{folder}</code>
          <button type="button" className="ph-bt full" onClick={() => copy(folder)}>
            {copied ? (
              <CheckIcon size={20} weight="bold" aria-hidden="true" />
            ) : (
              <CopyIcon size={20} weight="bold" aria-hidden="true" />
            )}
            {copied ? t("common.copied") : t("work.artifact.copyPath")}
          </button>
        </>
      ) : null}
    </>
  );
}

const probe = new File(["#"], "file.txt", { type: "text/plain" });

export function FileMore({
  file,
  first,
  openTo,
  onClose,
}: {
  file: PanelFile;
  first: FileMorePage;
  openTo: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const theme = useAppliedThemeName();
  const { artifact, version, versions, names, changes, code: source } = file;
  const { page, open, lead } = useSheetPages<FileMorePage>(first);
  const code = useOpenInCode(artifact, version.version, file.model);
  const afterwards = useRef<(() => void) | null>(null);
  const entry = editableKindViewFor(artifact.kind);
  const choices = canGiveFile(probe) ? exportsOf(file, theme, !insideApp()) : [];
  return (
    <Sheet
      title={page === "all" ? artifact.title : t(pageTitles[page])}
      sub={page === "all" ? t(kindLabelKey[artifact.kind]) : undefined}
      lead={lead}
      onClose={() => {
        flushSync(onClose);
        afterwards.current?.();
      }}
    >
      {(close) => {
        const goTo = (to: string) => {
          afterwards.current = () => void navigate(to);
          close();
        };
        const startCode = async () => {
          const session = await code.start();
          if (session) return goTo(session);
          feel("wrong");
          open("code");
        };
        if (page === "versions") return <VersionsPage file={file} onDone={close} />;
        if (page === "export") return <ExportPage file={file} choices={choices} onDone={close} />;
        if (page === "code") return <CodePage code={code} />;
        return (
          <div className="ph-sheet-rows">
            {versions.length > 1 ? (
              <OpenRow
                icon={ClockCounterClockwiseIcon}
                label={t("work.artifact.versions")}
                value={names ? names.short(version.version) : t("work.artifact.version", { version: version.version })}
                onOpen={() => open("versions")}
              />
            ) : null}
            {changes ? (
              <OpenRow
                icon={GitDiffIcon}
                label={t(changes.on ? "motion.changes.hide" : "motion.changes.show")}
                acts
                onOpen={() => {
                  changes.onToggle();
                  close();
                }}
              />
            ) : null}
            {source ? (
              <OpenRow
                icon={source.on ? EyeIcon : CodeIcon}
                label={t(source.on ? "phoneScreens.file.seePreview" : "phoneScreens.file.seeCode")}
                acts
                onOpen={() => {
                  source.onToggle();
                  close();
                }}
              />
            ) : null}
            {artifact.kind === "markdown" ? (
              <DocumentRow artifact={artifact} version={version.version} onDone={close} />
            ) : null}
            <OpenRow icon={ArrowSquareOutIcon} label={t("work.panel.openInFiles")} acts onOpen={() => goTo(openTo)} />
            {choices.length > 0 || entry?.Download ? (
              <OpenRow icon={DownloadSimpleIcon} label={t("work.editable.export")} onOpen={() => open("export")} />
            ) : null}
            {entry ? null : (
              <OpenRow
                icon={TerminalWindowIcon}
                label={t("work.artifact.openInCode")}
                line={code.busy ? t("phoneScreens.file.making") : null}
                acts
                disabled={code.busy}
                onOpen={() => void startCode()}
              />
            )}
          </div>
        );
      }}
    </Sheet>
  );
}
