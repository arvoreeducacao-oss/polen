import { CircleNotchIcon } from "@phosphor-icons/react";
import { CheckCircleIcon, UploadSimpleIcon, WarningCircleIcon } from "../../../components/icons.tsx";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { SkillImportProblem, type ImportSkillsResult } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApiError } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { personalizeApi, personalizeKeys, useSkillChange } from "../api.ts";
import { SkillDialog } from "./skill-dialog.tsx";

type Tab = "zip" | "folder" | "url" | "claude";

const knownErrors = new Set([
  "too_large",
  "unreadable",
  "no_skill",
  "not_a_folder",
  "unreachable",
  "url_invalid",
  "url_insecure",
  "url_private",
  "folders_unavailable",
  "company_blocked",
]);

async function importSkillFiles(files: File[]): Promise<ImportSkillsResult> {
  if (files.length === 1 && files[0]) return personalizeApi.importSkillZip(files[0]);
  const merged: ImportSkillsResult = { skills: [], skipped: [] };
  for (const file of files) {
    try {
      const outcome = await personalizeApi.importSkillZip(file);
      merged.skills.push(...outcome.skills);
      merged.skipped.push(...outcome.skipped);
    } catch (error) {
      const problem = SkillImportProblem.safeParse(error instanceof ApiError ? error.code : null);
      if (!problem.success) throw error;
      merged.skipped.push({ path: file.name, problem: problem.data });
    }
  }
  return merged;
}

function ResultNote({ result }: { result: ImportSkillsResult }) {
  const { t, plural } = useI18n();
  return (
    <div className="help" role="status" style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
      {result.skills.length > 0 ? (
        <span className="row" style={{ gap: 6 }}>
          <CheckCircleIcon size={14} className="accent" />
          {plural("skills.imported", result.skills.length, {
            names: result.skills.map((skill) => skill.name).join(", "),
          })}
        </span>
      ) : null}
      {result.skipped.map((item) => (
        <span key={item.path} className="row err" style={{ gap: 6, color: "var(--del-ink)" }}>
          <WarningCircleIcon size={14} />
          {t(`skills.problem.${item.problem}` as MessageKey, { path: item.path })}
        </span>
      ))}
    </div>
  );
}

