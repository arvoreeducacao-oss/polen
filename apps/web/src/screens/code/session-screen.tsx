import {
  ArrowDownIcon,
  CheckCircleIcon,
  DotsThreeIcon,
  GitDiffIcon,
  GitPullRequestIcon,
  BrowserIcon,
  TerminalWindowIcon as TerminalTabIcon,
  FolderSimpleDashedIcon,
  FolderSimplePlusIcon,
  GitBranchIcon,
  LaptopIcon,
  LockSimpleIcon,
  ShieldCheckIcon,
  SidebarSimpleIcon,
  TerminalWindowIcon,
  TrashIcon,
  TreeStructureIcon,
  XIcon,
} from "@phosphor-icons/react";
import { FolderIcon } from "../../components/icons.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import type {
  Approval,
  CodeEngine,
  CodeSession,
  Message,
  ModelOption,
  ModelSelection,
  PermissionMode,
} from "@polen/shared";
import { ApprovalCard, pendingApprovals } from "../../components/approval-card.tsx";
import { UserMessage } from "../../components/message-view.tsx";
import { EmptyState, ErrorState, Loading } from "../../components/states.tsx";
import { ApiError, api } from "../../lib/api.ts";
import { useConversation, type ConversationState } from "../../lib/conversation-stream.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { ScreenHead } from "../../phone/plain-screen.tsx";
import { useStickToBottom } from "../../lib/stick-to-bottom.ts";
import { keys, useModels, useSavePreferences } from "../../lib/queries.ts";
import { LimitNotice } from "../chat/limit-notice.tsx";
import { companyKeys } from "../company/api.ts";
import { codeApi, codeKeys } from "./api.ts";
import "./code.css";
import { sessionChanges } from "./changes.ts";
import { CodeAssistantMessage } from "./code-message.tsx";
import { CodeComposer, type CodeComposerHandle } from "./code-composer.tsx";
import { sessionFolderName } from "./conversation-folders.ts";
import { MoveToProjectDialog, ScratchChip, ScratchOutputCard, useScratchOutput } from "./scratch.tsx";
import { engineKey } from "./engines.tsx";
import { DiffTab, useSessionDiff } from "./diff-tab.tsx";
import { FilesTab } from "./files-tab.tsx";
import { FolderMissingPanel, MissingFolderChip } from "./folder-missing.tsx";
import { PreviewTab } from "./preview-tab.tsx";
import { useCapabilities } from "./capabilities.ts";
import { codeLimitFallbacks } from "./limit.ts";
import { useCompanyCode } from "./company-code.ts";
import { NoAiComposer, useNoAi } from "../connect/no-ai.tsx";
import { useDismiss } from "./menu.tsx";
import { PermissionModeMenu } from "./permission-mode.tsx";
import { CommitButton, PullRequestPanel, useGitJob } from "./publish.tsx";
import { Floating } from "../../components/floating.tsx";
import { useMacs } from "../this-mac/api.ts";
import { lazyNamed } from "../../lib/lazy-page.tsx";
import { useRunsOnLabel } from "./session-status.tsx";
import { sidePanelOpen, withoutSidePanel } from "./message-blocks.ts";
import { WorkChatAside } from "../work/chat-aside.tsx";

const TerminalTab = lazyNamed(() => import("./terminal-tab.tsx"), "TerminalTab");

export type WorkTab = { id: string; label: string; icon: ReactNode; badge?: number; render: () => ReactNode };

function usePendingApprovals(conversationId: string, streamed: Approval[] | undefined) {
  const initial = useQuery({
    queryKey: codeKeys.approvals(conversationId),
    queryFn: async () => (await codeApi.approvals(conversationId)).approvals,
  });
  const [decided, setDecided] = useState<Set<string>>(() => new Set());
  const pending = useMemo(
    () => pendingApprovals(initial.data ?? [], streamed ?? [], decided),
    [initial.data, streamed, decided],
  );
  const markDecided = (id: string) => setDecided((current) => new Set(current).add(id));
  return { pending, markDecided };
}

