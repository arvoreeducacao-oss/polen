import { CircleNotchIcon, EarIcon, XIcon } from "@phosphor-icons/react";
import {
  MicrophoneIcon,
  MicrophoneSlashIcon,
  PlugIcon,
  PowerIcon,
  WarningCircleIcon,
  WaveformIcon,
} from "../../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Link, useSearchParams } from "react-router";
import { AgentVoiceNews } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { EmptyState, ErrorState, Loading } from "../../../components/states.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { AgentMark } from "../../../phone/agent-mark.tsx";
import { useCameToCall } from "../../../phone/call/use-call.ts";
import { HeadedOnPhone, PlainScreen } from "../../../phone/plain-screen.tsx";
import { openMicrophone } from "../../../lib/microphone.ts";
import { useScreenAwake } from "../../../lib/screen-awake.ts";
import type { Caption } from "../../work/voice/realtime-session.ts";
import { agentVoiceApi, agentVoiceKey, useAgentVoice } from "./api.ts";
import { AgentLiveSession, type LiveSessionError } from "./live-session.ts";

type Phase = "idle" | "connecting" | "live";

function useAgentNews(on: boolean, onNews: (news: AgentVoiceNews) => void) {
  const latest = useRef(onNews);
  latest.current = onNews;
  useEffect(() => {
    if (!on) return;
    const source = new EventSource("/api/agent/voice/events");
    source.addEventListener("news", (event: MessageEvent<string>) => {
      try {
        const parsed = AgentVoiceNews.safeParse(JSON.parse(event.data));
        if (parsed.success) latest.current(parsed.data);
      } catch {
        return;
      }
    });
    return () => source.close();
  }, [on]);
}

