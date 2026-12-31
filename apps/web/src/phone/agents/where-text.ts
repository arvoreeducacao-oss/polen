import { useI18n } from "../../lib/i18n.tsx";
import type { WherePlace } from "../../screens/agents/model.ts";

export function useWhereText(): (places: readonly WherePlace[]) => string {
  const { t } = useI18n();
  return (places) => {
    if (places.length === 0) return t("agents.where.none");
    return places
      .map((place) => {
        if (place.kind === "slack") return place.label;
        return t(place.kind === "whatsapp" ? "agents.where.whatsapp" : "agents.where.api");
      })
      .join(", ");
  };
}
