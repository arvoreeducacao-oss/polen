import { CheckIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import type { Dictation } from "../../screens/work/voice/use-dictation.ts";
import { feel } from "../touch.ts";
import { SoundWave } from "./sound-wave.tsx";

export function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function Elapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const from = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - from) / 1000)), 250);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span className="ph-dictation-time" aria-hidden="true">
      {clock(seconds)}
    </span>
  );
}

export function DictationBar({ dictation }: { dictation: Dictation }) {
  const { t } = useI18n();
  const { phase, progress, stream, label, toggle, discard } = dictation;
  const recording = phase === "recording";
  const use = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (recording) use.current?.focus({ preventScroll: true });
  }, [recording]);
  return (
    <div className="ph-dictation" role="group" aria-label={t("phoneScreens.dictation.label")}>
      <button
        type="button"
        className="ph-hit"
        aria-label={t("phoneScreens.dictation.cancel")}
        onClick={() => {
          feel("tap");
          discard();
        }}
      >
        <XIcon size={22} weight="bold" aria-hidden="true" />
      </button>
      {recording ? (
        <>
          <span className="sr-only" role="status">
            {t("phoneScreens.dictation.on")}
          </span>
          <SoundWave stream={stream} />
          <Elapsed />
          <button
            ref={use}
            type="button"
            className="ph-send go"
            aria-label={t("phoneScreens.dictation.use")}
            onClick={() => {
              feel("done");
              toggle();
            }}
          >
            <CheckIcon size={24} weight="bold" aria-hidden="true" />
          </button>
        </>
      ) : (
        <span className="ph-dictation-wait" role="status">
          <span className={phase === "transcribing" ? "ph-shimmer" : undefined}>{label}</span>
          {phase === "preparing" ? (
            <span className="ph-dictation-fill" aria-hidden="true">
              <i style={{ transform: `scaleX(${progress})` }} />
            </span>
          ) : null}
        </span>
      )}
    </div>
  );
}
