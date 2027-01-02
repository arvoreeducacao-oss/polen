import { CaretDownIcon, CheckIcon, CircleNotchIcon, XIcon } from "@phosphor-icons/react";
import {
  ClosedCaptioningIcon,
  MicrophoneIcon,
  MicrophoneSlashIcon,
  MonitorArrowUpIcon,
  PlugIcon,
  SpeakerHighIcon,
  VideoCameraIcon,
  VideoCameraSlashIcon,
  WarningCircleIcon,
  WaveformIcon,
} from "../../../components/icons.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router";
import type { RealtimeVoice, VoiceConnection } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ProviderLogo } from "../../../components/brand.tsx";
import { EmptyState, ErrorState, Loading } from "../../../components/states.tsx";
import { request } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { HeadedOnPhone, PlainScreen } from "../../../phone/plain-screen.tsx";
import { keys } from "../../../lib/queries.ts";
import { usePopover } from "../shared/hooks.ts";
import { RealtimeSession, transcriptOf, type Caption, type SessionError } from "./realtime-session.ts";
import { MicrophonePicker } from "../../../components/microphone-picker.tsx";
import { Floating } from "../../../components/floating.tsx";
import { SelectMenu } from "../../../components/select-menu.tsx";

type Phase = "idle" | "connecting" | "live" | "ended";

const voiceApi = {
  options: () => request<{ connections: VoiceConnection[]; voices: RealtimeVoice[] }>("/api/voice/options"),
  save: (body: { connectionId: string; model: string; items: { role: "user" | "assistant"; text: string }[] }) =>
    request<{ conversationId: string }>("/api/voice/transcripts", { method: "POST", body: JSON.stringify(body) }),
};

export function modelTitle(model: string): string {
  const [first = "", second, ...rest] = model.split("-");
  const brand = first === "gpt" ? "GPT" : first;
  if (second && /^\d/.test(second)) return [`${brand}-${second}`, ...rest].join(" ");
  return [brand, ...(second ? [second] : []), ...rest].join(" ");
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function VoicePicker({
  voice,
  voices,
  onChange,
}: {
  voice: RealtimeVoice;
  voices: RealtimeVoice[];
  onChange: (voice: RealtimeVoice) => void;
}) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  return (
    <div className="pop-anchor" ref={ref}>
      <button
        className="btn sm voice-pick"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <SpeakerHighIcon size={15} />
        {t("work.voice.voice", { voice: capitalize(voice) })}
        <CaretDownIcon size={12} />
      </button>
      {open ? (
        <Floating
          anchor={ref}
          side="bottom"
          align="end"
          className="pop artifact-menu"
          role="menu"
          aria-label={t("work.voice.voiceLabel")}
          style={{ width: 180 }}
        >
          {voices.map((item) => (
            <button
              key={item}
              className={`menu-row${item === voice ? " on" : ""}`}
              role="menuitemradio"
              aria-checked={item === voice}
              onClick={() => {
                onChange(item);
                setOpen(false);
              }}
            >
              {item === voice ? <CheckIcon size={14} className="menu-check" /> : null}
              {capitalize(item)}
            </button>
          ))}
        </Floating>
      ) : null}
    </div>
  );
}

