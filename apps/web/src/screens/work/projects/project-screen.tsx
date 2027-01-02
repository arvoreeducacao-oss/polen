import {
  CircleNotchIcon,
  DotsThreeIcon,
  FolderSimpleDashedIcon,
  PlusIcon,
  PushPinIcon,
  UsersIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { FolderIcon, ProjectsIcon } from "../../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { ModelOption, ModelSelection, Project, ProjectChat, UpdateProjectBody } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { Composer, formatBytes, type ComposerSubmit } from "../../../components/composer.tsx";
import { ConversationMenu, ConversationRename } from "../../../components/conversation-menu.tsx";
import { ConversationProjectDialog } from "../../../components/conversation-project-dialog.tsx";
import { defaultSelection, type PickerValue } from "../../../components/model-picker.tsx";
import { menuPointOf, type MenuPoint } from "../../../components/pointer-menu.tsx";
import { EmptyState, ErrorState, Loading } from "../../../components/states.tsx";
import { ApiError, api } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { keys, useModels } from "../../../lib/queries.ts";
import { codeApi, codeKeys } from "../../code/api.ts";
import { useConversationFolders } from "../../code/conversation-folders.ts";
import { FolderPill, FolderPlusMenu, placeOfFolder, useFolderWork, WhoWorksPicker } from "../../code/folder-attach.tsx";
import { FolderDialog } from "../../code/folder-dialog.tsx";
import { useSessionPlace } from "../../code/capabilities.ts";
import { ProjectFolderCard, projectStartFolder, useProjectFolder, useStartFolder } from "../../code/project-folder.tsx";
import { usePopover } from "../shared/hooks.ts";
import { projectKeys, useProject, type ProjectDetail } from "./api.ts";
import { fileIconOf, useProjectFiles, useSaveProject } from "./project-changes.ts";
import { contextPercent } from "./project-context.ts";
import { ProjectMenu, ProjectRename } from "./project-menu.tsx";
import { ProjectConnectors, ProjectMemory } from "./project-scope.tsx";
import { Floating } from "../../../components/floating.tsx";
import { SelectMenu } from "../../../components/select-menu.tsx";

function selectionKey(selection: ModelSelection | null): string {
  return selection ? `${selection.connectionId}::${selection.modelId}` : "";
}

function parseSelection(value: string): ModelSelection | null {
  const [connectionId, modelId] = value.split("::");
  return connectionId && modelId ? { connectionId, modelId } : null;
}

function ModelSelect({
  id,
  value,
  options,
  emptyLabel,
  connectionLabels,
  onChange,
}: {
  id: string;
  value: ModelSelection | null;
  options: ModelOption[];
  emptyLabel: string;
  connectionLabels: Map<string, string>;
  onChange: (value: ModelSelection | null) => void;
}) {
  const groups = useMemo(() => {
    const map = new Map<string, ModelOption[]>();
    for (const option of options) map.set(option.connectionId, [...(map.get(option.connectionId) ?? []), option]);
    return [...map.entries()];
  }, [options]);
  return (
    <SelectMenu
      id={id}
      className="field project-select"
      value={selectionKey(value)}
      groups={[
        { options: [{ value: "", label: emptyLabel }] },
        ...groups.map(([connectionId, models]) => ({
          label: connectionLabels.get(connectionId) ?? connectionId,
          options: models.map((model) => ({ value: selectionKey(model), label: model.label })),
        })),
      ]}
      onChange={(next) => onChange(parseSelection(next))}
    />
  );
}

function InstructionsCard({ project, onSave }: { project: Project; onSave: (text: string) => Promise<void> }) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(project.instructions);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await onSave(draft);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card project-card" aria-labelledby="project-instructions">
      <div className="row">
        <h2 className="h2 project-card-title" id="project-instructions">
          {t("work.project.instructions")}
        </h2>
        <span className="sp" />
        {editing ? null : (
          <button
            className="btn g sm"
            onClick={() => {
              setDraft(project.instructions);
              setEditing(true);
            }}
          >
            {t("common.edit")}
          </button>
        )}
      </div>
      {editing ? (
        <>
          <textarea
            className="work-textarea"
            rows={7}
            autoFocus
            value={draft}
            maxLength={20000}
            placeholder={t("work.project.instructionsPlaceholder")}
            aria-label={t("work.project.instructions")}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="row" style={{ justifyContent: "flex-end", gap: 6, marginTop: 8 }}>
            <button className="btn g sm" onClick={() => setEditing(false)}>
              {t("common.cancel")}
            </button>
            <button className="btn p sm" onClick={() => void save()} disabled={busy}>
              {t("common.save")}
            </button>
          </div>
        </>
      ) : (
        <p className={`project-instructions${project.instructions.trim() ? "" : " faint"}`}>
          {project.instructions.trim() || t("work.project.instructionsEmpty")}
        </p>
      )}
    </section>
  );
}

