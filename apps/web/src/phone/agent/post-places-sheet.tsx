import { XIcon } from "@phosphor-icons/react";
import { samePlace, type AgentPostPlace, type PersonalAgentState } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useUpdateAgent } from "../../screens/agents/personal/api.ts";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";
import { placeName } from "./settings-text.ts";

export function PostPlacesSheet({
  agent,
  offline,
  onClose,
}: {
  agent: PersonalAgentState;
  offline: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const update = useUpdateAgent();
  const remove = (place: AgentPostPlace) =>
    update.mutate(
      { postsAlone: agent.postsAlone.filter((kept) => !samePlace(kept, place)) },
      { onSuccess: () => feel("done"), onError: () => feel("wrong") },
    );
  const none = agent.postsAlone.length === 0;
  return (
    <Sheet title={t("personalAgent.settings.channels")} onClose={onClose}>
      <p className="ph-page-foot">
        {none
          ? t("personalAgent.settings.channelsEmpty", { label: t("personalAgent.card.alwaysChannel") })
          : t("personalAgent.settings.channelsHint")}
      </p>
      {none ? null : (
        <ul className="ph-post-places" data-el="posts-alone">
          {agent.postsAlone.map((place) => {
            const channel = placeName(place);
            return (
              <li key={`${place.connector}\u0000${place.channelId}`} className="ph-item">
                <span className="ph-grow">
                  <span className="ph-item-title ph-cut">{channel}</span>
                  <span className="ph-item-line">{place.app}</span>
                </span>
                <button
                  type="button"
                  className="ph-hit"
                  disabled={offline || update.isPending}
                  aria-label={t("personalAgent.settings.channelRemove", { channel })}
                  onClick={() => remove(place)}
                >
                  <XIcon size={20} weight="bold" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {update.isError ? (
        <p className="ph-error" role="alert">
          {t("personalAgent.settings.saveFailed")}
        </p>
      ) : null}
    </Sheet>
  );
}
