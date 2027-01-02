import { HourglassMediumIcon } from "../../components/icons.tsx";
import type { Connection, Message, ModelOption } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useLimitWords } from "../../screens/chat/limit-notice.tsx";
import { feel } from "../touch.ts";
import "./asks.css";

export function LimitCard({
  message,
  fallbacks,
  failed,
  onContinue,
}: {
  message: Message;
  fallbacks: ModelOption[];
  failed: Connection | undefined;
  onContinue: (option: ModelOption | null) => void;
}) {
  const { t } = useI18n();
  const { from, resets } = useLimitWords(message, failed);
  const reached = t("chat.limitTitle", { from });
  const goOn = (option: ModelOption | null) => {
    feel("done");
    onContinue(option);
  };
  return (
    <section className="ph-ask" role="status" data-el="phone-limit">
      {fallbacks.length > 0 ? (
        <p className="ph-ask-top">
          <HourglassMediumIcon size={18} weight="fill" aria-hidden="true" />
          <span className="ph-grow ph-cut">{reached}</span>
        </p>
      ) : null}
      <h2>{fallbacks.length > 0 ? t("phoneScreens.limit.title") : reached}</h2>
      <p className="ph-ask-note">
        {[resets, t(fallbacks.length > 0 ? "phoneScreens.limit.whole" : "chat.limitBodyNone")]
          .filter(Boolean)
          .join(" ")}
      </p>
      {fallbacks.slice(0, 2).map((option, index) => (
        <button
          key={`${option.connectionId}:${option.modelId}`}
          type="button"
          className={index === 0 ? "ph-bt go full" : "ph-bt full"}
          onClick={() => goOn(option)}
        >
          {t("chat.continueWith", { model: option.label })}
        </button>
      ))}
      {fallbacks.length > 0 ? (
        <button type="button" className="ph-ask-link ph-ask-other" onClick={() => goOn(null)}>
          {t("chat.alwaysSwitch")}
        </button>
      ) : null}
    </section>
  );
}