function ClaudeList({ onImported }: { onImported: (id: string | null) => void }) {
  const { t } = useI18n();
  const local = useQuery({ queryKey: personalizeKeys.localSkills, queryFn: personalizeApi.localSkills });
  const importOne = useSkillChange((path: string) => personalizeApi.importSkillFolder(path));
  if (local.isLoading)
    return (
      <div className="row muted" style={{ gap: 8, fontSize: 13 }}>
        <CircleNotchIcon size={14} className="spin" />
        {t("common.loading")}
      </div>
    );
  if (local.error) return <p className="help err">{t("common.somethingWrong")}</p>;
  const skills = local.data?.skills ?? [];
  if (skills.length === 0)
    return (
      <p className="faint" style={{ fontSize: 13 }}>
        {t("skills.claudeEmpty")}
      </p>
    );
  return (
    <div className="card list" style={{ maxHeight: 280, overflowY: "auto", overscrollBehaviorY: "none" }}>
      {skills.map((skill) => (
        <div key={skill.path} className="li">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="tt mono" style={{ fontSize: 13 }}>
              {skill.name}
            </div>
            <div className="dd" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {skill.description}
            </div>
          </div>
          {skill.imported ? (
            <span className="tag">{t("skills.alreadyImported")}</span>
          ) : (
            <button
              className="btn sm"
              disabled={importOne.isPending}
              onClick={() =>
                importOne.mutate(skill.path, { onSuccess: (result) => onImported(result.skills[0]?.id ?? null) })
              }
            >
              {t("skills.import")}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

type ImportSkillProps = {
  canReadFolders: boolean;
  onClose: () => void;
  onImported: (id: string | null) => void;
};

export function ImportSkillForm({ canReadFolders, onClose, onImported }: ImportSkillProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("zip");
  const [path, setPath] = useState("");
  const [url, setUrl] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [result, setResult] = useState<ImportSkillsResult | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const run = useSkillChange((action: () => Promise<ImportSkillsResult>) => action());

  const submit = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    setResult(null);
    const action =
      tab === "zip" && files.length > 0
        ? () => importSkillFiles(files)
        : tab === "folder" && path.trim()
          ? () => personalizeApi.importSkillFolder(path.trim())
          : tab === "url" && url.trim()
            ? () => personalizeApi.importSkillUrl(url.trim())
            : null;
    if (!action) return;
    run.mutate(action, {
      onSuccess: (outcome) => {
        setResult(outcome);
        if (outcome.skills.length > 0 && outcome.skipped.length === 0) onImported(outcome.skills[0]?.id ?? null);
      },
    });
  };

  const tabs: { id: Tab; label: MessageKey; visible: boolean }[] = [
    { id: "zip", label: "skills.tabZip", visible: true },
    { id: "folder", label: "skills.tabFolder", visible: canReadFolders },
    { id: "url", label: "skills.tabUrl", visible: true },
    { id: "claude", label: "skills.tabClaude", visible: canReadFolders },
  ];
  const errorCode = run.error instanceof ApiError ? run.error.code : null;
  const ready =
    (tab === "zip" && files.length > 0) || (tab === "folder" && path.trim()) || (tab === "url" && url.trim());

  return (
    <>
      <div className="seg" role="tablist" style={{ marginBottom: 14, flexWrap: "wrap" }}>
        {tabs
          .filter((item) => item.visible)
          .map((item) => (
            <button
              key={item.id}
              role="tab"
              aria-selected={tab === item.id}
              className={tab === item.id ? "on" : ""}
              onClick={() => {
                setTab(item.id);
                setResult(null);
                run.reset();
              }}
            >
              {t(item.label)}
            </button>
          ))}
      </div>
      {tab === "claude" ? (
        <ClaudeList onImported={onImported} />
      ) : (
        <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {tab === "zip" ? (
            <div>
              <input
                ref={fileInput}
                type="file"
                accept=".skill,.zip,application/zip"
                multiple
                className="sr-only"
                aria-label={t("skills.tabZip")}
                aria-describedby="skill-file-help"
                onChange={(event) => {
                  setFiles(Array.from(event.target.files ?? []));
                  setResult(null);
                  run.reset();
                }}
              />
              <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
                <UploadSimpleIcon size={14} />
                {files.length === 0
                  ? t("skills.chooseZip")
                  : files.length === 1
                    ? files[0]?.name
                    : t("skills.filesPicked", { count: files.length })}
              </button>
              <div className="help" id="skill-file-help">
                {t("skills.fileHelp")}
              </div>
            </div>
          ) : tab === "folder" ? (
            <div>
              <label className="lbl" htmlFor="skill-folder">
                {t("skills.folderPath")}
              </label>
              <div className="field mono">
                <input
                  id="skill-folder"
                  spellCheck={false}
                  placeholder="~/skills/renewal-email"
                  value={path}
                  onChange={(event) => setPath(event.target.value)}
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="lbl" htmlFor="skill-url">
                {t("skills.url")}
              </label>
              <div className="field mono">
                <input
                  id="skill-url"
                  inputMode="url"
                  spellCheck={false}
                  placeholder="https://github.com/northwind/skills/tree/main/renewal-email"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                />
              </div>
              <div className="help">{t("skills.urlHelp")}</div>
            </div>
          )}
          {run.isError ? (
            <div className="help err" role="alert">
              <WarningCircleIcon size={14} />
              {t(
                (errorCode && knownErrors.has(errorCode)
                  ? `skills.error.${errorCode}`
                  : "prefs.saveFailed") as MessageKey,
              )}
            </div>
          ) : null}
          {result ? <ResultNote result={result} /> : null}
          <div className="dialog-actions">
            <span className="sp" />
            <button type="button" className="btn" onClick={onClose}>
              {t("common.close")}
            </button>
            <button type="submit" className="btn p" disabled={!ready || run.isPending}>
              {run.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
              {t("skills.import")}
            </button>
          </div>
        </form>
      )}
      {tab === "claude" ? (
        <div className="dialog-actions">
          <span className="sp" />
          <button type="button" className="btn" onClick={onClose}>
            {t("common.close")}
          </button>
        </div>
      ) : null}
    </>
  );
}

export function ImportSkillDialog(props: ImportSkillProps) {
  const { t } = useI18n();
  return (
    <SkillDialog title={t("skills.importTitle")} help={t("skills.importHelp")} onClose={props.onClose}>
      <ImportSkillForm {...props} />
    </SkillDialog>
  );
}
