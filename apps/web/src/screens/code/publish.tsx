import { CircleNotchIcon, GithubLogoIcon } from "@phosphor-icons/react";
import {
  ArrowSquareOutIcon,
  CheckCircleIcon,
  GitBranchIcon,
  GitCommitIcon,
  GitPullRequestIcon,
  WarningCircleIcon,
} from "../../components/icons.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import type { Approval, CodeSession, GitJob } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApprovalCard } from "../../components/approval-card.tsx";
import { ErrorState, Loading } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { codeApi, codeKeys } from "./api.ts";
import { GitHubAccountLine, GitHubConnect, useGitHubStatus } from "./github-connect.tsx";
import { useDismiss } from "./menu.tsx";
import { Floating } from "../../components/floating.tsx";

export function useGitJob(sessionId: string) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: codeKeys.gitJob(sessionId),
    queryFn: async () => (await codeApi.gitJob(sessionId)).job,
    refetchInterval: (state) => {
      const stage = state.state.data?.stage;
      return stage && stage !== "done" && stage !== "error" ? 1000 : false;
    },
  });
  const stage = query.data?.stage;
  useEffect(() => {
    if (stage === "done") {
      void client.invalidateQueries({ queryKey: codeKeys.session(sessionId) });
      void client.invalidateQueries({ queryKey: codeKeys.diff(sessionId) });
      void client.invalidateQueries({ queryKey: codeKeys.sessions });
    }
  }, [stage, client, sessionId]);
  return query;
}

function active(job: GitJob | null | undefined): boolean {
  return Boolean(job && job.stage !== "done" && job.stage !== "error");
}

function JobStatus({ job, approvals, onDenied }: { job: GitJob; approvals: Approval[]; onDenied: () => void }) {
  const { t } = useI18n();
  if (job.stage === "error") {
    return (
      <div className="notice error code-job" role="alert">
        <WarningCircleIcon size={18} />
        <div className="nx">{t(`code.git.error.${job.error ?? "pr_failed"}` as MessageKey)}</div>
      </div>
    );
  }
  if (job.stage === "done") return null;
  const approval = approvals.find((item) => item.id === job.approvalId);
  if (job.stage === "waiting_approval" && approval) {
    return (
      <ApprovalCard
        approval={approval}
        onDecided={(decision) => {
          if (decision === "deny") onDenied();
        }}
      />
    );
  }
  return (
    <div className="row code-job faint" role="status">
      <CircleNotchIcon size={15} className="spin accent" />
      {t(`code.git.stage.${job.stage}` as MessageKey)}
    </div>
  );
}

