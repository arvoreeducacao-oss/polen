import { StopIcon } from "@phosphor-icons/react";
import { MicrophoneIcon, WarningIcon } from "../../components/icons.tsx";
import { useEffect, useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { openMicrophone } from "../../lib/microphone.ts";
import { useMicrophones } from "../../lib/use-microphones.ts";
import { SelectMenu } from "../../components/select-menu.tsx";
import { SettingRow } from "../../components/setting-row.tsx";

const meterBars = 10;

function useMicrophoneLevel(active: boolean, deviceKey: string) {
  const [level, setLevel] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    let frame = 0;
    setFailed(false);
    openMicrophone()
      .then((opened) => {
        if (stopped) {
          for (const track of opened.stream.getTracks()) track.stop();
          return;
        }
        stream = opened.stream;
        context = new AudioContext();
        const analyser = context.createAnalyser();
        analyser.fftSize = 512;
        context.createMediaStreamSource(opened.stream).connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        const tick = () => {
          analyser.getByteTimeDomainData(samples);
          let peak = 0;
          for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128));
          setLevel((current) => Math.max(Math.min(1, peak / 64), current * 0.85));
          frame = requestAnimationFrame(tick);
        };
        tick();
      })
      .catch(() => {
        if (!stopped) setFailed(true);
      });
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      for (const track of stream?.getTracks() ?? []) track.stop();
      void context?.close();
      setLevel(0);
    };
  }, [active, deviceKey]);

  return { level, failed };
}

function LevelMeter({ level, label }: { level: number; label: string }) {
  const lit = Math.round(level * meterBars);
  return (
    <span
      className="mic-meter"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(level * 100)}
    >
      {Array.from({ length: meterBars }, (_, index) => (
        <i key={index} data-lit={index < lit} />
      ))}
    </span>
  );
}

export function MicrophoneRow() {
  const { t } = useI18n();
  const mic = useMicrophones();
  const [testing, setTesting] = useState(false);
  const test = useMicrophoneLevel(testing, mic.chosenId ?? "default");

  if (!mic.supported) {
    return <SettingRow label={t("work.mic.settingsTitle")} hint={t("work.mic.unsupported")} />;
  }

  return (
    <SettingRow
      id="microphone"
      className="mic-row"
      label={t("work.mic.settingsTitle")}
      hint={t("work.mic.settingsHelp")}
      control={
        <SelectMenu
          className="field mic-select"
          label={t("work.mic.settingsTitle")}
          value={mic.hidden ? "" : (mic.chosenId ?? "")}
          groups={[
            {
              options: [
                {
                  value: "",
                  label: mic.defaultName ? `${t("work.mic.default")} · ${mic.defaultName}` : t("work.mic.default"),
                },
                ...mic.options.map((option, index) => ({
                  value: option.deviceId,
                  label: option.label || t("work.mic.numbered", { number: index + 1 }),
                  disabled: mic.hidden,
                })),
              ],
            },
          ]}
          onChange={(deviceId) => mic.choose(mic.options.find((item) => item.deviceId === deviceId) ?? null)}
          leading={<MicrophoneIcon size={15} className="muted" aria-hidden="true" />}
        />
      }
    >
      {mic.missing && mic.saved ? (
        <div className="help mic-row-note" role="status">
          <WarningIcon size={14} aria-hidden="true" />
          {t("work.mic.missing", { name: mic.saved.label || t("work.mic.saved") })}
        </div>
      ) : null}
      {mic.hidden ? (
        <div className="mic-row-reveal">
          <span className="set-hint">{t(mic.revealFailed ? "work.mic.revealFailed" : "work.mic.hiddenHelp")}</span>
          <button type="button" className="btn sm" onClick={() => void mic.reveal()}>
            {t("work.mic.reveal")}
          </button>
        </div>
      ) : null}
      <div className="mic-test">
        <button type="button" className="btn sm" aria-pressed={testing} onClick={() => setTesting((value) => !value)}>
          {testing ? <StopIcon size={13} weight="fill" /> : <MicrophoneIcon size={14} />}
          {t(testing ? "work.mic.stopTest" : "work.mic.test")}
        </button>
        {testing ? (
          test.failed ? (
            <span className="help err">{t("work.mic.testFailed")}</span>
          ) : (
            <>
              <LevelMeter level={test.level} label={t("work.mic.level")} />
              <span className="set-hint">{t("work.mic.testHint")}</span>
            </>
          )
        ) : null}
      </div>
    </SettingRow>
  );
}