function minutesBetween(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const minutes = Math.round((Date.parse(end) - Date.parse(start)) / 60_000);
  return Number.isFinite(minutes) && minutes >= 0 ? minutes : null;
}

function SessionMenu({ session }: { session: CodeSession }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);
  const root = useDismiss(open, () => {
    setOpen(false);
    setConfirming(false);
  });
  const remove = async () => {
    try {
      await codeApi.removeSession(session.id);
      void client.invalidateQueries({ queryKey: codeKeys.sessions });
      navigate("/");
    } catch {
      setFailed(true);
    }
  };
  return (
    <div ref={root} style={{ position: "relative" }}>
      <button className="ib" aria-label={t("code.session.more")} aria-expanded={open} onClick={() => setOpen(!open)}>
        <DotsThreeIcon size={18} />
      </button>
      {open ? (
        <Floating anchor={root} side="bottom" align="end" className="pop code-menu" role="menu" style={{ width: 300 }}>
          <div className="code-menu-help faint" style={{ padding: "6px 10px" }}>
            <div className="mono code-ellipsis" title={session.workPath}>
              {session.workPath}
            </div>
          </div>
          {confirming ? (
            <div style={{ padding: "6px 10px 10px" }}>
              <p className="sub2" style={{ fontSize: 12.5, marginBottom: 8 }}>
                {session.isGit ? t("code.session.removeHelpGit") : t("code.session.removeHelp")}
              </p>
              {failed ? <p className="help err">{t("code.session.removeFailed")}</p> : null}
              <button className="btn sm danger" onClick={() => void remove()}>
                <TrashIcon size={14} />
                {t("code.session.removeConfirm")}
              </button>
            </div>
          ) : (
            <button className="menu-row" role="menuitem" onClick={() => setConfirming(true)}>
              <TrashIcon size={16} />
              {t("code.session.remove")}
            </button>
          )}
        </Floating>
      ) : null}
    </div>
  );
}

function SummaryCard({
  session,
  files,
  onKeepWorking,
  onOpenPullRequest,
}: {
  session: CodeSession;
  files: number | null;
  onKeepWorking: () => void;
  onOpenPullRequest: () => void;
}) {
  const { t, plural } = useI18n();
  const minutes = minutesBetween(session.turnStartedAt, session.turnFinishedAt);
  return (
    <div className="card code-summary" data-el="session-summary">
      <div className="row code-card-title">
        <CheckCircleIcon size={18} weight="fill" className="accent" />
        {minutes === null
          ? t("code.summary.done")
          : minutes < 1
            ? t("code.summary.doneFast")
            : plural("code.summary.doneIn", minutes)}
      </div>
      {files !== null ? (
        <div className="faint code-card-note" style={{ marginTop: 4 }}>
          {[
            plural("code.summary.files", files),
            session.pullRequest
              ? t("code.summary.inPr", { number: session.pullRequest.number })
              : t("code.summary.notPushed"),
          ].join(", ")}
        </div>
      ) : null}
      <div className="row code-card-actions">
        {session.isGit && (files ?? 0) > 0 ? (
          <button className="btn p sm" onClick={onOpenPullRequest} data-el="summary-open-pr">
            <GitPullRequestIcon size={16} />
            {session.pullRequest ? t("code.summary.seePr") : t("code.summary.openPr")}
          </button>
        ) : null}
        <button className="btn sm" onClick={onKeepWorking}>
          {t("code.summary.keepWorking")}
        </button>
      </div>
    </div>
  );
}

