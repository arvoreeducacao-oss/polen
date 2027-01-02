import "./move-to-project.css";
import { CheckIcon, FolderSimplePlusIcon, FolderSimpleStarIcon, XIcon } from "@phosphor-icons/react";
import { SearchIcon } from "./icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import type { Conversation } from "@polen/shared";
import { api } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { keys } from "../lib/queries.ts";
import { projectApi, projectKeys, useProjects } from "../screens/work/projects/api.ts";
import { useDismiss, usePresence } from "./presence.ts";
import { Loading } from "./states.tsx";

export type MovableConversation = Pick<Conversation, "id" | "title" | "kind" | "projectId"> & { incognito?: boolean };

export function canMoveToProject(conversation: Pick<MovableConversation, "kind" | "incognito">): boolean {
  return conversation.kind === "chat" && !conversation.incognito;
}

export function projectsMatching<T extends { name: string }>(projects: T[], query: string): T[] {
  const needle = query.trim().toLocaleLowerCase();
  return projects.filter((project) => project.name.toLocaleLowerCase().includes(needle));
}

export function newProjectName(query: string, title: string): string {
  return (query.trim() || title.trim()).slice(0, 80).trim();
}

export type ProjectTarget = { kind: "project"; id: string } | { kind: "new"; name: string } | { kind: "none" };

export function useMoveToProject(conversationId: string, onMoved: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (target: ProjectTarget) => {
      if (target.kind !== "new") {
        await api.updateConversation(conversationId, { projectId: target.kind === "project" ? target.id : null });
        return;
      }
      const created = (await projectApi.create({ name: target.name, description: "" })).project.id;
      try {
        await api.updateConversation(conversationId, { projectId: created });
      } catch (error) {
        await projectApi.remove(created).catch(() => undefined);
        throw error;
      }
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["conversations"] });
      void client.invalidateQueries({ queryKey: keys.conversation(conversationId) });
      void client.invalidateQueries({ queryKey: projectKeys.all });
      onMoved();
    },
  });
}

export function ConversationProjectDialog({
  conversation,
  onClose,
}: {
  conversation: MovableConversation;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const projects = useProjects();
  const presence = usePresence(true);
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [name, setName] = useState("");
  useDismiss(true, panel, onClose);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    search.current?.focus();
    return () => opener?.focus();
  }, []);

  const move = useMoveToProject(conversation.id, onClose);

  const shown = projectsMatching(projects.data ?? [], query);
  const creating = chosen === "new";
  const target: ProjectTarget | null = creating
    ? name.trim()
      ? { kind: "new", name: name.trim() }
      : null
    : chosen
      ? { kind: "project", id: chosen }
      : null;
  const title = conversation.title || t("chat.untitled");

  if (!presence.mounted) return null;
  return (
    <div className="dialog-scrim" data-state={presence.state}>
      <div
        ref={panel}
        className="dialog lib-move-dialog"
        data-state={presence.state}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${titleId}-subject`}
      >
        <div className="row lib-move-head">
          <div className="lib-move-heading">
            <h2 className="h2" id={titleId}>
              {t("chat.menu.moveToProject")}
            </h2>
            <p className="sub2 lib-move-subject" id={`${titleId}-subject`} title={title}>
              {title}
            </p>
          </div>
          <button type="button" className="ib" aria-label={t("common.close")} onClick={onClose}>
            <XIcon size={16} />
          </button>
        </div>
        <label className="field lib-move-search">
          <SearchIcon size={16} className="muted" />
          <input
            ref={search}
            type="search"
            value={query}
            placeholder={t("chat.move.search")}
            aria-label={t("chat.move.search")}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        {projects.isLoading ? (
          <Loading />
        ) : projects.isError ? (
          <p className="help err" role="alert">
            {t("chat.move.loadFailed")}
          </p>
        ) : (
          <div className="lib-move-list" role="radiogroup" aria-label={t("chat.move.search")}>
            <button
              type="button"
              role="radio"
              aria-checked={creating}
              className={`lib-move-row${creating ? " on" : ""}`}
              onClick={() => {
                setChosen("new");
                setName(newProjectName(query, conversation.title));
              }}
            >
              <FolderSimplePlusIcon size={16} className="lib-move-icon" />
              <span className="lib-move-name">{t("chat.move.newProject")}</span>
              {creating ? <CheckIcon size={15} className="accent" /> : null}
            </button>
            {creating ? (
              <input
                className="field lib-move-new"
                aria-label={t("chat.move.projectName")}
                value={name}
                autoFocus
                maxLength={80}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && target) {
                    event.preventDefault();
                    move.mutate(target);
                  }
                }}
              />
            ) : null}
            {shown.map((project) => {
              const isHere = project.id === conversation.projectId;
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
                  {isHere ? <span className="lib-move-count">{t("chat.move.current")}</span> : null}
                  {selected ? <CheckIcon size={15} className="accent" /> : null}
                </button>
              );
            })}
            {shown.length === 0 && query.trim() ? <p className="sub2 lib-move-none">{t("chat.move.noMatch")}</p> : null}
          </div>
        )}
        {move.isError ? (
          <p className="help err" role="alert">
            {t("chat.move.failed")}
          </p>
        ) : null}
        <div className="dialog-actions">
          {conversation.projectId ? (
            <button
              type="button"
              className="btn g"
              disabled={move.isPending}
              onClick={() => move.mutate({ kind: "none" })}
            >
              {t("chat.move.remove")}
            </button>
          ) : null}
          <span className="sp" />
          <button type="button" className="btn g" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="btn p"
            disabled={!target || move.isPending}
            onClick={() => target && move.mutate(target)}
          >
            {t("chat.move.submit")}
          </button>
        </div>
      </div>
    </div>
  );
}
