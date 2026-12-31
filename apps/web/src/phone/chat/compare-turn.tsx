import { CheckIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { modelDisplayName, type Message } from "@polen/shared";
import { modelLogo, ProviderLogo } from "../../components/brand.tsx";
import { AssistantMessage } from "../../components/message-view.tsx";
import { api } from "../../lib/api.ts";
import { formatMessageTime, useI18n } from "../../lib/i18n.tsx";
import { useModels } from "../../lib/queries.ts";
import { announceItemHold, feel } from "../touch.ts";
import { PhoneSteps } from "./steps.tsx";

function Answer({ message, conversationId }: { message: Message; conversationId: string }) {
  const { t, locale } = useI18n();
  const connections = useModels().data?.connections ?? [];
  const [failed, setFailed] = useState(false);
  const connection = connections.find((item) => item.id === message.model?.connectionId);
  const name = message.modelLabel
    ? modelDisplayName(message.modelLabel, message.model?.modelId ?? message.modelLabel)
    : t("app.name");
  const chosen = message.chosen === true;
  const choose = async () => {
    setFailed(false);
    try {
      await api.choose(conversationId, message.id);
      feel("done");
    } catch {
      feel("wrong");
      setFailed(true);
    }
  };
  return (
    <li className="ph-compare-one" data-chosen={chosen || undefined}>
      <div className="ph-compare-who">
        {connection ? (
          <ProviderLogo
            provider={message.model ? modelLogo(message.model.modelId, connection.provider) : connection.provider}
            size={18}
          />
        ) : null}
        <b className="ph-cut">{name}</b>
        <span className="ph-grow" />
        <time dateTime={message.finishedAt ?? message.createdAt}>
          {formatMessageTime(locale, message.finishedAt ?? message.createdAt)}
        </time>
      </div>
      <div className="ph-compare-text" onPointerDown={announceItemHold}>
        <AssistantMessage message={message} compact steps={<PhoneSteps message={message} />} />
      </div>
      {failed ? (
        <p className="ph-error" role="alert">
          {t("common.somethingWrong")}
        </p>
      ) : null}
      {message.status === "streaming" ? null : (
        <button type="button" className="ph-bt full" aria-pressed={chosen} onClick={() => void choose()}>
          {chosen ? <CheckIcon size={18} weight="bold" aria-hidden="true" /> : null}
          {t(chosen ? "chat.compareKept" : "chat.continueWithThis")}
        </button>
      )}
    </li>
  );
}

export function CompareTurn({ messages, conversationId }: { messages: Message[]; conversationId: string }) {
  const { t } = useI18n();
  return (
    <section className="ph-compare" aria-label={t("chat.compareTitle")}>
      <p className="ph-compare-help">{t("chat.compareHelp")}</p>
      <ul className="ph-compare-pages">
        {messages.map((message) => (
          <Answer key={message.id} message={message} conversationId={conversationId} />
        ))}
      </ul>
    </section>
  );
}