export function CodeSessionScreen({ sessionId: given }: { sessionId?: string } = {}) {
  const params = useParams();
  const sessionId = given ?? params.sessionId ?? "";
  const { t } = useI18n();
  const navigate = useNavigate();
  const client = useQueryClient();
  const capabilities = useCapabilities();
  const company = useCompanyCode();
  const runsOnLabel = useRunsOnLabel();
  const noAi = useNoAi().none;
  const session = useQuery({
    queryKey: codeKeys.session(sessionId),
    queryFn: async () => (await codeApi.session(sessionId)).session,
    enabled: Boolean(sessionId),
  });
  const macs = useMacs(Boolean(session.data?.device));
  const conversation = useConversation(session.data ? sessionId : undefined);
  const { pending: approvals, markDecided } = usePendingApprovals(
    sessionId,
    (conversation.data as ConversationState | undefined)?.approvals,
  );
  const composer = useRef<CodeComposerHandle>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState("diff");
  const [showWork, setShowWork] = useState(false);
  const [search, setSearch] = useSearchParams();
  const asideOpen = sidePanelOpen(search);
  const workOpen = showWork && !asideOpen;
  const [turns, setTurns] = useState(0);
  const [model, setModel] = useState<ModelSelection | null>(null);
  const [engine, setEngine] = useState<CodeEngine | null>(null);
  const running = conversation.data?.running ?? false;
  const messages = conversation.data?.messages;
  const wasRunning = useRef(running);
  const { away, scrollToBottom } = useStickToBottom(
    scroller,
    column,
    session.data && conversation.data ? sessionId : null,
  );
  const diff = useSessionDiff(sessionId, turns, running);
  const gitJob = useGitJob(sessionId);
  const [commitOpen, setCommitOpen] = useState(false);
  const [moving, setMoving] = useState(false);
  const scratchOutput = useScratchOutput(session.data, turns);
  const models = useModels();
  const savePreferences = useSavePreferences();
  const lastAnswer = [...(messages ?? [])].reverse().find((message) => message.role === "assistant");
  const limitHit = lastAnswer?.status === "error" && lastAnswer.errorCode === "limit_reached";
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false, enabled: limitHit });
  const onComputer = Boolean(me.data) && me.data?.mode !== "server";
  const relayLink = useQuery({
    queryKey: ["relay-link"],
    queryFn: async () => (await api.relayLink()).link,
    enabled: limitHit && onComputer,
  });

  useEffect(() => {
    if (limitHit) void client.invalidateQueries({ queryKey: keys.models });
  }, [limitHit, client]);

  useEffect(() => {
    if (wasRunning.current && !running) {
      setTurns((value) => value + 1);
      void client.invalidateQueries({ queryKey: codeKeys.session(sessionId) });
      void client.invalidateQueries({ queryKey: codeKeys.sessions });
    }
    if (!wasRunning.current && running) void client.invalidateQueries({ queryKey: codeKeys.session(sessionId) });
    wasRunning.current = running;
  }, [running, client, sessionId]);

  const folderGone = session.data?.folderMissing ?? false;
  useEffect(() => {
    if (folderGone) setShowWork(true);
  }, [folderGone]);

  useEffect(() => {
    if (!model && conversation.data?.conversation.model) setModel(conversation.data.conversation.model);
    if (!engine && session.data?.engine) setEngine(session.data.engine);
  }, [conversation.data, model, engine, session.data?.engine]);

  const supported = (engine: CodeEngine) => Boolean(capabilities.data?.engines[engine].supported);

  if (session.isLoading || (session.data && conversation.isLoading)) return <Loading />;
  if (session.error instanceof ApiError && session.error.status === 404) {
    return (
      <main className="main">
        <EmptyState icon={<TerminalWindowIcon size={24} />} title={t("code.session.notFound")}>
          <button className="btn" onClick={() => navigate("/")}>
            {t("code.session.backHome")}
          </button>
        </EmptyState>
      </main>
    );
  }
  if (session.error || !session.data)
    return <ErrorState error={session.error} onRetry={() => void session.refetch()} />;
  if (conversation.error || !conversation.data)
    return <ErrorState error={conversation.error} onRetry={() => void conversation.refetch()} />;

  const data = session.data;
  const list: Message[] = conversation.data.messages;
  const title = conversation.data.conversation.title || data.title || t("code.session.untitled");
  const last = [...list].reverse().find((message) => message.role === "assistant");
  const missing = data.folderMissing;
  const finished = !missing && !running && approvals.length === 0 && last?.status === "done";
  const placeOff = company.placeBlocked(data.runsOn);
  const agentOff = !placeOff && engine !== null && company.engineBlocked(engine);
  const companyNote = placeOff
    ? t(data.runsOn === "cloud" ? "code.company.placeGoneCloud" : "code.company.placeGoneComputer", {
        company: company.company,
      })
    : agentOff && engine
      ? t("code.company.agentGone", { company: company.company, agent: t(engineKey(engine)) })
      : null;
  const macOff =
    Boolean(data.device) && macs.isSuccess && !macs.data.some((connected) => connected.id === data.device?.id);

  const submit = async (input: { text: string; attachmentIds: string[] }) => {
    scrollToBottom();
    try {
      await codeApi.steer(sessionId, {
        text: input.text,
        attachmentIds: input.attachmentIds,
        ...(model ? { model } : {}),
        ...(model && engine ? { engine } : {}),
      });
    } catch (error) {
      if (error instanceof ApiError && error.code === "company_blocked") {
        void client.invalidateQueries({ queryKey: companyKeys.me });
      }
      throw error;
    }
  };

  const changeModel = (selection: ModelSelection, chosen: CodeEngine) => {
    setModel(selection);
    setEngine(chosen);
    void api
      .updateConversation(sessionId, { model: selection })
      .then(() => codeApi.updateSession(sessionId, { engine: chosen }))
      .then((result) => client.setQueryData(codeKeys.session(sessionId), result.session))
      .catch(() => client.invalidateQueries({ queryKey: codeKeys.session(sessionId) }));
  };

  const failedConnectionId = lastAnswer?.model?.connectionId ?? null;
  const fallbacks = codeLimitFallbacks(
    models.data?.models ?? [],
    models.data?.connections ?? [],
    failedConnectionId,
    (candidate) => supported(candidate) && !company.engineBlocked(candidate),
  );
  const failedConnection = models.data?.connections.find((connection) => connection.id === failedConnectionId);
  const linkHint =
    onComputer && relayLink.data && !relayLink.data.linked
      ? t("code.limit.linkCompany", { settings: t("settings.title"), devices: t("devices.title") })
      : null;

  const continueAfterLimit = async (option: ModelOption | null) => {
    if (!lastAnswer) return;
    const target = option ? fallbacks.find((item) => item.option === option) : fallbacks[0];
    if (!option) await savePreferences.mutateAsync({ autoSwitch: true });
    if (!target) return;
    const selection = { connectionId: target.option.connectionId, modelId: target.option.modelId };
    setModel(selection);
    setEngine(target.engine);
    await api.updateConversation(sessionId, { model: selection });
    const updated = await codeApi.updateSession(sessionId, { engine: target.engine });
    client.setQueryData(codeKeys.session(sessionId), updated.session);
    scrollToBottom();
    await api.retry(sessionId, lastAnswer.id, selection);
    void client.invalidateQueries({ queryKey: keys.conversation(sessionId) });
  };

  const changeMode = (mode: PermissionMode) => {
    void codeApi.updateSession(sessionId, { permissionMode: mode }).then((result) => {
      client.setQueryData(codeKeys.session(sessionId), result.session);
    });
  };

  const changedFiles = diff.data?.available ? diff.data.files.length : null;
  const changes = sessionChanges({ diff: diff.data, messages: list, hasPullRequest: Boolean(data.pullRequest) });
  const scratch = data.scratch;
  const incognito = conversation.data.conversation.incognito;
  const outputCount = scratchOutput.data?.length ?? 0;
  const labeled = !missing && (scratch ? outputCount > 0 : changes.visible);
  const panelHelp = workOpen ? t("code.session.hidePanel") : t("code.session.showPanel");
  const openWork = () => {
    if (asideOpen) setSearch((current) => withoutSidePanel(current), { replace: true });
    setShowWork(true);
  };
  const openPullRequest = () => {
    setTab("pr");
    openWork();
  };
  const allTabs: WorkTab[] = [
    {
      id: "diff",
      label: t("code.tab.diff"),
      icon: <GitDiffIcon size={16} />,
      badge: changedFiles ?? undefined,
      render: () => (
        <DiffTab diff={diff.data} isLoading={diff.isLoading} error={diff.error} onRetry={() => void diff.refetch()} />
      ),
    },
    {
      id: "terminal",
      label: t("code.tab.terminal"),
      icon: <TerminalTabIcon size={16} />,
      render: () => (
        <Suspense fallback={null}>
          <TerminalTab sessionId={sessionId} workPath={data.workPath} />
        </Suspense>
      ),
    },
    {
      id: "preview",
      label: t("code.tab.preview"),
      icon: <BrowserIcon size={16} />,
      render: () => <PreviewTab sessionId={sessionId} />,
    },
    {
      id: "files",
      label: t("code.tab.files"),
      icon: <TreeStructureIcon size={16} />,
      render: () => <FilesTab sessionId={sessionId} version={turns} />,
    },
  ];
  const tabs = scratch ? ["files", "terminal"].flatMap((id) => allTabs.filter((item) => item.id === id)) : allTabs;
  const activeTab = tabs.find((item) => item.id === tab) ?? (tab === "pr" ? null : tabs[0]);
  const job = gitJob.data;
  const panelApprovalId =
    job && ((tab === "pr" && job.kind === "pull_request") || (commitOpen && job.kind === "commit"))
      ? job.approvalId
      : null;
  const chatApprovals = approvals.filter((approval) => approval.id !== panelApprovalId);

  return (
    <>
      <main className={`main code-session${workOpen ? " show-work" : ""}`}>
        <section className="code-chat" aria-label={title}>
          <ScreenHead title={title} subtitle={data.branch ?? sessionFolderName(data, t)} />
          <div className="top b code-session-top" style={{ gap: 8 }}>
            <span className="t desktop-only">{title}</span>
            <span className="sp" />
            <button
              type="button"
              className={`${labeled ? "btn sm" : "ib"} code-changes code-panel-button${workOpen ? " on" : ""}`}
              aria-expanded={workOpen}
              aria-controls="code-work-panel"
              aria-label={labeled ? undefined : panelHelp}
              title={panelHelp}
              data-el="panel-button"
              onClick={() => (workOpen ? setShowWork(false) : openWork())}
            >
              <SidebarSimpleIcon size={16} className="code-panel-icon" />
              {labeled ? (scratch ? t("code.scratch.files") : t("code.session.changes")) : null}
              {labeled && (scratch ? outputCount : changes.count) > 0 ? (
                <span className="tag">{scratch ? outputCount : changes.count}</span>
              ) : null}
            </button>
            <SessionMenu session={data} />
          </div>
          {scratch && !missing ? (
            <div className="row code-chips code-session-chips">
              <ScratchChip incognito={incognito} />
            </div>
          ) : null}
          {missing ? (
            <div className="row code-chips code-session-chips">
              <MissingFolderChip session={data} onOpen={openWork} />
              {data.branch ? (
                <span className="chip mono code-chip-branch">
                  <GitBranchIcon size={16} />
                  <span className="code-ellipsis">{data.branch}</span>
                </span>
              ) : null}
            </div>
          ) : null}
          <div className="scroll code-chat-scroll" ref={scroller}>
            <div className="col code-chat-col" ref={column}>
              {list.map((message) =>
                message.role === "user" ? (
                  <UserMessage key={message.id} message={message} />
                ) : (
                  <CodeAssistantMessage
                    key={message.id}
                    message={message}
                    session={data}
                    errorShownBelow={limitHit && message.id === lastAnswer?.id}
                  />
                ),
              )}
              {chatApprovals.length > 0 ? (
                <div className="approval-stack code-approvals" data-el="approval-cards">
                  {chatApprovals.map((approval) => (
                    <ApprovalCard
                      key={approval.id}
                      approval={approval}
                      askWhyOnDeny
                      onDecided={(decision) => {
                        markDecided(approval.id);
                        if (decision === "deny") composer.current?.focus(t("code.session.denyWhy"));
                      }}
                    />
                  ))}
                </div>
              ) : null}
              {finished && scratch ? <ScratchOutputCard session={data} incognito={incognito} version={turns} /> : null}
              {finished && !scratch && changes.count > 0 ? (
                <SummaryCard
                  session={data}
                  files={changedFiles}
                  onKeepWorking={() => composer.current?.focus()}
                  onOpenPullRequest={openPullRequest}
                />
              ) : null}
            </div>
          </div>
          <div className="col code-composer-wrap">
            <button
              type="button"
              className="jump"
              data-visible={away}
              aria-hidden={!away}
              tabIndex={away ? 0 : -1}
              aria-label={t("chat.scrollToBottom")}
              title={t("chat.scrollToBottom")}
              onClick={scrollToBottom}
            >
              <ArrowDownIcon size={16} weight="bold" />
            </button>
            {limitHit && lastAnswer && !missing ? (
              <LimitNotice
                message={lastAnswer}
                fallbacks={fallbacks.map((item) => item.option)}
                failed={failedConnection}
                hint={linkHint}
                onContinue={(option) => void continueAfterLimit(option)}
              />
            ) : null}
            {conversation.data.macWaiting && !missing ? (
              <div className="code-company-note" role="status" data-el="mac-waiting">
                <LaptopIcon size={16} />
                <div className="code-company-note-text">
                  {t("code.mac.waiting", { mac: conversation.data.macWaiting.name })}
                </div>
              </div>
            ) : null}
            {companyNote && !missing ? (
              <div className="code-company-note" role="status" data-el="company-blocked">
                <LockSimpleIcon size={16} />
                <div>
                  <div className="code-company-note-title">{t("code.company.blocked")}</div>
                  <div className="code-company-note-text">{companyNote}</div>
                </div>
              </div>
            ) : null}
            {macOff && !companyNote && !missing ? (
              <div className="code-company-note" role="status" data-el="mac-off">
                <LaptopIcon size={16} />
                <div>
                  <div className="code-company-note-title">
                    {t("code.mac.offTitle", { mac: runsOnLabel(data.runsOn, data.device) })}
                  </div>
                  <div className="code-company-note-text">{t("code.mac.offText")}</div>
                </div>
              </div>
            ) : null}
            {noAi && !missing ? (
              <NoAiComposer />
            ) : (
              <CodeComposer
                ref={composer}
                model={model}
                engine={engine}
                onModelChange={changeModel}
                supported={supported}
                running={running}
                onSubmit={submit}
                onStop={() => void api.stop(sessionId)}
                blocked={
                  missing
                    ? t("code.missing.composer")
                    : companyNote
                      ? t("code.company.blocked")
                      : macOff
                        ? t("code.mac.composer")
                        : null
                }
                tools={
                  missing ? null : (
                    <>
                      <span
                        className="code-folder-pill code-session-folder"
                        title={
                          data.device
                            ? `${runsOnLabel(data.runsOn, data.device)} · ${data.folderPath}`
                            : data.folderPath
                        }
                        data-el="folder-pill"
                      >
                        {data.isGit ? (
                          <GitBranchIcon size={15} />
                        ) : data.scratch ? (
                          <FolderSimpleDashedIcon size={15} />
                        ) : (
                          <FolderIcon size={15} />
                        )}
                        <span className="code-ellipsis code-folder-pill-name">{sessionFolderName(data, t)}</span>
                      </span>
                      {data.engine === "codex" ? (
                        <span className="cbtn" title={t("code.mode.codexSandbox.help")}>
                          <ShieldCheckIcon size={16} />
                          <span className="code-composer-mode">{t("code.mode.codexSandbox")}</span>
                        </span>
                      ) : (
                        <PermissionModeMenu
                          value={data.permissionMode}
                          onChange={changeMode}
                          className="cbtn code-composer-mode-menu"
                          side="top"
                        />
                      )}
                    </>
                  )
                }
              />
            )}
          </div>
        </section>
        <div
          className="scrim code-sheet-scrim"
          data-open={workOpen}
          aria-hidden="true"
          onClick={() => setShowWork(false)}
        />
        <section
          id="code-work-panel"
          className="code-work"
          data-el="work-panel"
          aria-label={t("code.session.work")}
          onKeyDown={(event) => {
            if (event.key === "Escape") setShowWork(false);
          }}
        >
          <button
            type="button"
            className="code-sheet-grip"
            aria-label={t("code.session.showChat")}
            onClick={() => setShowWork(false)}
          />
          <div className="code-tabs">
            <div className="code-tab-list" role="tablist">
              <button
                type="button"
                className="ib code-work-close"
                aria-label={t("code.session.closeChanges")}
                title={t("code.session.closeChanges")}
                data-el="close-panel"
                onClick={() => setShowWork(false)}
              >
                <XIcon size={16} />
              </button>
              {tabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={!missing && item.id === activeTab?.id}
                  disabled={missing}
                  className={`code-tab${!missing && item.id === activeTab?.id ? " on" : ""}`}
                  onClick={() => setTab(item.id)}
                >
                  {item.icon}
                  <span className="code-tab-label">{item.label}</span>
                  {item.badge ? <span className="tag">{item.badge}</span> : null}
                </button>
              ))}
            </div>
            {missing ? null : (
              <div className="row code-tab-actions">
                {scratch ? (
                  incognito ? null : (
                    <button type="button" className="btn sm" data-el="move-to-project" onClick={() => setMoving(true)}>
                      <FolderSimplePlusIcon size={16} />
                      {t("code.scratch.moveToProject")}
                    </button>
                  )
                ) : (
                  <>
                    <CommitButton
                      session={data}
                      approvals={approvals}
                      job={gitJob.data}
                      open={commitOpen}
                      onOpenChange={setCommitOpen}
                      onStarted={() => void gitJob.refetch()}
                    />
                    <button
                      type="button"
                      className={`btn sm${tab === "pr" ? "" : " p"}`}
                      data-el="open-pr"
                      disabled={!data.isGit}
                      aria-pressed={tab === "pr"}
                      onClick={openPullRequest}
                    >
                      <GitPullRequestIcon size={16} />
                      {data.pullRequest
                        ? t("code.git.seePr", { number: data.pullRequest.number })
                        : t("code.git.openPr")}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          {data.branch && !missing ? (
            <div className="row code-work-branch" data-el="panel-branch">
              <span className="chip mono code-chip-branch">
                <GitBranchIcon size={14} />
                <span className="code-ellipsis">{data.branch}</span>
              </span>
              {data.baseBranch ? (
                <span className="faint code-ellipsis">{t("code.session.branchFrom", { base: data.baseBranch })}</span>
              ) : null}
            </div>
          ) : null}
          <div className="code-work-body" role="tabpanel">
            {missing ? (
              <FolderMissingPanel session={data} />
            ) : activeTab ? (
              activeTab.render()
            ) : (
              <PullRequestPanel
                session={data}
                approvals={approvals}
                job={gitJob.data}
                onStarted={() => void gitJob.refetch()}
                onDenied={() => composer.current?.focus(t("code.session.denyWhy"))}
              />
            )}
          </div>
        </section>
        {moving ? <MoveToProjectDialog session={data} suggestedName={title} onClose={() => setMoving(false)} /> : null}
      </main>
      <WorkChatAside
        key={sessionId}
        conversationId={sessionId}
        messages={list}
        model={model ?? conversation.data.conversation.model}
        previews={conversation.data.previews}
      />
    </>
  );
}
