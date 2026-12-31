import { Link } from "react-router";
import type { PersonalAgentState } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useUpdateAgent } from "../../screens/agents/personal/api.ts";
import { microsToDollars } from "../../screens/personalize/api.ts";
import { feel } from "../touch.ts";
import { settingsPath } from "./paths.ts";

export function StoppedCard({ agent, onChangeLimit }: { agent: PersonalAgentState; onChangeLimit?: () => void }) {
  const { t } = useI18n();
  const update = useUpdateAgent();
  if (agent.status === "paused")
    return (
      <section className="ph-ask" role="status" data-el="agent-paused">
        <h2>{t("personalAgent.status.paused")}</h2>
        <p className="ph-ask-note">{t("personalAgent.paused.lead")}</p>
        {update.isError ? (
          <p className="ph-ask-failed" role="alert">
            {t("personalAgent.off.failed")}
          </p>
        ) : null}
        <button
          type="button"
          className="ph-bt go full"
          disabled={update.isPending}
          onClick={() =>
            update.mutate({ status: "on" }, { onSuccess: () => feel("done"), onError: () => feel("wrong") })
          }
        >
          {t("personalAgent.paused.resume")}
        </button>
      </section>
    );
  if (!agent.overCap) return null;
  return (
    <section className="ph-ask" role="status" data-el="agent-over-cap">
      <h2>{t("personalAgent.overCap.lead", { cap: `US$ ${microsToDollars(agent.capMicros)}` })}</h2>
      {onChangeLimit ? (
        <button
          type="button"
          className="ph-bt go full"
          aria-haspopup="dialog"
          onClick={() => {
            feel("tap");
            onChangeLimit();
          }}
        >
          {t("phoneScreens.agent.changeLimit")}
        </button>
      ) : (
        <Link className="ph-bt go full" to={settingsPath} onClick={() => feel("tap")}>
          {t("phoneScreens.agent.changeLimit")}
        </Link>
      )}
    </section>
  );
}
