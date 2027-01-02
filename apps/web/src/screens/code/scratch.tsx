import { CheckIcon, CircleNotchIcon, XIcon } from "@phosphor-icons/react";
import {
  DownloadSimpleIcon,
  FileIcon,
  FilmStripIcon,
  FolderDashedIcon,
  FolderPlusIcon,
  TableIcon,
  TrayArrowDownIcon,
} from "../../components/icons.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useId, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import type { CodeSession, FileEntry } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { formatBytes } from "../../components/attachment-refusals.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { keys } from "../../lib/queries.ts";
import { artifactApi, artifactKeys } from "../work/artifacts/api.ts";
import { artifactHref } from "../work/artifacts/artifact-card.tsx";
import { projectApi, projectKeys, useProjects } from "../work/projects/api.ts";
import { codeApi, codeKeys } from "./api.ts";
import { brand } from "@polen/shared/brand";

export const scratchOutputFolder = "output";

export function ScratchChip({ incognito }: { incognito: boolean }) {
  const { t } = useI18n();
  return (
    <span className="chip s code-chip-scratch" data-el="scratch-chip">
      <FolderDashedIcon size={16} />
      <span className="code-ellipsis">{t("code.scratch.chip")}</span>
      {incognito ? <span className="code-chip-scratch-note">{t("code.scratch.chipIncognito")}</span> : null}
    </span>
  );
}

export function useScratchOutput(session: CodeSession | undefined, version: number) {
  const id = session?.id ?? "none";
  return useQuery({
    queryKey: [...codeKeys.files(id, scratchOutputFolder), version],
    queryFn: async () =>
      (await codeApi.files(id, scratchOutputFolder)).entries.filter((entry) => entry.type === "file"),
    enabled: Boolean(session?.scratch && !session.folderMissing),
  });
}

const spreadsheetFileName = /\.(xlsx|xlsm|xls|ods|csv|tsv)$/i;

export function opensAsSpreadsheet(name: string): boolean {
  return spreadsheetFileName.test(name);
}

const videoFileName = /\.(mp4|webm|mov)$/i;
const animatedPictureName = /\.gif$/i;

export function playsInChat(name: string): "video" | "picture" | null {
  if (videoFileName.test(name)) return "video";
  return animatedPictureName.test(name) ? "picture" : null;
}

function OutputMedia({ session, entry }: { session: CodeSession; entry: FileEntry }) {
  const { t } = useI18n();
  const plays = playsInChat(entry.name);
  const [failed, setFailed] = useState(false);
  if (!plays || failed) return null;
  const source = `${codeApi.mediaUrl(session.id, entry.path)}&v=${entry.size ?? 0}`;
  return (
    <div className="code-output-media" data-el="output-media">
      {plays === "video" ? (
        <video
          src={source}
          controls
          playsInline
          preload="metadata"
          aria-label={t("code.scratch.play", { name: entry.name })}
          onError={() => setFailed(true)}
        />
      ) : (
        <img src={source} alt={t("code.scratch.play", { name: entry.name })} onError={() => setFailed(true)} />
      )}
    </div>
  );
}

function useOpenSpreadsheet(session: CodeSession, entry: FileEntry) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  return useMutation({
    mutationFn: async () => {
      const { file } = await codeApi.saveFile(session.id, entry.path);
      return artifactApi.spreadsheetFromFile({ fileId: file.id, conversationId: session.id });
    },
    onSuccess: async ({ artifact }) => {
      await client.invalidateQueries({ queryKey: artifactKeys.all });
      navigate(artifactHref(location.pathname, location.search, artifact.id, 1));
    },
  });
}

