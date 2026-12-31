import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { quickAskFloatingParam } from "@polen/shared";
import { defaultSelection } from "../../components/model-picker.tsx";
import { prefersReducedMotion } from "../../components/motion.tsx";
import { releasePollen } from "../../components/pollen-burst.tsx";
import { RastroSeal } from "../../components/rastro.tsx";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useModels, useNewChatModel } from "../../lib/queries.ts";
import { chosenChatModel } from "../personalize/ai/chat-model.ts";
import { useAiJobs } from "../personalize/api.ts";
import "./quick.css";

type Status = "idle" | "sending" | "failed";
type Phase = "away" | "here" | "leaving" | "opening";

type QuickAskBridge = { enter: () => void; leave: () => Promise<void> };

declare global {
  interface Window {
    polenQuickAsk?: QuickAskBridge;
  }
}

const leaveMs = 120;
const openingMs = 200;
const grainLandsMs = 420;

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, prefersReducedMotion() ? 0 : ms));
}

function floatsOnTheScreen(): boolean {
  return new URLSearchParams(window.location.search).get(quickAskFloatingParam) === "1";
}

export function QuickAskScreen() {
  const { t } = useI18n();
  const models = useModels();
  const jobs = useAiJobs();
  const [text, setText] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const input = useRef<HTMLTextAreaElement>(null);
  const seal = useRef<HTMLSpanElement>(null);
  const [floating] = useState(floatsOnTheScreen);
  const [phase, setPhase] = useState<Phase>(floating ? "away" : "here");

  const start = useNewChatModel();
  const model = useMemo(() => {
    if (!models.data || jobs.isLoading || start.isFetching) return null;
    return (
      start.data?.selection ?? chosenChatModel(models.data.models, jobs.data) ?? defaultSelection(models.data.models)
    );
  }, [models.data, jobs.data, jobs.isLoading, start.data, start.isFetching]);

  const enter = useCallback(() => {
    setPhase("here");
    input.current?.focus();
  }, []);

  useEffect(() => {
    if (!floating) return;
    window.polenQuickAsk = {
      enter,
      leave: () => {
        setPhase((current) => (current === "opening" ? current : "leaving"));
        return pause(leaveMs);
      },
    };
    return () => {
      delete window.polenQuickAsk;
    };
  }, [floating, enter]);

  useEffect(() => {
    if (phase !== "here" || !floating) return;
    const timer = setTimeout(() => {
      if (seal.current) releasePollen(seal.current);
    }, grainLandsMs);
    return () => clearTimeout(timer);
  }, [phase, floating]);

  useEffect(() => {
    const wake = () => {
      if (document.visibilityState !== "visible") {
        if (floating) setPhase("away");
        return;
      }
      enter();
      setStatus((current) => (current === "sending" ? current : "idle"));
    };
    wake();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
    };
  }, [floating, enter]);

  const send = async () => {
    const question = text.trim();
    if (!question || !model || status === "sending") return;
    setStatus("sending");
    if (seal.current) releasePollen(seal.current);
    try {
      const { conversation } = await api.createConversation({ kind: "chat", model });
      await api.send(conversation.id, { text: question, attachmentIds: [], model });
      if (floating) {
        setPhase("opening");
        await pause(openingMs);
      }
      setText("");
      setStatus("idle");
      window.location.assign(`/c/${conversation.id}`);
    } catch {
      setStatus("failed");
    }
  };

  const hint =
    status === "sending"
      ? t("quick.sending")
      : status === "failed"
        ? t("quick.failed")
        : models.isLoading || jobs.isLoading
          ? t("quick.loading")
          : !model
            ? t("quick.noAi")
            : t("quick.hint");

  const card = (
    <main className="quick-ask" data-el="quick-ask">
      <div className="quick-ask-row">
        <span ref={seal} className="quick-ask-seal">
          <RastroSeal size={32} radius={10} />
        </span>
        <textarea
          ref={input}
          className="quick-ask-input"
          data-el="quick-ask-input"
          aria-label={t("quick.label")}
          placeholder={t("quick.placeholder")}
          rows={1}
          value={text}
          disabled={status === "sending"}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              window.close();
            }
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
        />
      </div>
      <p
        className={`quick-ask-hint${status === "failed" ? " err" : ""}`}
        role={status === "failed" ? "alert" : undefined}
      >
        {hint}
      </p>
    </main>
  );

  if (!floating) return card;
  return (
    <div
      className="quick-ask-stage"
      data-phase={phase}
      data-status={status}
      data-still={prefersReducedMotion() || undefined}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) window.close();
      }}
    >
      {card}
    </div>
  );
}