export function AgentVoiceScreen() {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const status = useAgentVoice();
  const [params, setParams] = useSearchParams();
  const say = params.get("say");
  const talksFirst = useCameToCall() && !say;
  const [armed, setArmed] = useState(false);
  const [arming, setArming] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [working, setWorking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [level, setLevel] = useState(0);
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [error, setError] = useState<LiveSessionError | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const session = useRef<AgentLiveSession | null>(null);

  useScreenAwake(armed);

  useEffect(
    () => () => {
      session.current?.stop();
      void audio.current?.close();
    },
    [],
  );

  const talk = useCallback(
    async (messageId?: string) => {
      const context = audio.current;
      if (!context || session.current) return;
      await context.resume().catch(() => undefined);
      setError(null);
      setCaptions([]);
      setMuted(false);
      setPhase("connecting");
      const created = new AgentLiveSession(context, {
        onCaptions: (update) => setCaptions(update),
        onLevel: setLevel,
        onWorking: setWorking,
        onLive: () => setPhase("live"),
        onEnded: () => {
          session.current = null;
          setPhase("idle");
          setWorking(false);
        },
        onError: (code) => {
          session.current = null;
          setPhase("idle");
          setWorking(false);
          setError(code);
        },
      });
      session.current = created;
      await created.start({ locale, ...(messageId ? { messageId } : {}) });
    },
    [locale],
  );

  useAgentNews(armed, (news) => {
    if (session.current) session.current.say(news);
    else void talk(news.messageId);
  });

  const arm = async () => {
    setArming(true);
    setError(null);
    try {
      const context = audio.current ?? new AudioContext();
      audio.current = context;
      await context.resume();
      const { stream } = await openMicrophone();
      for (const track of stream.getTracks()) track.stop();
    } catch {
      setArming(false);
      setError("microphone");
      return;
    }
    if (!status.data?.voice.enabled) {
      const saved = await agentVoiceApi.setEnabled(true).catch(() => null);
      if (saved) client.setQueryData(agentVoiceKey, saved);
    }
    setArming(false);
    setArmed(true);
    if (say) {
      setParams({}, { replace: true });
      void talk(say);
    } else if (talksFirst) void talk();
  };

  const disarm = async () => {
    session.current?.stop();
    setArmed(false);
    const saved = await agentVoiceApi.setEnabled(false).catch(() => null);
    if (saved) client.setQueryData(agentVoiceKey, saved);
  };

  if (status.isLoading)
    return (
      <HeadedOnPhone title={t("personalAgent.voice.title")}>
        <Loading />
      </HeadedOnPhone>
    );
  if (status.error)
    return (
      <HeadedOnPhone title={t("personalAgent.voice.title")}>
        <ErrorState error={status.error} onRetry={() => void status.refetch()} />
      </HeadedOnPhone>
    );
  const voice = status.data?.voice;
  if (voice && !voice.allowed) {
    return (
      <PlainScreen title={t("personalAgent.voice.title")}>
        <EmptyState icon={<WaveformIcon size={26} />} title={t("personalAgent.voice.notAllowed")}>
          <p className="sub2">{t("personalAgent.voice.notAllowedHelp")}</p>
        </EmptyState>
      </PlainScreen>
    );
  }
  if (!voice?.available) {
    return (
      <PlainScreen title={t("personalAgent.voice.title")}>
        <EmptyState icon={<WaveformIcon size={26} />} title={t("personalAgent.voice.noKey")}>
          <p className="sub2">{t("personalAgent.voice.noKeyHelp")}</p>
          <Link className="btn p" to="/connect">
            <PlugIcon size={15} />
            {t("personalAgent.voice.connect")}
          </Link>
        </EmptyState>
      </PlainScreen>
    );
  }
  if (!voice.agentOn) {
    return (
      <PlainScreen title={t("personalAgent.voice.title")}>
        <EmptyState icon={<AgentMark of="person" size={26} />} title={t("personalAgent.voice.agentOff")}>
          <p className="sub2">{t("personalAgent.voice.agentOffHelp")}</p>
          <Link className="btn p" to="/agents">
            {t("personalAgent.voice.openAgent")}
          </Link>
        </EmptyState>
      </PlainScreen>
    );
  }

  const live = phase === "live";
  const lastUser = [...captions].reverse().find((caption) => caption.role === "user");
  const lastAgent = [...captions].reverse().find((caption) => caption.role === "assistant");
  const orbStyle = { "--level": live ? level : 0 } as CSSProperties;

  return (
    <PlainScreen className="voice-main" title={t("personalAgent.voice.title")}>
      <div className="voice-stage">
        <div
          className={`voice-orb${live ? " live" : ""}${phase === "connecting" ? " connecting" : ""}`}
          style={orbStyle}
          aria-hidden="true"
        >
          <span className="voice-orb-halo" />
          <span className="voice-orb-core" />
        </div>
        <div className="voice-captions" aria-live="polite">
          {!armed && !error && !talksFirst ? (
            <p className="sub2 voice-hint">{t(say ? "personalAgent.voice.waiting" : "personalAgent.voice.armHint")}</p>
          ) : null}
          {armed && phase === "idle" && !error ? (
            <p className="sub2 voice-hint">{t("personalAgent.voice.listening")}</p>
          ) : null}
          {phase === "connecting" ? (
            <p className="sub2 voice-hint">
              <CircleNotchIcon size={14} className="spin" /> {t("personalAgent.voice.connecting")}
            </p>
          ) : null}
          {working ? (
            <p className="sub2 voice-hint">
              <CircleNotchIcon size={14} className="spin" /> {t("personalAgent.voice.working")}
            </p>
          ) : null}
          {live && lastUser ? (
            <div className="voice-line">
              <span className="faint">{t("personalAgent.voice.you")}</span>
              <p className="voice-user">{lastUser.text}</p>
            </div>
          ) : null}
          {live && lastAgent ? (
            <div className="voice-line">
              <span className="faint">{t("personalAgent.voice.agent")}</span>
              <p className={`voice-assistant${lastAgent.final ? "" : " cursor"}`}>{lastAgent.text}</p>
            </div>
          ) : null}
          {error ? (
            <div className="notice error voice-error" role="alert">
              <WarningCircleIcon size={18} />
              <div className="nx">{t(`personalAgent.voice.error.${error}` as MessageKey)}</div>
            </div>
          ) : null}
        </div>
      </div>
      <div className="voice-controls">
        {!armed ? (
          <button className="btn p voice-start" onClick={() => void arm()} disabled={arming}>
            {arming ? (
              <CircleNotchIcon size={16} className="spin" />
            ) : talksFirst ? (
              <WaveformIcon size={16} />
            ) : (
              <EarIcon size={16} />
            )}
            {t(say ? "personalAgent.voice.hear" : talksFirst ? "personalAgent.voice.talk" : "personalAgent.voice.arm")}
          </button>
        ) : live || phase === "connecting" ? (
          <>
            <button
              className={`voice-round${muted ? " active" : ""}`}
              aria-pressed={muted}
              aria-label={muted ? t("personalAgent.voice.unmute") : t("personalAgent.voice.mute")}
              title={muted ? t("personalAgent.voice.unmute") : t("personalAgent.voice.mute")}
              onClick={() => {
                session.current?.setMuted(!muted);
                setMuted(!muted);
              }}
            >
              {muted ? <MicrophoneSlashIcon size={20} /> : <MicrophoneIcon size={20} />}
            </button>
            <button className="voice-end" onClick={() => session.current?.stop()}>
              <XIcon size={18} />
              {t("personalAgent.voice.end")}
            </button>
          </>
        ) : (
          <>
            <button className="btn p voice-start" onClick={() => void talk()}>
              <WaveformIcon size={16} />
              {t("personalAgent.voice.talk")}
            </button>
            <button className="btn" onClick={() => void disarm()}>
              <PowerIcon size={16} />
              {t("personalAgent.voice.disarm")}
            </button>
          </>
        )}
      </div>
    </PlainScreen>
  );
}
