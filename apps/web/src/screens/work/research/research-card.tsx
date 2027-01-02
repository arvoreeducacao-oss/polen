import { CheckCircleIcon, CircleIcon, CircleNotchIcon } from "@phosphor-icons/react";
import { ResearchIcon } from "../../../components/icons.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { Message, MessagePart, ResearchRun, ToolPart } from "@polen/shared";
import { request } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { bridgeToolName } from "@polen/shared";

const researchTools = new Set(["research_plan", "research_progress"]);
const searchTools = new Set(["web_search", "websearch", "webfetch", "web_fetch", "web_search_call"]);

function toolName(part: ToolPart): string {
  return bridgeToolName(part.name).toLowerCase();
}

export function isResearchMessage(parts: MessagePart[]): boolean {
  return parts.some((part) => part.type === "tool" && researchTools.has(toolName(part)));
}

export function workHidesTool(part: ToolPart, parts: MessagePart[]): boolean {
  const name = toolName(part);
  if (researchTools.has(name)) return true;
  return searchTools.has(name) && isResearchMessage(parts);
}

export const researchKeys = {
  runs: (conversationId: string) => ["research", conversationId] as const,
};

export const researchApi = {
  runs: (conversationId: string) => request<{ runs: ResearchRun[] }>(`/api/research/conversations/${conversationId}`),
  wrapUp: (conversationId: string) =>
    request<{ run: ResearchRun }>(`/api/research/conversations/${conversationId}/wrap-up`, { method: "POST" }),
};

export function useResearchRuns(conversationId: string, signature: string, enabled = true) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: researchKeys.runs(conversationId),
    queryFn: async () => (await researchApi.runs(conversationId)).runs,
    enabled,
  });
  useEffect(() => {
    if (enabled && signature) void client.invalidateQueries({ queryKey: researchKeys.runs(conversationId) });
  }, [signature, conversationId, enabled, client]);
  return query;
}

export function researchSignature(messages: Message[]): string {
  return messages
    .flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "tool" && researchTools.has(toolName(part)) ? [`${part.id}:${part.status}`] : [],
      ),
    )
    .concat(messages.map((message) => message.status))
    .join("|");
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export function elapsedLabel(
  t: (key: "work.research.minutes" | "work.research.seconds", vars: { count: number }) => string,
  from: string,
  to: number,
): string {
  const seconds = Math.max(0, Math.round((to - Date.parse(from)) / 1000));
  return seconds < 60
    ? t("work.research.seconds", { count: seconds })
    : t("work.research.minutes", { count: Math.round(seconds / 60) });
}

export function ResearchCard({ message }: { message: Message }) {
  const { t, plural } = useI18n();
  const client = useQueryClient();
  const streaming = message.status === "streaming";
  const signature = researchSignature([message]);
  const runs = useResearchRuns(message.conversationId, signature);
  const run = runs.data?.find((candidate) => candidate.messageId === message.id) ?? null;
  const now = useNow(streaming);
  const [asking, setAsking] = useState(false);
  const hasText = message.parts.some((part) => part.type === "text" && part.text.trim());

  const wrapUp = async () => {
    setAsking(true);
    try {
      await researchApi.wrapUp(message.conversationId);
      void client.invalidateQueries({ queryKey: researchKeys.runs(message.conversationId) });
    } finally {
      setAsking(false);
    }
  };

  const end = streaming || !run ? now : Date.parse(run.updatedAt);
  const meta = run
    ? t("work.research.meta", {
        time: elapsedLabel(t, run.startedAt, end),
        sources: plural("work.research.sources", run.sources.length),
      })
    : "";
  const researching = streaming && run?.status === "researching" && !run.wrapUpRequested;

  return (
    <>
      <section className="card research-card" aria-label={t("work.research.card")} aria-busy={streaming}>
        <div className="row research-card-head">
          <ResearchIcon size={18} className="accent" />
          <b>{t("work.research.card")}</b>
          <span className="faint research-card-meta">{meta}</span>
          <span className="sp" />
          {researching ? (
            <button className="btn sm" onClick={() => void wrapUp()} disabled={asking}>
              {t("work.research.stopAndWrite")}
            </button>
          ) : streaming && run ? (
            <span className="faint research-card-state">
              <CircleNotchIcon size={13} className="spin" />
              {t("work.research.writingNow")}
            </span>
          ) : null}
        </div>
        {!run ? (
          <div className="research-step muted">
            {streaming ? <CircleNotchIcon size={17} className="spin accent" /> : <CircleIcon size={17} />}
            {streaming ? t("work.research.planning") : t("work.research.stopped")}
          </div>
        ) : (
          <ol className="research-steps">
            {run.steps.map((step, index) => {
              const status = run.status === "done" && step.status === "running" ? "done" : step.status;
              return (
                <li key={index} className={`research-step ${status}`}>
                  {status === "done" ? (
                    <CheckCircleIcon size={17} className="ok" aria-label={t("work.research.step.done")} />
                  ) : status === "running" && streaming ? (
                    <CircleNotchIcon size={17} className="spin accent" aria-label={t("work.research.step.running")} />
                  ) : (
                    <CircleIcon size={17} aria-label={t("work.research.step.pending")} />
                  )}
                  <span>{step.title}</span>
                </li>
              );
            })}
          </ol>
        )}
      </section>
      {streaming && hasText ? <div className="research-draft-label">{t("work.research.draft")}</div> : null}
    </>
  );
}
