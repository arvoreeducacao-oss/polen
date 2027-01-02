import { CaretRightIcon } from "@phosphor-icons/react";
import { WifiSlashIcon } from "../../components/icons.tsx";
import { useEffect, useMemo, useState, type RefObject } from "react";
import { Link } from "react-router";
import type { AgentNow, PersonalAgentState } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useStatusLine } from "../../screens/agents/personal/use-status-line.ts";
import { CallButton } from "../call/call-button.tsx";
import { MenuOpener } from "../menu/menu-opener.tsx";
import { feel } from "../touch.ts";
import { AgentName } from "./agent-loading.tsx";
import { GlanceLine } from "./glance-line.tsx";
import { livePath, settingsPath } from "./paths.ts";
import { openSubjects, stripCards } from "./subject-glance.ts";

const topSlack = 40;

export function useAtTop(scroller: RefObject<HTMLElement | null>, key: string | null): boolean {
  const [atTop, setAtTop] = useState(true);
  useEffect(() => {
    const element = scroller.current;
    if (!key || !element) return;
    const look = () => setAtTop(element.scrollTop < topSlack);
    look();
    element.addEventListener("scroll", look, { passive: true });
    return () => element.removeEventListener("scroll", look);
  }, [scroller, key]);
  return atTop;
}

function StatusLine({ agent, live }: { agent: PersonalAgentState; live: AgentNow | undefined }) {
  const { t } = useI18n();
  const status = useStatusLine(agent, "phoneScreens.agent.onNext");
  const stopped = agent.status === "paused" || agent.overCap;
  return (
    <Link
      className="ph-agent-status"
      to={live ? livePath(live.conversationId) : settingsPath}
      draggable={false}
      onClick={() => feel("tap")}
      data-el="agent-status"
    >
      {live ? (
        <span className="ph-spin" aria-hidden="true" />
      ) : (
        <span className={stopped ? "ph-dot need" : "ph-dot on"} aria-hidden="true" />
      )}
      <span className="ph-cut">{live ? live.title || t("personalAgent.state.working") : status}</span>
      <CaretRightIcon size={12} weight="bold" className="ph-faint" aria-hidden="true" />
    </Link>
  );
}

function SubjectStrip({ agent, hidden }: { agent: PersonalAgentState; hidden: boolean }) {
  const { t } = useI18n();
  const cards = useMemo(() => stripCards(agent), [agent]);
  return (
    <section className="ph-strip" data-hidden={hidden} aria-labelledby="ph-strip" data-el="agent-subjects">
      <div className="ph-section">
        <h2 id="ph-strip">
          {t("personalAgent.subjects")} <span className="ph-section-count">{openSubjects(agent)}</span>
        </h2>
        <Link className="ph-section-go" to="/agents/me/subjects" draggable={false} onClick={() => feel("tap")}>
          {t("phoneScreens.seeAll")}
        </Link>
      </div>
      {cards.length > 0 ? (
        <ul className="ph-strip-cards">
          {cards.map((card) => (
            <li key={card.id}>
              <Link className="ph-strip-card" to={card.to} draggable={false} onClick={() => feel("tap")}>
                <span className="ph-strip-title ph-cut">
                  {card.emoji ? <span aria-hidden="true">{card.emoji} </span> : null}
                  {card.title}
                </span>
                <GlanceLine glance={card} />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function AgentTop({
  agent,
  live,
  offline,
  collapsed,
}: {
  agent: PersonalAgentState;
  live: AgentNow | undefined;
  offline: boolean;
  collapsed: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      <div className="ph-agent-head">
        <AgentName
          menu={<MenuOpener />}
          status={
            offline ? (
              <p className="ph-agent-status" role="status">
                <WifiSlashIcon size={14} weight="bold" aria-hidden="true" />
                <span className="ph-cut">{t("phoneScreens.offline")}</span>
              </p>
            ) : (
              <StatusLine agent={agent} live={live} />
            )
          }
        >
          {offline ? null : <CallButton />}
        </AgentName>
      </div>
      {offline ? null : <SubjectStrip agent={agent} hidden={collapsed} />}
    </>
  );
}
