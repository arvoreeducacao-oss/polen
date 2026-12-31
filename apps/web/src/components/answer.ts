import { useState } from "react";
import { formatUsd, modelDisplayName, type Message } from "@polen/shared";
import { useI18n } from "../lib/i18n.tsx";

export function answerText(message: Message): string {
  return message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");
}

export function useCopied(text: string): { copied: boolean; copy: () => void } {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return { copied, copy };
}

function speak(text: string, locale: string, onEnd: () => void): void {
  const utterance = new SpeechSynthesisUtterance(text.replace(/[#*_`>|]/g, " "));
  utterance.lang = locale;
  utterance.onend = onEnd;
  utterance.onerror = onEnd;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
}

export function useReadAloud(text: string): { canRead: boolean; reading: boolean; toggleReading: () => void } {
  const { locale } = useI18n();
  const [reading, setReading] = useState(false);
  const canRead = Boolean(text) && typeof window !== "undefined" && "speechSynthesis" in window;
  const toggleReading = () => {
    if (reading) {
      window.speechSynthesis.cancel();
      setReading(false);
      return;
    }
    setReading(true);
    speak(text, locale, () => setReading(false));
  };
  return { canRead, reading, toggleReading };
}

export function useAnswerFacts(message: Message): {
  modelName: string | null;
  usageText: string | null;
  metaText: string;
} {
  const { t, number } = useI18n();
  const usageText = message.usage
    ? [
        t("chat.usage", { tokens: number(message.usage.inputTokens + message.usage.outputTokens) }),
        message.usage.costMicros !== null ? formatUsd(message.usage.costMicros) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;
  const modelName = message.modelLabel
    ? modelDisplayName(message.modelLabel, message.model?.modelId ?? message.modelLabel)
    : null;
  return {
    modelName,
    usageText,
    metaText: [modelName, message.connectionLabel, usageText].filter(Boolean).join(" · "),
  };
}
