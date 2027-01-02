import { PlusIcon, XIcon } from "@phosphor-icons/react";
import { FilesIcon } from "../../components/icons.tsx";
import { createElement, useRef } from "react";
import type { ProjectFile } from "@polen/shared";
import { formatBytes } from "../../components/composer.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import type { ProjectDetail } from "../../screens/work/projects/api.ts";
import { fileIconOf, useProjectFiles } from "../../screens/work/projects/project-changes.ts";
import { contextPercent } from "../../screens/work/projects/project-context.ts";
import { PhoneRoom, RoomButton } from "../room.tsx";
import { useKeptScroll } from "../scroller.ts";
import { PhoneBlank } from "../states.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { projectPath } from "./paths.ts";
import { ProjectNotReady, useProjectHere } from "./project-here.tsx";
import "./projects.css";

function FileRow({ file, onRemove }: { file: ProjectFile; onRemove: () => void }) {
  const { t, plural } = useI18n();
  const unread = file.status === "unreadable";
  return (
    <li className="ph-led">
      <div className="ph-item">
        <span className="ph-tile" aria-hidden="true">
          {createElement(fileIconOf(file.name), { size: 20, weight: "fill" })}
        </span>
        <span className="ph-grow">
          <span className="ph-item-title ph-cut">{file.name}</span>
          <span className={unread ? "ph-item-line ph-project-unread" : "ph-item-line"}>
            {unread
              ? `${t("work.project.unreadable")}. ${t("work.project.unreadableHelp")}`
              : file.pages
                ? plural("work.project.pages", file.pages)
                : formatBytes(file.size)}
          </span>
        </span>
        <button
          type="button"
          className="ph-hit ph-project-remove"
          aria-label={t("work.project.removeFile", { name: file.name })}
          onClick={onRemove}
        >
          <XIcon size={18} weight="bold" aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

function FilesRoom({ detail }: { detail: ProjectDetail }) {
  const { t, plural } = useI18n();
  const { project, files, context } = detail;
  const { adding, failed, add, remove, putBack } = useProjectFiles(project.id);
  const input = useRef<HTMLInputElement>(null);
  useKeptScroll(`project-files:${project.id}`, true);
  const choose = () => {
    feel("tap");
    input.current?.click();
  };
  const wrong = () => {
    feel("wrong");
    showToast({ text: t("chat.archiveFailed") });
  };
  const takeOut = async (file: ProjectFile) => {
    try {
      await remove(file);
      feel("done");
      showToast({
        text: t("phoneScreens.projects.fileRemoved", { name: file.name }),
        action: { label: t("phoneScreens.undo"), run: () => void putBack(file).catch(wrong) },
      });
    } catch {
      wrong();
    }
  };
  const empty = files.length === 0 && adding.length === 0;
  const percent = contextPercent(context.tokens, context.windowTokens);
  return (
    <PhoneRoom
      parent={projectPath(project.id)}
      actions={
        <RoomButton label={t("work.project.addFiles")} onClick={choose}>
          <PlusIcon size={22} weight="bold" aria-hidden="true" />
        </RoomButton>
      }
    >
      <h1 className="ph-room-name">{t("work.project.files")}</h1>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          if (event.target.files?.length) void add(event.target.files);
          event.target.value = "";
        }}
      />
      {files.length > 0 ? (
        <p className="ph-room-line">
          {t("work.project.filesMeta", {
            files: plural("work.project.filesCount", files.length),
            percent: `${percent}%`,
          })}
        </p>
      ) : null}
      {failed ? (
        <p className="ph-error" role="alert">
          {t("work.project.addFailed")} {failed}
        </p>
      ) : null}
      {empty ? (
        <PhoneBlank
          icon={<FilesIcon size={30} weight="bold" />}
          title={t("work.project.filesCount_zero")}
          text={t("work.project.filesEmpty")}
        >
          <button type="button" className="ph-bt go" onClick={choose}>
            {t("work.project.addFiles")}
          </button>
        </PhoneBlank>
      ) : (
        <ul className="ph-project-list">
          {files.map((file) => (
            <FileRow key={file.fileId} file={file} onRemove={() => void takeOut(file)} />
          ))}
          {adding.map((name) => (
            <li key={name} className="ph-led">
              <div className="ph-item" role="status">
                <span className="ph-tile" aria-hidden="true">
                  <span className="ph-spin" />
                </span>
                <span className="ph-grow">
                  <span className="ph-item-title ph-cut">{name}</span>
                  <span className="ph-item-line">{t("work.project.adding")}</span>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && !context.inPrompt ? <p className="ph-help">{t("work.project.tooLarge")}</p> : null}
    </PhoneRoom>
  );
}

export function PhoneProjectFilesScreen() {
  const query = useProjectHere();
  return query.data ? <FilesRoom key={query.data.project.id} detail={query.data} /> : <ProjectNotReady query={query} />;
}