function OutputRow({ session, entry, incognito }: { session: CodeSession; entry: FileEntry; incognito: boolean }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: () => codeApi.saveFile(session.id, entry.path),
    onSuccess: () => void client.invalidateQueries({ queryKey: artifactKeys.all }),
  });
  const failure = save.error instanceof ApiError ? save.error.code : save.error ? "unknown" : null;
  const spreadsheet = !incognito && opensAsSpreadsheet(entry.name);
  const open = useOpenSpreadsheet(session, entry);
  return (
    <div className="code-output-row" data-el="output-file">
      <span className="code-output-icon">
        {playsInChat(entry.name) === "video" ? <FilmStripIcon size={16} /> : <FileIcon size={16} />}
      </span>
      <div className="code-output-name">
        <div className="code-ellipsis">{entry.name}</div>
        {failure ? (
          <div className="help err" role="alert">
            {t(`code.error.${failure}` as MessageKey)}
          </div>
        ) : open.isError ? (
          <div className="help err" role="alert">
            {t("code.scratch.openSpreadsheetFailed")}
          </div>
        ) : entry.size !== null ? (
          <div className="faint">{formatBytes(entry.size)}</div>
        ) : null}
      </div>
      <div className="code-output-actions">
        <a
          className="ib"
          href={codeApi.downloadUrl(session.id, entry.path)}
          download={entry.name}
          aria-label={t("code.scratch.download", { name: entry.name })}
          title={t("code.scratch.download", { name: entry.name })}
        >
          <DownloadSimpleIcon size={16} />
        </a>
        {spreadsheet ? (
          <button
            type="button"
            className="btn sm"
            data-el="open-spreadsheet"
            disabled={open.isPending}
            title={t("code.scratch.openSpreadsheetHelp", { name: entry.name })}
            onClick={() => open.mutate()}
          >
            {open.isPending ? <CircleNotchIcon size={15} className="spin" /> : <TableIcon size={15} />}
            {t("code.scratch.openSpreadsheet")}
          </button>
        ) : null}
        {incognito ? null : save.isSuccess ? (
          <span className="tag code-saved" role="status">
            <CheckIcon size={12} />
            {t("code.scratch.saved")}
          </span>
        ) : (
          <button
            type="button"
            className="btn sm"
            data-el="save-to-files"
            disabled={save.isPending}
            onClick={() => save.mutate()}
          >
            <TrayArrowDownIcon size={15} />
            {t("code.scratch.saveToFiles")}
          </button>
        )}
      </div>
    </div>
  );
}

export function ScratchOutputCard({
  session,
  incognito,
  version,
}: {
  session: CodeSession;
  incognito: boolean;
  version: number;
}) {
  const { t } = useI18n();
  const output = useScratchOutput(session, version);
  if (output.isLoading) return null;
  if (output.error) {
    return (
      <div className="card code-output" role="alert" data-el="output-files">
        <div className="row" style={{ gap: 8 }}>
          <span className="faint">{t("code.scratch.listFailed")}</span>
          <button type="button" className="btn sm" onClick={() => void output.refetch()}>
            {t("common.retry")}
          </button>
        </div>
      </div>
    );
  }
  const entries = output.data ?? [];
  if (entries.length === 0) return null;
  return (
    <div className="card code-output" data-el="output-files">
      {entries.map((entry) => (
        <Fragment key={`${entry.path}:${entry.size}`}>
          <OutputMedia session={session} entry={entry} />
          <OutputRow session={session} entry={entry} incognito={incognito} />
        </Fragment>
      ))}
      {incognito ? <p className="faint code-card-note">{t("code.scratch.incognitoNote")}</p> : null}
    </div>
  );
}

