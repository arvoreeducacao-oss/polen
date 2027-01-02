import { CheckIcon, DotsThreeIcon, type Icon } from "@phosphor-icons/react";
import { CopyIcon, SpeakerHighIcon, ThumbsDownIcon, ThumbsUpIcon } from "../../components/icons.tsx";
import { useState } from "react";
import type { Approval, Message } from "@polen/shared";
import { answerText, useCopied, useReadAloud } from "../../components/answer.ts";
import { AssistantMessage, type AssistantActions } from "../../components/message-view.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { Decisions } from "../asks/decisions.tsx";
import { announceItemHold, feel, type Touch } from "../touch.ts";
import { AnswerSheet } from "./answer-sheet.tsx";
import { PhoneSteps } from "./steps.tsx";

function FootButton({
  icon: ButtonIcon,
  label,
  pressed,
  touch = "tap",
  onPress,
}: {
  icon: Icon;
  label: string;
  pressed?: boolean;
  touch?: Touch;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      className="ph-hit"
      aria-label={label}
      aria-pressed={pressed}
      onClick={() => {
        feel(touch);
        onPress();
      }}
    >
      <ButtonIcon size={21} weight={pressed ? "fill" : "bold"} aria-hidden="true" />
    </button>
  );
}

function AnswerFoot({ message, actions }: { message: Message; actions: AssistantActions }) {
  const { t } = useI18n();
  const text = answerText(message);
  const { copied, copy } = useCopied(text);
  const { canRead, reading, toggleReading } = useReadAloud(text);
  const [more, setMore] = useState(false);
  const { onFeedback } = actions;
  return (
    <div className="ph-answer-foot">
      {text.trim() ? (
        <FootButton
          icon={copied ? CheckIcon : CopyIcon}
          label={t(copied ? "common.copied" : "chat.copy")}
          touch="done"
          onPress={copy}
        />
      ) : null}
      {canRead ? (
        <FootButton
          icon={SpeakerHighIcon}
          label={t(reading ? "chat.stopReading" : "chat.readAloud")}
          pressed={reading}
          onPress={toggleReading}
        />
      ) : null}
      {onFeedback && message.status !== "error" ? (
        <>
          <FootButton
            icon={ThumbsUpIcon}
            label={t("chat.feedbackUp")}
            pressed={message.feedback === "up"}
            touch="pick"
            onPress={() => onFeedback(message.feedback === "up" ? null : "up")}
          />
          <FootButton
            icon={ThumbsDownIcon}
            label={t("chat.feedbackDown")}
            pressed={message.feedback === "down"}
            touch="pick"
            onPress={() => onFeedback(message.feedback === "down" ? null : "down")}
          />
        </>
      ) : null}
      <FootButton icon={DotsThreeIcon} label={t("phoneScreens.chat.answerMore")} onPress={() => setMore(true)} />
      {more ? (
        <AnswerSheet
          message={message}
          versions={actions.versions}
          onSelectVersion={actions.onSelectVersion}
          onRetry={actions.onRetry}
          onBranch={actions.onBranch}
          onClose={() => setMore(false)}
        />
      ) : null}
    </div>
  );
}

export function AnswerTurn({
  message,
  actions,
  decided,
  errorShownBelow,
}: {
  message: Message;
  actions: AssistantActions;
  decided: Approval[];
  errorShownBelow: boolean;
}) {
  return (
    <div className="ph-answer" onPointerDown={announceItemHold}>
      <AssistantMessage
        message={message}
        errorShownBelow={errorShownBelow}
        {...actions}
        steps={
          <>
            <PhoneSteps message={message} />
            <Decisions decided={decided} />
          </>
        }
        foot={message.status === "streaming" ? null : <AnswerFoot message={message} actions={actions} />}
      />
    </div>
  );
}