export function CommitButton({
  session,
  approvals,
  job,
  open,
  onOpenChange,
  onStarted,
}: {
  session: CodeSession;
  approvals: Approval[];
  job: GitJob | null | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStarted: () => void;
}) {
  const { t } = useI18n();
  const inputId = useId();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const root = useDismiss(open, () => onOpenChange(false));
  const commitJob = job?.kind === "commit" ? job : null;

  const start = async () => {
    setFailed(false);
    try {
      await codeApi.commit(session.id, message);
      onStarted();
    } catch {
      setFailed(true);
    }
  };

  return (
    <div ref={root} style={{ position: "relative" }}>
      <button
        type="button"
        className="btn sm"
        data-el="commit"
        disabled={!session.isGit || active(job)}
        aria-expanded={open}
        onClick={() => {
          setMessage((current) => current || session.title.replace(/…$/, "").trim());
          onOpenChange(!open);
        }}
      >
        <GitCommitIcon size={16} />
        {t("code.git.commit")}
      </button>
      {open ? (
        <Floating
          anchor={root}
          side="bottom"
          align="end"
          className="pop code-menu code-commit-pop"
          style={{ width: 340 }}
        >
          <label className="lbl" htmlFor={inputId}>
            {t("code.git.commitMessage")}
          </label>
          <textarea
            id={inputId}
            className="field code-textarea"
            rows={3}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
          <p className="help">{t("code.git.commitHelp")}</p>
          {failed ? <p className="help err">{t("code.error.unknown")}</p> : null}
          {commitJob ? <JobStatus job={commitJob} approvals={approvals} onDenied={() => undefined} /> : null}
          {commitJob?.stage === "done" ? (
            <p className="help accent">{t("code.git.committed", { commit: commitJob.commit ?? "" })}</p>
          ) : null}
          <div className="row" style={{ justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
            <button type="button" className="btn sm" onClick={() => onOpenChange(false)}>
              {t("common.close")}
            </button>
            <button
              type="button"
              className="btn p sm"
              disabled={!message.trim() || active(job)}
              onClick={() => void start()}
            >
              {t("code.git.commit")}
            </button>
          </div>
        </Floating>
      ) : null}
    </div>
  );
}

export function PullRequestPanel({
  session,
  approvals,
  job,
  onStarted,
  onDenied,
}: {
  session: CodeSession;
  approvals: Approval[];
  job: GitJob | null | undefined;
  onStarted: () => void;
  onDenied: () => void;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const bodyId = useId();
  const info = useQuery({
    queryKey: codeKeys.publish(session.id),
    queryFn: () => codeApi.publishInfo(session.id),
  });
  const [title, setTitle] = useState<string | null>(null);
  const [body, setBody] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const prJob = job?.kind === "pull_request" ? job : null;
  const cloud = session.runsOn === "cloud";
  const github = useGitHubStatus(cloud);

  if (info.isLoading) return <Loading />;
  if (info.error || !info.data) return <ErrorState error={info.error} onRetry={() => void info.refetch()} />;
  const data = info.data.info;

  if (session.pullRequest) {
    return (
      <div className="code-pr" data-el="pr-draft">
        <div className="row code-card-title">
          <CheckCircleIcon size={18} weight="fill" className="accent" />
          {session.pullRequest.draft
            ? t("code.git.prOpenedDraft", { number: session.pullRequest.number })
            : t("code.git.prOpened", { number: session.pullRequest.number })}
        </div>
        <p className="sub2" style={{ margin: "6px 0 14px" }}>
          {t("code.git.prOpenedHelp", { branch: session.branch ?? "", base: session.baseBranch ?? "" })}
        </p>
        <a className="btn p" href={session.pullRequest.url} target="_blank" rel="noopener noreferrer">
          <ArrowSquareOutIcon size={16} />
          {t("code.git.openOnGithub")}
        </a>
      </div>
    );
  }

  const currentTitle = title ?? data.suggestedTitle;
  const currentBody = body ?? data.suggestedBody;
  const start = async (draft: boolean) => {
    setFailed(null);
    try {
      await codeApi.pullRequest(session.id, { title: currentTitle, body: currentBody, draft });
      onStarted();
    } catch (caught) {
      setFailed(caught instanceof ApiError ? caught.code : "unknown");
    }
  };
  const githubReady = !cloud || Boolean(github.data?.connected);
  const disabled = !session.isGit || !data.repository || !currentTitle.trim() || active(job) || !githubReady;

  return (
    <div className="code-pr" data-el="pr-draft">
      <div className="h2" style={{ marginBottom: 12 }}>
        {t("code.git.newPr")}
      </div>
      {cloud && github.data && !github.data.connected ? <GitHubConnect status={github.data} /> : null}
      {cloud && github.error ? (
        <div className="notice error code-github" role="alert">
          <WarningCircleIcon size={18} />
          <div className="nx">{t("code.github.statusFailed")}</div>
          <button type="button" className="btn sm" onClick={() => void github.refetch()}>
            {t("common.retry")}
          </button>
        </div>
      ) : null}
      <label className="lbl" htmlFor={titleId}>
        {t("code.git.prTitle")}
      </label>
      <input
        id={titleId}
        className="field"
        style={{ width: "100%", marginBottom: 14 }}
        value={currentTitle}
        onChange={(event) => setTitle(event.target.value)}
      />
      <label className="lbl" htmlFor={bodyId}>
        {t("code.git.prBody")}
      </label>
      <textarea
        id={bodyId}
        className="field code-textarea"
        rows={8}
        style={{ marginBottom: 14 }}
        value={currentBody}
        onChange={(event) => setBody(event.target.value)}
      />
      <div className="row code-pr-line">
        <GitBranchIcon size={16} className="muted" />
        <span className="mono">{data.branch}</span>
        <span className="faint">{t("code.git.into")}</span>
        <span className="mono">{data.baseBranch}</span>
      </div>
      <div className="row code-pr-line" style={{ marginBottom: 18 }}>
        <GithubLogoIcon size={16} className="muted" />
        {data.repository ? (
          <>
            <span>{data.repository}</span>
            {cloud ? (
              github.data ? (
                <GitHubAccountLine status={github.data} />
              ) : null
            ) : (
              <span className="faint">{t("code.git.viaCli")}</span>
            )}
          </>
        ) : (
          <span className="code-del">{t("code.git.error.no_remote")}</span>
        )}
      </div>
      {prJob ? <JobStatus job={prJob} approvals={approvals} onDenied={onDenied} /> : null}
      {failed ? (
        <p className="help err" role="alert">
          {t(`code.error.${failed}` as MessageKey)}
        </p>
      ) : null}
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button type="button" className="btn p" disabled={disabled} onClick={() => void start(false)}>
          <GitPullRequestIcon size={16} />
          {t("code.git.createPr")}
        </button>
        <button type="button" className="btn" disabled={disabled} onClick={() => void start(true)}>
          {t("code.git.createDraft")}
        </button>
      </div>
      <p className="help" style={{ marginTop: 10 }}>
        {t("code.git.prHelp")}
      </p>
    </div>
  );
}
