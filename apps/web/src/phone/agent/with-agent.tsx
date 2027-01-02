import { CloudSlashIcon, StackIcon } from "../../components/icons.tsx";
import type { ReactNode } from "react";
import { Link, Navigate } from "react-router";
import type { PersonalAgentState } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { usePersonalAgent } from "../../screens/agents/personal/api.ts";
import { PhoneRoom } from "../room.tsx";
import { PhoneBlank, PhoneListError } from "../states.tsx";
import { feel } from "../touch.ts";
import { subjectsPath } from "./paths.ts";

export type ReadyAgent = PersonalAgentState & { homeConversationId: string };

function isReady(agent: PersonalAgentState): agent is ReadyAgent {
  return agent.status !== "off" && agent.homeConversationId !== null;
}

export function WithAgent({
  parent,
  loading,
  children,
}: {
  parent: string;
  loading: ReactNode;
  children: (agent: ReadyAgent, offline: boolean) => ReactNode;
}) {
  const { t } = useI18n();
  const agent = usePersonalAgent();
  const offline = useOffline();
  const state = agent.data;
  if (state) return isReady(state) ? children(state, offline) : <Navigate to="/agents" replace />;
  if (agent.isLoading && !offline) return loading;
  return (
    <PhoneRoom parent={parent}>
      {offline ? (
        <PhoneBlank
          icon={<CloudSlashIcon size={30} weight="bold" />}
          title={t("phoneScreens.offline")}
          text={t("phoneScreens.agent.offlineHelp")}
        />
      ) : (
        <PhoneListError
          error={agent.error}
          title={t("phoneScreens.agent.failed")}
          text={t("phoneScreens.agent.failedHelp")}
          onRetry={() => agent.refetch()}
        />
      )}
    </PhoneRoom>
  );
}

export function NotHere({ title }: { title: string }) {
  const { t } = useI18n();
  return (
    <PhoneRoom parent={subjectsPath}>
      <PhoneBlank icon={<StackIcon size={30} weight="bold" />} title={title}>
        <Link className="ph-bt" to={subjectsPath} replace onClick={() => feel("tap")}>
          {t("personalAgent.back")}
        </Link>
      </PhoneBlank>
    </PhoneRoom>
  );
}