export function VoiceScreen() {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const options = useQuery({ queryKey: ["voice", "options"], queryFn: voiceApi.options });
  const [phase, setPhase] = useState<Phase>("idle");
  const [voice, setVoice] = useState<RealtimeVoice>("cedar");
  const [choice, setChoice] = useState<{ connectionId: string; model: string } | null>(null);
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [showCaptions, setShowCaptions] = useState(true);
  const [muted, setMuted] = useState(false);
  const [visual, setVisual] = useState<"camera" | "screen" | null>(null);
  const [error, setError] = useState<SessionError | null>(null);
  const [savedChat, setSavedChat] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const session = useRef<RealtimeSession | null>(null);
  const preview = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const first = options.data?.connections[0];
    if (!choice && first) setChoice({ connectionId: first.connectionId, model: first.defaultModel });
  }, [options.data, choice]);

  useEffect(() => () => session.current?.stop(), []);

  if (options.isLoading)
    return (
      <HeadedOnPhone title={t("work.voice.title")}>
        <Loading />
      </HeadedOnPhone>
    );
  if (options.error)
    return (
      <HeadedOnPhone title={t("work.voice.title")}>
        <ErrorState error={options.error} onRetry={() => void options.refetch()} />
      </HeadedOnPhone>
    );
  if (!options.data?.connections.length) {
    return (
      <PlainScreen title={t("work.voice.title")}>
        <EmptyState icon={<WaveformIcon size={26} />} title={t("work.voice.empty")}>
          <p className="sub2">{t("work.voice.emptyHelp")}</p>
          <Link className="btn p" to="/connect">
            <PlugIcon size={15} />
            {t("work.voice.connect")}
          </Link>
        </EmptyState>
      </PlainScreen>
    );
  }

  const connection = options.data.connections.find((item) => item.connectionId === choice?.connectionId);

  const start = async () => {
    if (!choice) return;
    setError(null);
    setSavedChat(null);
    setCaptions([]);
    setMuted(false);
    setVisual(null);
    setPhase("connecting");
    const created = new RealtimeSession({
      onCaptions: (update) => setCaptions(update),
      onLevel: setLevel,
      onError: (code) => {
        setError(code);
        if (code === "dropped") setPhase("ended");
        else setPhase("idle");
      },
      onLive: () => setPhase("live"),
    });
    session.current = created;
    await created.start({ connectionId: choice.connectionId, model: choice.model, voice, locale });
  };

  const end = async () => {
    session.current?.stop();
    session.current = null;
    setPhase("ended");
    setVisual(null);
    const items = transcriptOf(captions);
    if (!choice || items.length === 0) return;
    const saved = await voiceApi
      .save({ connectionId: choice.connectionId, model: choice.model, items })
      .catch(() => null);
    if (saved) {
      setSavedChat(saved.conversationId);
      void client.invalidateQueries({ queryKey: keys.conversations("recent") });
    }
  };

  const toggleVisual = async (kind: "camera" | "screen") => {
    const next = visual === kind ? null : kind;
    const stream = await session.current?.shareVisual(next);
    setVisual(stream ? next : null);
    if (preview.current) preview.current.srcObject = stream ?? null;
  };

  const lastUser = [...captions].reverse().find((caption) => caption.role === "user");
  const lastAssistant = [...captions].reverse().find((caption) => caption.role === "assistant");
  const live = phase === "live";
  const orbStyle = { "--level": live ? level : 0 } as CSSProperties;

  return (
    <PlainScreen className="voice-main" title={t("work.voice.title")}>
      <div className="top voice-top">
        <ProviderLogo provider="openai" />
        {choice ? (
          <SelectMenu
            className="voice-model-trigger"
            label={t("work.voice.model")}
            value={`${choice.connectionId}::${choice.model}`}
            disabled={phase === "connecting" || live}
            groups={options.data.connections.map((item) => ({
              label: item.label,
              options: item.models.map((model) => ({
                value: `${item.connectionId}::${model}`,
                label: modelTitle(model),
              })),
            }))}
            onChange={(value) => {
              const [connectionId, model] = value.split("::");
              if (connectionId && model) setChoice({ connectionId, model });
            }}
          />
        ) : null}
        <span className="tag api_key">{connection?.label ?? t("work.voice.keyTag")}</span>
        <span className="sp" />
        <MicrophonePicker variant="button" disabled={phase === "connecting" || live} />
        <VoicePicker
          voice={voice}
          voices={options.data.voices}
          onChange={(next) => {
            setVoice(next);
            session.current?.setVoice(next);
          }}
        />
        <button
          className={`ib${showCaptions ? " voice-on" : ""}`}
          aria-pressed={showCaptions}
          aria-label={t("work.voice.captions")}
          title={t("work.voice.captions")}
          onClick={() => setShowCaptions((value) => !value)}
        >
          <ClosedCaptioningIcon size={18} />
        </button>
      </div>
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
          {phase === "idle" && !error ? <p className="sub2 voice-hint">{t("work.voice.hint")}</p> : null}
          {phase === "connecting" ? (
            <p className="sub2 voice-hint">
              <CircleNotchIcon size={14} className="spin" /> {t("work.voice.connecting")}
            </p>
          ) : null}
          {live && !lastUser && !lastAssistant ? <p className="sub2 voice-hint">{t("work.voice.listening")}</p> : null}
          {showCaptions && lastUser ? (
            <div className="voice-line">
              <span className="faint">{t("work.voice.you")}</span>
              <p className="voice-user">{lastUser.text}</p>
            </div>
          ) : null}
          {showCaptions && lastAssistant ? (
            <div className="voice-line">
              <span className="faint">{t("work.voice.polen")}</span>
              <p className={`voice-assistant${lastAssistant.final ? "" : " cursor"}`}>{lastAssistant.text}</p>
            </div>
          ) : null}
          {error ? (
            <div className="notice error voice-error" role="alert">
              <WarningCircleIcon size={18} />
              <div className="nx">{t(`work.voice.error.${error}` as MessageKey)}</div>
            </div>
          ) : null}
          {phase === "ended" && savedChat ? (
            <p className="sub2 voice-hint">
              {t("work.voice.saved")}{" "}
              <Link to={`/c/${savedChat}`} className="accent">
                {t("work.voice.openChat")}
              </Link>
            </p>
          ) : null}
        </div>
        <video ref={preview} className={`voice-preview${visual ? " on" : ""}`} autoPlay muted playsInline />
      </div>
      <div className="voice-controls">
        {live ? (
          <>
            <button
              className={`voice-round${muted ? " active" : ""}`}
              aria-pressed={muted}
              aria-label={muted ? t("work.voice.unmute") : t("work.voice.mute")}
              title={muted ? t("work.voice.unmute") : t("work.voice.mute")}
              onClick={() => {
                session.current?.setMuted(!muted);
                setMuted(!muted);
              }}
            >
              {muted ? <MicrophoneSlashIcon size={20} /> : <MicrophoneIcon size={20} />}
            </button>
            <button
              className={`voice-round${visual === "camera" ? " active" : ""}`}
              aria-pressed={visual === "camera"}
              aria-label={visual === "camera" ? t("work.voice.cameraOff") : t("work.voice.camera")}
              title={visual === "camera" ? t("work.voice.cameraOff") : t("work.voice.camera")}
              onClick={() => void toggleVisual("camera")}
            >
              {visual === "camera" ? <VideoCameraSlashIcon size={20} /> : <VideoCameraIcon size={20} />}
            </button>
            <button
              className={`voice-round${visual === "screen" ? " active" : ""}`}
              aria-pressed={visual === "screen"}
              aria-label={visual === "screen" ? t("work.voice.screenOff") : t("work.voice.screen")}
              title={visual === "screen" ? t("work.voice.screenOff") : t("work.voice.screen")}
              onClick={() => void toggleVisual("screen")}
            >
              <MonitorArrowUpIcon size={20} />
            </button>
            <button className="voice-end" onClick={() => void end()}>
              <XIcon size={18} />
              {t("work.voice.end")}
            </button>
          </>
        ) : (
          <button
            className="btn p voice-start"
            onClick={() => void start()}
            disabled={phase === "connecting" || !choice}
          >
            {phase === "connecting" ? <CircleNotchIcon size={16} className="spin" /> : <WaveformIcon size={16} />}
            {t("work.voice.start")}
          </button>
        )}
      </div>
    </PlainScreen>
  );
}
