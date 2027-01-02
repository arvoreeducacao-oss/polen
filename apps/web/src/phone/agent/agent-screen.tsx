import { CloudSlashIcon } from "../../components/icons.tsx";
import { useMemo, type ReactNode } from "react";
import type { PersonalAgentState } from "@polen/shared";
import { RastroSeal } from "../../components/rastro.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { usePersonalAgent, useUpdateAgent } from "../../screens/agents/personal/api.ts";
import { AgentArtifactAside, useOpenArtifact } from "../../screens/agents/personal/artifact-aside.tsx";
import { ThemeRemoved } from "../../screens/agents/personal/themes.tsx";
import { useUndo } from "../../screens/agents/personal/use-undo.ts";
import { FileSheet } from "../file/file-sheet.tsx";
import { MenuOpener } from "../menu/menu-opener.tsx";
import { PhoneTop } from "../phone-top.tsx";
import { PhoneBlank, PhoneListError } from "../states.tsx";
import { feel } from "../touch.ts";
import { PhoneAgentLoading } from "./agent-loading.tsx";
import { HeldCards } from "./held-cards.tsx";
import { LookNow } from "./look-now.tsx";
import { PhoneAgentThread } from "./agent-thread.tsx";
import { AgentTop } from "./agent-top.tsx";
import { StoppedCard } from "./stopped-card.tsx";
import { PhoneThemeProposal } from "./theme-proposal.tsx";
import "../asks/asks.css";
import "./agent.css";

const noIds: ReadonlySet<string> = new Set();

function WithBar({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <main className="main ph-screen" data-ph-scroll>
      <PhoneTop title={t("phoneScreens.nav.agent")} />
      {children}
    </main>
  );
}

function AgentOff({ agent }: { agent: PersonalAgentState }) {
  const { t } = useI18n();
  const update = useUpdateAgent();
  return (
    <WithBar>
      <PhoneBlank
        icon={<RastroSeal size={88} radius={999} />}
        title={t("personalAgent.home")}
        text={t("personalAgent.off.lead", { time: agent.schedule.briefTime, hours: agent.schedule.everyHours })}
      >
        <button
          type="button"
          className="ph-bt go"
          disabled={update.isPending}
          onClick={() =>
            update.mutate({ status: "on" }, { onSuccess: () => feel("done"), onError: () => feel("wrong") })
          }
          data-el="agent-start"
        >
          {t("personalAgent.off.start")}
        </button>
        {update.isError ? (
          <p className="ph-error" role="alert">
            {t("personalAgent.off.failed")}
          </p>
        ) : null}
      </PhoneBlank>
    </WithBar>
  );
}

function AgentHome({ agent, home, offline }: { agent: PersonalAgentState; home: string; offline: boolean }) {
  const { t } = useI18n();
  const undo = useUndo();
  const openArtifact = useOpenArtifact();
  const done = useMemo(() => agent.done.filter((entry) => entry.conversationId === home), [agent.done, home]);
  const live = agent.now.find((item) => item.conversationId === home);
  const proposal = agent.themeProposal?.conversationId === home ? agent.themeProposal : null;
  const works = agent.status === "on" && !agent.overCap;
  return (
    <PhoneAgentThread
      key={home}
      conversationId={home}
      subjects={agent.subjects}
      briefTime={agent.schedule.briefTime}
      notes={[]}
      done={done}
      approvalIds={noIds}
      sources={[]}
      placeholder={t("phoneScreens.agent.reply")}
      emptyText={t("personalAgent.emptyThread")}
      undo={undo}
      offline={offline}
      room={{
        top: (collapsed) => <AgentTop agent={agent} live={live} offline={offline} collapsed={collapsed} />,
        over: openArtifact ? (
          <AgentArtifactAside conversationId={home} artifactId={openArtifact} pane={FileSheet} />
        ) : null,
      }}
      after={({ idle }) => (
        <>
          {proposal ? <PhoneThemeProposal key={proposal.id} proposal={proposal} subjects={agent.subjects} /> : null}
          <ThemeRemoved />
          <HeldCards agent={agent} />
          <StoppedCard agent={agent} />
          {idle && works && !offline && !proposal && agent.now.length === 0 ? <LookNow /> : null}
        </>
      )}
    />
  );
}

export function PhoneAgentScreen() {
  const { t } = useI18n();
  const agent = usePersonalAgent();
  const offline = useOffline();
  const state = agent.data;
  if (state) {
    if (state.status === "off" || !state.homeConversationId) return <AgentOff agent={state} />;
    return <AgentHome agent={state} home={state.homeConversationId} offline={offline} />;
  }
  if (offline)
    return (
      <WithBar>
        <PhoneBlank
          icon={<CloudSlashIcon size={30} weight="bold" />}
          title={t("phoneScreens.offline")}
          text={t("phoneScreens.agent.offlineHelp")}
        />
      </WithBar>
    );
  if (agent.isLoading) return <PhoneAgentLoading menu={<MenuOpener />} />;
  return (
    <WithBar>
      <PhoneListError
        error={agent.error}
        title={t("phoneScreens.agent.failed")}
        text={t("phoneScreens.agent.failedHelp")}
        onRetry={() => agent.refetch()}
      />
    </WithBar>
  );
}