function FilesCard({ detail }: { detail: ProjectDetail }) {
  const { t, plural } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const { adding, failed, add, remove } = useProjectFiles(detail.project.id);
  const percent = contextPercent(detail.context.tokens, detail.context.windowTokens);

  return (
    <section className="card project-card" aria-labelledby="project-files">
      <div className="row" style={{ gap: 6 }}>
        <h2 className="h2 project-card-title" id="project-files">
          {t("work.project.files")}
        </h2>
        {detail.files.length > 0 ? (
          <span className="faint" style={{ fontSize: 12 }}>
            {t("work.project.filesMeta", {
              files: plural("work.project.filesCount", detail.files.length),
              percent: `${percent}%`,
            })}
          </span>
        ) : null}
        <span className="sp" />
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
        <button
          className="ib"
          style={{ width: 28, height: 28 }}
          aria-label={t("work.project.addFiles")}
          title={t("work.project.addFiles")}
          onClick={() => input.current?.click()}
        >
          <PlusIcon size={16} />
        </button>
      </div>
      {detail.files.length === 0 && adding.length === 0 ? (
        <p className="sub2 project-empty">{t("work.project.filesEmpty")}</p>
      ) : null}
      <ul className="project-files">
        {detail.files.map((file) => (
          <li key={file.fileId} className="project-file">
            {createElement(fileIconOf(file.name), { size: 17, className: "muted" })}
            <span className="project-file-name" title={file.name}>
              {file.name}
            </span>
            {file.status === "unreadable" ? (
              <span className="tag warn" title={t("work.project.unreadableHelp")}>
                <WarningCircleIcon size={12} />
                {t("work.project.unreadable")}
              </span>
            ) : (
              <span className="faint project-file-size">
                {file.pages ? plural("work.project.pages", file.pages) : formatBytes(file.size)}
              </span>
            )}
            <button
              className="ib project-file-remove"
              aria-label={t("work.project.removeFile", { name: file.name })}
              onClick={() => void remove(file)}
            >
              <XIcon size={13} />
            </button>
          </li>
        ))}
        {adding.map((name) => (
          <li key={name} className="project-file muted">
            <CircleNotchIcon size={16} className="spin" />
            <span className="project-file-name">{name}</span>
            <span className="faint project-file-size">{t("work.project.adding")}</span>
          </li>
        ))}
      </ul>
      {failed ? (
        <p className="help err" role="alert">
          {t("work.project.addFailed")} {failed}
        </p>
      ) : null}
      {detail.files.length > 0 && !detail.context.inPrompt ? (
        <p className="help">{t("work.project.tooLarge")}</p>
      ) : null}
    </section>
  );
}

