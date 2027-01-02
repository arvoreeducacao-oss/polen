import { PauseIcon } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { AgentNow } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import {
  agentBrowserApi,
  agentConversationPath,
  agentErrorCode,
  personalAgentApi,
  useAgentBrowserSessions,
  useAgentMutation,
} from "../../screens/agents/personal/api.ts";
import { siteOf } from "../../screens/agents/personal/live-browser.tsx";
import { useBrowserFrame, useGiveBack } from "../../screens/agents/personal/use-live-browser.ts";
import { ArrowsOutSimpleIcon, ChatIcon, HandPointingIcon, LockSimpleIcon } from "../../components/icons.tsx";
import { PhoneRoom, RoomButton } from "../room.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { InsideLoading } from "./inside-loading.tsx";
import { LookNow } from "./look-now.tsx";
import { PageControl } from "./page-control.tsx";
import { settingsPath } from "./paths.ts";
import { StoppedCard } from "./stopped-card.tsx";
import { workGlance, workName } from "./subject-glance.ts";
import { LeadPart } from "./subject-parts.tsx";
import { nextSteps, workSteps } from "./subject-work.ts";
import { WithAgent, type ReadyAgent } from "./with-agent.tsx";
import { WorkSteps } from "./work-steps.tsx";
import "../../screens/agents/personal/personal-agent.css";
import "../asks/asks.css";
import "../chat/chat.css";
import "./agent.css";

const pictureMs = 2000;
const minuteMs = 60_000;

function LiveLine({ now }: { now: AgentNow }) {
  const { t, plural } = useI18n();
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(now.startedAt)) / minuteMs));
  return (
    <div className="ph-inside-line">
      <span className="ph-strip-line">
        <span className="ph-dot on" aria-hidden="true" />
        <span className="ph-cut">
          {t("personalAgent.browser.live")}, {plural("personalAgent.now.started", minutes)}
        </span>
      </span>
    </div>
  );
}

function PagePicture({ conversationId, onOpen }: { conversationId: string; onOpen: () => void }) {
  const { t } = useI18n();
  const frame = useBrowserFrame(conversationId, pictureMs);
  if (!frame.data)
    return (
      <div className={frame.isError ? "ph-page-picture empty" : "ph-page-picture empty skeleton"} role="status">
        <span className={frame.isError ? undefined : "sr-only"}>
          {t(frame.isError ? "personalAgent.browser.gone" : "personalAgent.browser.loading")}
        </span>
      </div>
    );
  const site = siteOf(frame.data.url);
  return (
    <button
      type="button"
      className="ph-page-picture"
      aria-label={`${t("personalAgent.browser.expand")}: ${t("personalAgent.browser.view", { site })}`}
      aria-haspopup="dialog"
      onClick={onOpen}
      data-el="live-browser"
    >
      <span className="ph-page-site">
        <LockSimpleIcon size={14} weight="fill" aria-hidden="true" />
        <span className="ph-cut ph-grow">{site}</span>
        <ArrowsOutSimpleIcon size={16} weight="bold" aria-hidden="true" />
      </span>
      <img src={frame.data.image} alt="" draggable={false} />
    </button>
  );
}

function useLiveActions(agent: ReadyAgent, conversationId: string, onHeld: () => void) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const stop = useAgentMutation(personalAgentApi.stop);
  const hold = useAgentMutation(agentBrowserApi.hold);
  const wrong = () => feel("wrong");
  const error = stop.error ?? hold.error;
  return {
    busy: stop.isPending || hold.isPending,
    failed: error ? t(`personalAgent.error.${agentErrorCode(error)}`) : null,
    pause: () => {
      feel("hold");
      stop.mutate(conversationId, { onError: wrong });
    },
    takeOver: (withPage: boolean) => {
      feel("hold");
      if (withPage) return hold.mutate(conversationId, { onSuccess: onHeld, onError: wrong });
      stop.mutate(conversationId, {
        onError: wrong,
        onSuccess: () => navigate(agentConversationPath(agent, conversationId) ?? "/agents", { replace: true }),
      });
    },
  };
}

