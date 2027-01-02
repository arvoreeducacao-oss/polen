import { FolderSimpleMinusIcon, GitBranchIcon } from "@phosphor-icons/react";
import { FolderIcon } from "../../components/icons.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { CodeFolder, ProjectFolder } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { codeApi, codeKeys } from "./api.ts";
import { useSessionPlace } from "./capabilities.ts";
import "./code.css";
import { FolderPanel, type useFolderWork } from "./folder-attach.tsx";
import { FolderDialog } from "./folder-dialog.tsx";
import { useDismiss } from "./menu.tsx";

export function useProjectFolder(projectId: string | undefined) {
  const place = useSessionPlace();
  return useQuery({
    queryKey: codeKeys.projectFolder(projectId ?? "none"),
    queryFn: async () => (await codeApi.projectFolder(projectId ?? "")).folder,
    enabled: Boolean(projectId) && place !== null,
  });
}

export function projectStartFolder(folder: ProjectFolder | null | undefined): CodeFolder | null {
  if (!folder || folder.missing || !folder.startsChats) return null;
  return { path: folder.path, name: folder.name, isGit: folder.isGit, branch: folder.branch, lastUsedAt: "" };
}

export function useStartFolder(work: ReturnType<typeof useFolderWork>, startFolder: CodeFolder | null): void {
  const presetPath = startFolder?.path ?? null;
  const preset = useRef<string | null>(null);
  useEffect(() => {
    if (preset.current === presetPath) return;
    const previous = preset.current;
    preset.current = presetPath;
    if (startFolder) work.pick(startFolder);
    else if (previous && work.folder?.path === previous) work.clear();
  }, [presetPath, startFolder, work]);
}

export function useProjectFolderChange(projectId: string) {
  const client = useQueryClient();
  const folder = useProjectFolder(projectId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = async (action: () => Promise<ProjectFolder | null>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      client.setQueryData(codeKeys.projectFolder(projectId), await action());
      return true;
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.code : "unknown");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const link = (folderPath: string) =>
    change(async () => {
      const result = await codeApi.linkProjectFolder(projectId, {
        folderPath,
        startsChats: folder.data?.startsChats ?? true,
      });
      void client.invalidateQueries({ queryKey: codeKeys.folders });
      return result.folder;
    });
  const toggle = (startsChats: boolean) =>
    change(async () => (await codeApi.updateProjectFolder(projectId, { startsChats })).folder);
  const unlink = () =>
    change(async () => {
      await codeApi.unlinkProjectFolder(projectId);
      return null;
    });

  return { folder, busy, error, link, toggle, unlink };
}

function FolderPicker({
  label,
  primary,
  disabled,
  onPick,
}: {
  label: string;
  primary: boolean;
  disabled: boolean;
  onPick: (path: string) => void;
}) {
  const place = useSessionPlace();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState(false);
  const root = useDismiss(open, () => setOpen(false));
  if (!place) return null;
  return (
    <div ref={root} className="code-project-folder-picker">
      <button
        type="button"
        className={`btn sm ${primary ? "p" : "g"}`}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
      {open ? (
        <FolderPanel
          place={place}
          side="bottom"
          anchor={root}
          className="code-project-folder-panel"
          title={label}
          onPick={(folder) => {
            setOpen(false);
            onPick(folder.path);
          }}
          onAddFolder={() => {
            setOpen(false);
            setDialog(true);
          }}
        />
      ) : null}
      {dialog ? (
        <FolderDialog
          cloud={place === "cloud"}
          onClose={() => setDialog(false)}
          onAdded={(folder) => {
            setDialog(false);
            onPick(folder.path);
          }}
        />
      ) : null}
    </div>
  );
}

export function ProjectFolderCard({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const place = useSessionPlace();
  const { folder, busy, error, link, toggle, unlink } = useProjectFolderChange(projectId);

  if (!place) return null;

  const data = folder.data;
  const location = data ? (data.branch ? `${data.path} · ${data.branch}` : data.path) : "";

  return (
    <section
      className="card project-card code-project-folder"
      aria-labelledby="project-folder"
      data-el="project-folder"
    >
      <div className="row">
        <h2 className="h2 project-card-title" id="project-folder">
          {t("code.project.folder")}
        </h2>
        <span className="sp" />
        {data ? (
          <FolderPicker
            label={t("code.project.change")}
            primary={false}
            disabled={busy}
            onPick={(path) => void link(path)}
          />
        ) : null}
      </div>
      {folder.isLoading ? (
        <p className="faint project-empty" role="status">
          {t("common.loading")}
        </p>
      ) : folder.error ? (
        <div className="row code-project-folder-state" role="alert">
          <span className="faint">{t("code.project.failed")}</span>
          <span className="sp" />
          <button type="button" className="btn sm" onClick={() => void folder.refetch()}>
            {t("common.retry")}
          </button>
        </div>
      ) : !data ? (
        <>
          <p className="faint project-empty">{t("code.project.emptyHelp")}</p>
          <div className="code-project-folder-link">
            <FolderPicker label={t("code.project.link")} primary disabled={busy} onPick={(path) => void link(path)} />
          </div>
        </>
      ) : (
        <>
          <div className={`row code-project-folder-row${data.missing ? " missing" : ""}`} title={data.path}>
            <span className="code-project-folder-icon" aria-hidden="true">
              {data.missing ? (
                <FolderSimpleMinusIcon size={16} />
              ) : data.isGit ? (
                <GitBranchIcon size={16} />
              ) : (
                <FolderIcon size={16} />
              )}
            </span>
            <span className="code-folder-row-text">
              <span className="code-ellipsis">{data.name}</span>
              <span className="mono faint code-ellipsis code-folder-row-path">
                {data.missing ? t("code.project.missing", { path: data.path }) : location}
              </span>
            </span>
          </div>
          <div className="row code-project-folder-toggle">
            <span id="project-folder-starts">{t("code.project.startsChats")}</span>
            <span className="sp" />
            <button
              type="button"
              className="tog"
              role="switch"
              aria-checked={data.startsChats}
              aria-labelledby="project-folder-starts"
              disabled={busy}
              onClick={() => void toggle(!data.startsChats)}
            />
          </div>
          <div className="row code-project-folder-foot">
            <span className="faint">{t("code.project.startsChatsHelp")}</span>
            <span className="sp" />
            <button type="button" className="btn g sm" disabled={busy} onClick={() => void unlink()}>
              {t("code.project.unlink")}
            </button>
          </div>
        </>
      )}
      {error ? (
        <p className="help err" role="alert">
          {t(`code.error.${error}` as MessageKey)}
        </p>
      ) : null}
    </section>
  );
}