function DefaultsCard({ project, onSave }: { project: Project; onSave: (patch: UpdateProjectBody) => Promise<void> }) {
  const { t } = useI18n();
  const models = useModels();
  const options = models.data?.models ?? [];
  const connectionLabels = useMemo(
    () => new Map((models.data?.connections ?? []).map((connection) => [connection.id, connection.label])),
    [models.data],
  );
  const fallbackOptions = options.filter((option) => option.connectionId !== project.model?.connectionId);
  return (
    <section className="card project-card" aria-labelledby="project-defaults">
      <h2 className="h2 project-card-title" id="project-defaults">
        {t("work.project.defaults")}
      </h2>
      <div className="project-default">
        <label className="muted" htmlFor="project-model">
          {t("work.project.model")}
        </label>
        <ModelSelect
          id="project-model"
          value={project.model}
          options={options}
          emptyLabel={t("work.project.useDefault")}
          connectionLabels={connectionLabels}
          onChange={(model) => void onSave({ model })}
        />
      </div>
      <div className="project-default">
        <label className="muted" htmlFor="project-fallback" title={t("work.project.fallbackHelp")}>
          {t("work.project.fallback")}
        </label>
        <ModelSelect
          id="project-fallback"
          value={project.fallback}
          options={fallbackOptions}
          emptyLabel={t("work.project.noFallback")}
          connectionLabels={connectionLabels}
          onChange={(fallback) => void onSave({ fallback })}
        />
      </div>
      {fallbackOptions.length === 0 && options.length > 0 ? (
        <p className="help project-default-help">{t("work.project.fallbackNeedsAnother")}</p>
      ) : null}
      <div className="project-default">
        <span className="muted">{t("work.project.connectors")}</span>
        <ProjectConnectors projectId={project.id} />
      </div>
      <div className="project-default">
        <span className="muted" id="project-memory">
          {t("work.project.memory")}
        </span>
        <ProjectMemory projectId={project.id} labelledBy="project-memory" />
      </div>
    </section>
  );
}

function ProjectMoreButton({ project, onRename }: { project: Project; onRename: () => void }) {
  const { t } = useI18n();
  const [point, setPoint] = useState<MenuPoint | null>(null);
  return (
    <>
      <button
        type="button"
        className="ib"
        aria-label={t("work.project.more")}
        title={t("work.project.more")}
        aria-haspopup="menu"
        aria-expanded={point !== null}
        onClick={(event) => {
          const button = event.currentTarget.getBoundingClientRect();
          setPoint({ x: button.right, y: button.bottom });
        }}
      >
        <DotsThreeIcon size={18} />
      </button>
      {point ? (
        <ProjectMenu project={project} point={point} current onRename={onRename} onClose={() => setPoint(null)} />
      ) : null}
    </>
  );
}

function ShareButton() {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  return (
    <div className="pop-anchor" ref={ref}>
      <button className="btn sm" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <UsersIcon size={15} />
        <span className="label-wide">{t("work.project.share")}</span>
      </button>
      {open ? (
        <Floating
          anchor={ref}
          side="bottom"
          align="end"
          className="pop artifact-menu"
          role="dialog"
          style={{ width: 300, padding: 14 }}
        >
          <p className="sub2" style={{ fontSize: 13 }}>
            {t("work.project.shareNeedsServer")}
          </p>
        </Floating>
      ) : null}
    </div>
  );
}