function Live({ agent, conversationId, offline }: { agent: ReadyAgent; conversationId: string; offline: boolean }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const session = (useAgentBrowserSessions(!offline).data ?? []).find((item) => item.conversationId === conversationId);
  const held = session?.held ?? false;
  const now = agent.now.find((item) => item.conversationId === conversationId);
  const { busy, failed, pause, takeOver } = useLiveActions(agent, conversationId, () => setOpen(true));
  const { giveBack, givingBack } = useGiveBack(conversationId, () => setOpen(false));
  const returnPage = async () => {
    const back = await giveBack();
    feel(back ? "done" : "wrong");
    if (!back) showToast({ text: t("personalAgent.browser.failed") });
  };
  const name = workName(agent, conversationId);
  const steps = useMemo(() => {
    if (!now) return [];
    const done = agent.done.filter((entry) => entry.conversationId === conversationId && entry.at >= now.startedAt);
    return workSteps({ done, glance: workGlance(now, now.title || name || ""), upcoming: [] });
  }, [agent.done, conversationId, now, name]);
  const works = agent.status === "on" && !agent.overCap;
  const talk = agentConversationPath(agent, conversationId);
  const dock = held ? (
    <div className="ph-pair-dock">
      <button
        type="button"
        className="ph-bt ph-glass"
        disabled={offline}
        onClick={() => {
          feel("tap");
          setOpen(true);
        }}
      >
        {t("phoneScreens.agent.live.openPage")}
      </button>
      <button
        type="button"
        className="ph-bt go"
        disabled={offline || givingBack}
        onClick={() => void returnPage()}
        data-el="give-back"
      >
        {t("personalAgent.browser.giveBack")}
      </button>
    </div>
  ) : now ? (
    <div className="ph-pair-dock">
      <button type="button" className="ph-bt ph-glass" disabled={offline || busy} onClick={pause} data-el="pause">
        <PauseIcon size={20} weight="fill" aria-hidden="true" />
        {t("personalAgent.now.pause")}
      </button>
      <button
        type="button"
        className="ph-bt ph-glass"
        disabled={offline || busy}
        onClick={() => takeOver(session !== undefined)}
        data-el="take-over"
      >
        <HandPointingIcon size={20} weight="fill" aria-hidden="true" />
        {t("personalAgent.now.takeOver")}
      </button>
    </div>
  ) : null;
  return (
    <PhoneRoom
      parent="/agents"
      className="ph-agent"
      dock={dock}
      actions={
        talk ? (
          <RoomButton
            label={t("phoneScreens.agent.live.openTalk")}
            onClick={() => {
              feel("tap");
              void navigate(talk);
            }}
          >
            <ChatIcon size={22} weight="fill" aria-hidden="true" />
          </RoomButton>
        ) : null
      }
    >
      <div className="ph-thread">
        <div className="ph-lead" data-el="live-work">
          <h1 className="ph-inside-name">
            {now || held
              ? now?.title || name || t("personalAgent.state.working")
              : t(works ? "personalAgent.now.idle" : "personalAgent.home")}
          </h1>
          {held ? (
            <div className="ph-inside-line">
              <span className="ph-strip-line">
                <span className="ph-dot need" aria-hidden="true" />
                {t("personalAgent.browser.held")}
              </span>
            </div>
          ) : now ? (
            <LiveLine now={now} />
          ) : null}
          {session ? (
            <PagePicture
              conversationId={conversationId}
              onOpen={() => {
                feel("tap");
                setOpen(true);
              }}
            />
          ) : null}
          <WorkSteps steps={steps} timeZone={agent.timeZone} />
          {failed ? (
            <p className="ph-error" role="alert">
              {failed}
            </p>
          ) : null}
          {now || held ? null : works ? <LookNow main /> : <StoppedCard agent={agent} />}
          <LeadPart
            title={t("personalAgent.next.title")}
            end={
              <Link className="ph-section-go" to={settingsPath} onClick={() => feel("tap")}>
                {t("phoneScreens.agent.live.settings")}
              </Link>
            }
          >
            {agent.upcoming.length > 0 ? (
              <WorkSteps steps={nextSteps(agent.upcoming)} timeZone={agent.timeZone} />
            ) : (
              <p className="ph-help">{t("personalAgent.next.none")}</p>
            )}
          </LeadPart>
        </div>
      </div>
      {open && session ? (
        <PageControl conversationId={conversationId} held={held} onClose={() => setOpen(false)} />
      ) : null}
    </PhoneRoom>
  );
}

export function PhoneLiveScreen() {
  const { conversationId } = useParams();
  return (
    <WithAgent parent="/agents" loading={<InsideLoading parent="/agents" talks={false} />}>
      {(agent, offline) => {
        const shown = conversationId ?? agent.now[0]?.conversationId ?? agent.homeConversationId;
        return <Live key={shown} agent={agent} conversationId={shown} offline={offline} />;
      }}
    </WithAgent>
  );
}
