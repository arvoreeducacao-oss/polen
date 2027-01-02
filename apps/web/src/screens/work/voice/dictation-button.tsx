import { CircleNotchIcon } from "@phosphor-icons/react";
import { MicrophoneIcon, MicrophoneSlashIcon } from "../../../components/icons.tsx";
import { MicrophonePicker } from "../../../components/microphone-picker.tsx";
import { useDictation, type DictationInput } from "./use-dictation.ts";

const ringRadius = 6.5;
const ringLength = 2 * Math.PI * ringRadius;

function PreparingRing({ fraction }: { fraction: number }) {
  return (
    <span className="dictation-ring" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 16 16">
        <circle className="dictation-ring-track" cx="8" cy="8" r={ringRadius} />
        <circle
          className="dictation-ring-fill"
          cx="8"
          cy="8"
          r={ringRadius}
          strokeDasharray={ringLength}
          strokeDashoffset={ringLength * (1 - fraction)}
        />
      </svg>
      <MicrophoneIcon size={8} weight="bold" />
    </span>
  );
}

export function DictationButton(input: DictationInput) {
  const { phase, problem, progress, transcriber, available, label, toggle } = useDictation(input);

  return (
    <span className="mic-split">
      <button
        type="button"
        className={`cbtn${phase === "recording" ? " on dictation-recording" : ""}`}
        aria-label={label}
        title={label}
        aria-pressed={phase === "recording"}
        aria-disabled={!available}
        aria-busy={phase === "preparing" || phase === "transcribing"}
        disabled={phase === "preparing" || phase === "transcribing"}
        onClick={toggle}
        data-el="dictate"
        data-state={phase}
        data-problem={problem ?? undefined}
        data-transcriber={transcriber}
      >
        {phase === "preparing" ? (
          <PreparingRing fraction={progress} />
        ) : phase === "transcribing" ? (
          <CircleNotchIcon size={16} className="spin" />
        ) : problem === "microphone" ? (
          <MicrophoneSlashIcon size={16} />
        ) : (
          <MicrophoneIcon size={16} weight={phase === "recording" ? "fill" : "regular"} />
        )}
      </button>
      {available ? <MicrophonePicker variant="caret" disabled={phase !== "idle"} /> : null}
    </span>
  );
}
