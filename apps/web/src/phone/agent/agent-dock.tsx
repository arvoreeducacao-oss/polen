import { ArrowDownIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";
import type { useAgentThread } from "../../screens/agents/personal/use-agent-thread.tsx";
import { useComposeLink } from "../../screens/home/compose-link.ts";
import { useCanCall, useOpenCall } from "../call/use-call.ts";
import { PhoneComposer } from "../composer/phone-composer.tsx";
import { feel } from "../touch.ts";
import { Quoting } from "./heard-bubble.tsx";

const noModel = { model: null, effort: null, compareWith: null };

export function AgentDock({
  chat,
  offline,
  placeholder,
  barred,
  act,
  acting,
}: {
  chat: ReturnType<typeof useAgentThread>;
  offline: boolean;
  placeholder: string;
  barred: boolean;
  act: ReactNode;
  acting: boolean;
}) {
  const { t } = useI18n();
  const fileOpen = useSearchParams()[0].has("artifact");
  const { draft, quote } = chat;
  const canCall = useCanCall();
  const openCall = useOpenCall();
  const { opening, shared } = useComposeLink();
  const jumps = chat.away && !acting;
  return (
    <>
      {act}
      <button
        type="button"
        className="ph-jump ph-glass"
        data-visible={jumps}
        aria-hidden={!jumps}
        tabIndex={jumps ? 0 : -1}
        onClick={() => {
          feel("tap");
          chat.scrollToBottom();
        }}
      >
        <ArrowDownIcon size={16} weight="bold" aria-hidden="true" />
        {t(chat.waiting.length > 0 ? "approvals.waitingChat" : "phoneScreens.chat.latest")}
      </button>
      <div className={barred ? "ph-bar-dock" : undefined} data-bar={!fileOpen}>
        <div ref={chat.dock} onInput={chat.typing}>
          {offline ? (
            <p className="ph-dock-note ph-dock-alone">{t("offline.replyLater")}</p>
          ) : (
            <PhoneComposer
              picker={noModel}
              onPickerChange={() => undefined}
              hidePicker
              hideTools
              ready
              insert={draft.key > 0 ? { id: draft.key, text: draft.text } : null}
              opening={opening}
              shared={shared}
              onSubmit={chat.submit}
              quote={quote ? <Quoting quote={quote} onClear={chat.clearQuote} /> : undefined}
              running={(chat.data?.running ?? false) && !chat.own}
              queuesWhileRunning
              onStop={chat.stop}
              placeholder={fileOpen ? t("phoneScreens.file.askChange") : placeholder}
              voicePath={chat.voicePath}
              onVoice={canCall ? openCall : undefined}
            />
          )}
        </div>
      </div>
    </>
  );
}