export function MoveToProjectDialog({
  session,
  suggestedName,
  onClose,
}: {
  session: CodeSession;
  suggestedName: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const formId = useId();
  const projects = useProjects();
  const cloud = session.runsOn === "cloud";
  const [choice, setChoice] = useState<string>("new");
  const [name, setName] = useState(suggestedName.slice(0, 80).trim());
  const [changingPlace, setChangingPlace] = useState(false);
  const [place, setPlace] = useState(`~/Documents/${brand.slug}/${suggestedName.slice(0, 80).trim()}`);
  const picked = projects.data?.find((project) => project.id === choice) ?? null;
  const folderName = picked ? picked.name : name.trim();
  const move = useMutation({
    mutationFn: async () => {
      const projectId = picked?.id ?? (await projectApi.create({ name: folderName, description: "" })).project.id;
      return codeApi.moveToProject(session.id, {
        projectId,
        name: folderName,
        ...(!cloud && changingPlace && place.trim() ? { path: place.trim() } : {}),
      });
    },
    onSuccess: (result) => {
      client.setQueryData(codeKeys.session(session.id), result.session);
      void client.invalidateQueries({ queryKey: ["code"] });
      void client.invalidateQueries({ queryKey: projectKeys.all });
      void client.invalidateQueries({ queryKey: keys.conversation(session.id) });
      void client.invalidateQueries({ queryKey: ["conversations"] });
      onClose();
    },
  });
  const failure = move.error instanceof ApiError ? move.error.code : move.error ? "unknown" : null;
  const ready = folderName.length > 0 && !move.isPending;

  return (
    <div className="code-scrim" role="presentation" onMouseDown={onClose}>
      <div
        className="code-dialog card code-move-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${formId}-title`}
        data-el="move-dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="row" style={{ marginBottom: 6 }}>
          <span className="code-output-icon code-move-icon">
            <FolderPlusIcon size={16} />
          </span>
          <span className="h2" id={`${formId}-title`}>
            {t("code.scratch.moveTitle")}
          </span>
          <span className="sp" />
          <button type="button" className="ib" aria-label={t("common.close")} onClick={onClose}>
            <XIcon size={16} />
          </button>
        </div>
        <p className="sub2" style={{ marginBottom: 12 }}>
          {t("code.scratch.moveHelp")}
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) move.mutate();
          }}
        >
          <div className="code-move-options" role="radiogroup" aria-label={t("code.scratch.moveTitle")}>
            <label className={`code-move-option${choice === "new" ? " on" : ""}`} data-el="new-project">
              <input
                type="radio"
                name={`${formId}-project`}
                checked={choice === "new"}
                onChange={() => setChoice("new")}
              />
              <span className="code-move-option-body">
                <span className="code-move-option-title">{t("code.scratch.newProject")}</span>
                {choice === "new" ? (
                  <input
                    className="field"
                    aria-label={t("code.scratch.projectName")}
                    value={name}
                    autoFocus
                    maxLength={80}
                    onChange={(event) => {
                      setName(event.target.value);
                      if (!changingPlace) setPlace(`~/Documents/${brand.slug}/${event.target.value.trim()}`);
                    }}
                  />
                ) : null}
              </span>
            </label>
            {(projects.data ?? []).map((project) => (
              <label key={project.id} className={`code-move-option${choice === project.id ? " on" : ""}`}>
                <input
                  type="radio"
                  name={`${formId}-project`}
                  checked={choice === project.id}
                  onChange={() => setChoice(project.id)}
                />
                <span className="code-move-option-body">
                  <span className="code-move-option-title">{project.name}</span>
                </span>
              </label>
            ))}
          </div>
          {cloud ? (
            <p className="help">{t("code.scratch.whereCloud")}</p>
          ) : changingPlace ? (
            <div style={{ marginTop: 10 }}>
              <label className="lbl" htmlFor={`${formId}-place`}>
                {t("code.scratch.placeLabel")}
              </label>
              <input
                id={`${formId}-place`}
                className="field mono"
                style={{ width: "100%" }}
                value={place}
                spellCheck={false}
                onChange={(event) => setPlace(event.target.value)}
              />
            </div>
          ) : (
            <p className="help row code-move-place" data-el="where">
              <span className="code-ellipsis">
                {t("code.scratch.whereComputer", { path: `~/Documents/${brand.slug}/${folderName}` })}
              </span>
              <button type="button" className="btn g sm" onClick={() => setChangingPlace(true)}>
                {t("code.scratch.changePlace")}
              </button>
            </p>
          )}
          {failure ? (
            <p className="help err" role="alert">
              {t(`code.error.${failure}` as MessageKey)}
            </p>
          ) : null}
          <div className="row" style={{ justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="btn p" disabled={!ready} data-el="move-confirm">
              {move.isPending ? t("code.scratch.moving") : t("code.scratch.move")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
