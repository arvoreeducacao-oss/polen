import { CaretRightIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Link } from "react-router";
import { agentSubjectLink } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { RastroSeal } from "../../../components/rastro.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { personalAgentApi, personalAgentKeys, usePersonalAgent } from "./api.ts";
import { subjectGroups } from "./model.ts";
import "./personal-agent.css";

const none: ReadonlySet<string> = new Set();

export function useAgentConversationIds(enabled = true): ReadonlySet<string> {
  const agent = useQuery({
    queryKey: personalAgentKeys.state,
    queryFn: personalAgentApi.state,
    enabled,
    staleTime: 15_000,
    retry: false,
  });
  return useMemo(() => {
    if (!enabled) return none;
    const state = agent.data;
    if (!state || state.status === "off" || !state.homeConversationId) return none;
    return new Set([
      state.homeConversationId,
      ...[...state.subjects, ...state.themes].map((item) => item.conversationId),
    ]);
  }, [agent.data, enabled]);
}

export function AgentHomeCard() {
  const { t, plural } = useI18n();
  const agent = usePersonalAgent();
  const state = agent.data;
  if (!state || state.status === "off") return null;
  const needs = subjectGroups(state.subjects).needsYou;
  const first = needs[0];
  if (!first) return null;
  return (
    <Link to={agentSubjectLink(first.id)} className="pa-home-card" data-el="agent-home-card">
      <RastroSeal size={40} radius={999} />
      <span className="pa-home-text">
        <span className="pa-home-title">
          {t("personalAgent.home")}
          <span className="pa-home-count"> · {plural("personalAgent.homeCard.needs", needs.length)}</span>
        </span>
        <span className="pa-home-line">
          {first.title} · {first.statusLine || t(`personalAgent.state.${first.state}` as MessageKey)}
        </span>
      </span>
      <span className="pa-home-open">
        <span className="pa-home-open-text">{t("personalAgent.homeCard.open")}</span>
        <CaretRightIcon size={14} weight="bold" aria-hidden="true" />
      </span>
    </Link>
  );
}
