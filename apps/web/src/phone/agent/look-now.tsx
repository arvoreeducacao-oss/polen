import { useI18n } from "../../lib/i18n.tsx";
import { agentErrorCode, personalAgentApi, useAgentMutation } from "../../screens/agents/personal/api.ts";
import { feel } from "../touch.ts";

export function LookNow({ main = false }: { main?: boolean }) {
  const { t } = useI18n();
  const run = useAgentMutation(personalAgentApi.run);
  return (
    <div className="ph-look-now">
      <button
        type="button"
        className={main ? "ph-bt go" : "ph-bt"}
        disabled={run.isPending}
        onClick={() => {
          feel("tap");
          run.mutate("check", { onError: () => feel("wrong") });
        }}
        data-el="look-now"
      >
        {t("personalAgent.now.checkNow")}
      </button>
      {run.isError ? (
        <p className="ph-error" role="alert">
          {t(`personalAgent.error.${agentErrorCode(run.error)}`)}
        </p>
      ) : null}
    </div>
  );
}
