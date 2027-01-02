import "../../components/move-to-project.css";
import { CheckIcon, FolderSimpleStarIcon, HardDrivesIcon, XIcon } from "@phosphor-icons/react";
import { SearchIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import { useDismiss, usePresence } from "../../components/presence.ts";
import { Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { artifactApi, artifactKeys } from "../work/artifacts/api.ts";
import { projectApi, projectKeys, useProjects } from "../work/projects/api.ts";
import type { LibraryItem } from "./library.ts";

function currentProject(item: LibraryItem): string | null {
  return item.type === "artifact" ? item.artifact.projectId : null;
}

export function MoveToProjectDialog({
  item,
  open,
  onClose,
}: {
  item: LibraryItem;
  open: boolean;
  onClose: () => void;
}) {
  const { t, plural } = useI18n();
  const client = useQueryClient();
  const projects = useProjects();
  const presence = usePresence(open);
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const here = currentProject(item);
  useDismiss(open, panel, onClose);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    search.current?.focus();
    return () => opener?.focus();
  }, [open]);

  const needle = query.trim().toLocaleLowerCase();
  const shown = (projects.data ?? []).filter((project) => project.name.toLocaleLowerCase().includes(needle));

  const move = async () => {
    if (!chosen) return;
    setBusy(true);
    setFailed(false);
    try {
      if (item.type === "artifact") await artifactApi.update(item.id, { projectId: chosen });
      else await projectApi.addFile(chosen, item.id);
      void client.invalidateQueries({ queryKey: artifactKeys.all });
      void client.invalidateQueries({ queryKey: projectKeys.all });
      onClose();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  if (!presence.mounted) return null;
  return (
    <div className="dialog-scrim" data-state={presence.state}>
      <div
        ref={panel}
        className="dialog lib-dialog lib-move"
        data-state={presence.state}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${titleId}-help`}
      >
        <div className="row lib-move-head">
          <div className="lib-move-heading">
            <h2 className="h2" id={titleId}>
              {t("files.move.title", { title: item.title })}
            </h2>
            <p className="sub2" id={`${titleId}-help`}>
              {t("files.move.help")}
            </p>
          </div>
          <button type="button" className="ib" aria-label={t("common.close")} onClick={onClose}>
            <XIcon size={16} />
          </button>
        </div>
        {projects.isLoading ? (
          <Loading />
        ) : (projects.data ?? []).length === 0 ? (
          <div className="lib-move-empty">
            <p className="sub2">{t("files.move.noProjects")}</p>
            <Link className="btn sm" to="/projects" onClick={onClose}>
              <FolderSimpleStarIcon size={14} />
              {t("files.move.createProject")}
            </Link>
          </div>
        ) : (
          <>
            <label className="field lib-move-search">
              <SearchIcon size={16} className="muted" />
              <input
                ref={search}
                type="search"
                value={query}
                placeholder={t("files.move.search")}
                aria-label={t("files.move.search")}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <div className="lib-move-list" role="radiogroup" aria-label={t("files.move.search")}>
              {shown.map((project) => {
                const isHere = project.id === here;
                const selected = project.id === chosen;
                return (
                  <button
                    key={project.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={isHere}
                    className={`lib-move-row${selected ? " on" : ""}`}
                    onClick={() => setChosen(project.id)}
                  >
                    <FolderSimpleStarIcon size={16} className="lib-move-icon" />
                    <span className="lib-move-name">{project.name}</span>
                    <span className="lib-move-count num">
                      {isHere ? t("files.move.current") : plural("files.move.files", project.fileCount)}
                    </span>
                    {selected ? <CheckIcon size={15} className="accent" /> : null}
                  </button>
                );
              })}
              {shown.length === 0 ? <p className="sub2 lib-move-none">{t("files.move.noMatch")}</p> : null}
            </div>
          </>
        )}
        <div className="lib-move-drive">
          <HardDrivesIcon size={16} className="muted" />
          <span>{t("files.move.drive")}</span>
        </div>
        {failed ? (
          <p className="help err" role="alert">
            {t("files.move.failed")}
          </p>
        ) : null}
        <div className="dialog-actions">
          <span className="sp" />
          <button type="button" className="btn g" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className="btn p" disabled={!chosen || busy} onClick={() => void move()}>
            {t("files.move.submit")}
          </button>
        </div>
      </div>
    </div>
  );
}
