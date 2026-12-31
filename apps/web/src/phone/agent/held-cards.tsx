import { Link } from "react-router";
import type { PersonalAgentState } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useAgentBrowserSessions } from "../../screens/agents/personal/api.ts";
import { feel } from "../touch.ts";
import { livePath } from "./paths.ts";
import { workName } from "./subject-glance.ts";

const heldMs = 15_000;

export function HeldCards({ agent, conversationId }: { agent: PersonalAgentState; conversationId?: string }) {
  const { t } = useI18n();
  const sessions = useAgentBrowserSessions(true, heldMs).data ?? [];
  const held = sessions.filter(
    (session) => session.held && (!conversationId || session.conversationId === conversationId),
  );
  return (
    <>
      {held.map((session) => (
        <section key={session.conversationId} className="ph-ask" role="status" data-el="held-work">
          <h2>{workName(agent, session.conversationId) ?? t("personalAgent.home")}</h2>
          <p className="ph-ask-note">{t("personalAgent.browser.held")}</p>
          <Link className="ph-bt go full" to={livePath(session.conversationId)} onClick={() => feel("tap")}>
            {t("phoneScreens.agent.live.openPage")}
          </Link>
        </section>
      ))}
    </>
  );
}