export function ProjectScreen() {
  const { projectId } = useParams();
  const { t, relativeTime } = useI18n();
  const navigate = useNavigate();
  const client = useQueryClient();
  const detail = useProject(projectId);
  const save = useSaveProject(projectId ?? "");
  const models = useModels();
  const [picker, setPicker] = useState<PickerValue>({ model: null, effort: null, compareWith: null });
  const project = detail.data?.project ?? null;
  const work = useFolderWork();
  const place = useSessionPlace();
  const projectFolder = useProjectFolder(projectId);
  const folders = useConversationFolders();
  const [folderDialog, setFolderDialog] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ chat: ProjectChat; point: MenuPoint } | null>(null);
  const [moving, setMoving] = useState<ProjectChat | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renamingName, setRenamingName] = useState<"bar" | "heading" | null>(null);
  useStartFolder(work, projectStartFolder(projectFolder.data));

  const defaultModelKey = selectionKey(project?.model ?? null);

  useEffect(() => {
    if (!models.data) return;
    const available = models.data.models;
    const wanted = parseSelection(defaultModelKey);
    const preferred = wanted
      ? available.find((model) => model.connectionId === wanted.connectionId && model.modelId === wanted.modelId)
      : undefined;
    const selection = preferred
      ? { connectionId: preferred.connectionId, modelId: preferred.modelId }
      : defaultSelection(available);
    setPicker({ model: selection, effort: null, compareWith: null });
  }, [defaultModelKey, models.data]);

  if (detail.isLoading) return <Loading />;
  if (detail.error instanceof ApiError && detail.error.status === 404) {
    return (
      <main className="main">
        <EmptyState icon={<ProjectsIcon size={26} />} title={t("work.projects.notFound")}>
          <Link className="btn" to="/projects">
            {t("work.projects.backToList")}
          </Link>
        </EmptyState>
      </main>
    );
  }
  if (detail.error || !detail.data || !project) {
    return <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />;
  }
  const data = detail.data;

  const submit = async (input: ComposerSubmit) => {
    if (!picker.model) return;
    const { conversation } = await api.createConversation({
      kind: "chat",
      projectId: project.id,
      model: picker.model,
      effort: picker.effort ?? undefined,
    });
    await api.send(conversation.id, {
      text: input.text,
      attachmentIds: input.attachments.map((attachment) => attachment.id),
      model: picker.model,
      effort: picker.effort,
      compareWith: picker.compareWith ?? undefined,
      tools: input.tools,
    });
    void client.invalidateQueries({ queryKey: keys.conversations("recent") });
    void client.invalidateQueries({ queryKey: projectKeys.all });
    navigate(`/c/${conversation.id}`);
  };

  const startInFolder = async (input: ComposerSubmit) => {
    if (!work.folder || !work.model) return;
    setCodeError(null);
    try {
      const result = await codeApi.createSession({
        folderPath: work.folder.path,
        ...placeOfFolder(work.folder),
        ...(work.folder.isGit && work.baseBranch ? { baseBranch: work.baseBranch } : {}),
        model: work.model,
        ...(work.engine ? { engine: work.engine } : {}),
        permissionMode: work.mode,
        planFirst: work.planFirst,
        text: input.text,
        attachmentIds: input.attachments.map((attachment) => attachment.id),
        projectId: project.id,
      });
      void client.invalidateQueries({ queryKey: codeKeys.sessions });
      void client.invalidateQueries({ queryKey: keys.conversations("recent") });
      void client.invalidateQueries({ queryKey: projectKeys.all });
      navigate(`/c/${result.session.id}`);
    } catch (caught) {
      setCodeError(caught instanceof ApiError ? caught.code : "unknown");
      throw caught;
    }
  };

  return (
    <main className="main">
      <div className="top">
        <Link to="/projects" className="faint project-crumb">
          {t("work.projects.title")}
        </Link>
        <span className="faint">/</span>
        {renamingName === "bar" ? (
          <ProjectRename project={project} className="project-top-renaming" onDone={() => setRenamingName(null)} />
        ) : (
          <span className="t project-top-name" onDoubleClick={() => setRenamingName("bar")}>
            {project.name}
          </span>
        )}
        <span className="sp" />
        <button
          type="button"
          className={`btn sm${project.pinned ? " pin-on" : ""}`}
          aria-pressed={project.pinned}
          aria-label={t(project.pinned ? "work.project.unpin" : "work.project.pin")}
          title={t(project.pinned ? "work.project.unpin" : "work.project.pin")}
          onClick={() => void save({ pinned: !project.pinned })}
        >
          <PushPinIcon size={15} weight={project.pinned ? "fill" : "regular"} />
          <span className="label-wide">{t(project.pinned ? "work.project.unpin" : "work.project.pin")}</span>
        </button>
        <ShareButton />
        <ProjectMoreButton project={project} onRename={() => setRenamingName("heading")} />
      </div>
      <div className="scroll">
        <div className="project-layout">
          <div className="project-main">
            {renamingName === "heading" ? (
              <ProjectRename
                project={project}
                className="project-heading-renaming"
                onDone={() => setRenamingName(null)}
              />
            ) : (
              <h1 className="h1" onDoubleClick={() => setRenamingName("heading")}>
                {project.name}
              </h1>
            )}
            {project.description ? <p className="sub2 project-description">{project.description}</p> : null}
            <div className="project-composer">
              <Composer
                key={project.id}
                picker={picker}
                onPickerChange={setPicker}
                onSubmit={work.folder ? startInFolder : submit}
                placeholder={t("work.project.newChatIn", { name: project.name })}
                popSide="bottom"
                plusMenu={(controls) => (
                  <FolderPlusMenu
                    controls={controls}
                    onPick={(folder) => {
                      setCodeError(null);
                      work.pick(folder);
                    }}
                    onAddFolder={() => setFolderDialog(true)}
                  />
                )}
                leading={
                  work.folder ? (
                    <FolderPill
                      folder={work.folder}
                      baseBranch={work.baseBranch}
                      onBranch={work.setBaseBranch}
                      onRemove={work.clear}
                      side="bottom"
                    />
                  ) : null
                }
                hideTools={Boolean(work.folder)}
                pickerSlot={work.folder ? <WhoWorksPicker work={work} placement="down" /> : undefined}
                ready={work.folder ? Boolean(work.model) : undefined}
              />
              {codeError ? (
                <div className="notice error" role="alert" style={{ marginTop: 10 }}>
                  <div className="nx">{t(`code.error.${codeError}` as MessageKey)}</div>
                </div>
              ) : null}
            </div>
            <div className="row" style={{ margin: "24px 0 8px", gap: 8 }}>
              <h2 className="h2">{t("work.project.chats")}</h2>
              {data.chats.length > 0 ? (
                <span className="faint" style={{ fontSize: 12.5 }}>
                  {data.chats.length}
                </span>
              ) : null}
            </div>
            {data.chats.length === 0 ? (
              <p className="sub2">{t("work.project.noChats")}</p>
            ) : (
              <div className="card list">
                {data.chats.map((chat) => {
                  if (renaming === chat.id) {
                    return (
                      <div key={chat.id} className="li">
                        <ConversationRename conversation={chat} onDone={() => setRenaming(null)} />
                      </div>
                    );
                  }
                  const folder = folders.get(chat.id);
                  return (
                    <div
                      key={chat.id}
                      className={`li project-chat-row${menu?.chat.id === chat.id ? " menu-open" : ""}`}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        setMenu({ chat, point: menuPointOf(event) });
                      }}
                    >
                      <Link to={`/c/${chat.id}`} className="project-chat-link">
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="project-chat-head">
                            <span className="tt">{chat.title || t("chat.untitled")}</span>
                            {chat.pinned ? (
                              <span
                                className="rec-pin"
                                role="img"
                                aria-label={t("chat.pinned")}
                                title={t("chat.pinned")}
                              >
                                <PushPinIcon size={12} weight="fill" />
                              </span>
                            ) : null}
                          </div>
                          {folder ? (
                            <span className={`code-chat-folder${folder.missing ? " missing" : ""}`}>
                              {folder.missing ? <FolderSimpleDashedIcon size={12} /> : <FolderIcon size={12} />}
                              <span className="code-ellipsis">{folder.name}</span>
                            </span>
                          ) : null}
                          {chat.snippet ? <div className="dd project-chat-snippet">{chat.snippet}</div> : null}
                        </div>
                        <span className="faint" style={{ fontSize: 12, flex: "none" }}>
                          {relativeTime(chat.updatedAt)}
                        </span>
                      </Link>
                      <button
                        type="button"
                        className="ib project-chat-more"
                        aria-label={t("chat.menu.label")}
                        title={t("chat.menu.label")}
                        aria-haspopup="menu"
                        aria-expanded={menu?.chat.id === chat.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          setMenu({
                            chat,
                            point: menuPointOf({ clientX: 0, clientY: 0, currentTarget: event.currentTarget }),
                          });
                        }}
                      >
                        <DotsThreeIcon size={16} weight="bold" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <aside className="project-side">
            <ProjectFolderCard projectId={project.id} />
            <InstructionsCard
              key={project.instructions}
              project={project}
              onSave={(text) => save({ instructions: text })}
            />
            <FilesCard detail={data} />
            <DefaultsCard project={project} onSave={save} />
          </aside>
        </div>
      </div>
      {menu ? (
        <ConversationMenu
          conversation={{ ...menu.chat, projectId: project.id }}
          point={menu.point}
          current={false}
          onRename={() => setRenaming(menu.chat.id)}
          onMove={() => setMoving(menu.chat)}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {moving ? (
        <ConversationProjectDialog
          conversation={{ ...moving, projectId: project.id }}
          onClose={() => setMoving(null)}
        />
      ) : null}
      {folderDialog ? (
        <FolderDialog
          cloud={place === "cloud"}
          onClose={() => setFolderDialog(false)}
          onAdded={(folder) => {
            work.pick(folder);
            setFolderDialog(false);
          }}
        />
      ) : null}
    </main>
  );
}
