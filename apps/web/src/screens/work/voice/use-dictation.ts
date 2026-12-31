import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { DictationStatus, maxDictationSeconds, type DictationTranscriber } from "@polen/shared";
import { request } from "../../../lib/api.ts";
import { useHeldPage } from "../../../lib/held-page.ts";
import { openMicrophone } from "../../../lib/microphone.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { recordingType, transcribeDictation } from "./dictation.ts";
import { appLanguage, localModelMegabytes } from "./local-dictation.ts";
import {
  decodeForWhisper,
  localDictationDevice,
  localModelOnDevice,
  localTranscriber,
  supportsLocalDictation,
} from "./local-transcriber.ts";

export type DictationPhase = "idle" | "preparing" | "recording" | "transcribing";
export type DictationProblem = "microphone" | "failed" | "preparation" | null;

export type DictationInput = {
  onText: (text: string) => void;
  opening?: number | null;
  onRefused?: () => void;
};

export function useDictation({ onText, opening = null, onRefused }: DictationInput) {
  const { t, locale, number } = useI18n();
  const status = useQuery({
    queryKey: ["voice", "dictation"],
    queryFn: async () => DictationStatus.parse(await request<unknown>("/api/voice/dictation")),
    staleTime: 60_000,
  });
  const [phase, setPhase] = useState<DictationPhase>("idle");
  useHeldPage(phase !== "idle");
  const [problem, setProblem] = useState<DictationProblem>(null);
  const [progress, setProgress] = useState(0);
  const [downloadMegabytes, setDownloadMegabytes] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const limit = useRef<number | null>(null);
  const mounted = useRef(true);
  const deliver = useRef(onText);
  const opened = useRef<number | null>(null);
  const attempt = useRef(0);
  const [stream, setStream] = useState<MediaStream | null>(null);

  useEffect(() => {
    deliver.current = onText;
  }, [onText]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (limit.current !== null) window.clearTimeout(limit.current);
      if (recorder.current?.state === "recording") recorder.current.stop();
    };
  }, []);

  const transcriber: DictationTranscriber | undefined = status.data?.transcriber;
  const onDevice = transcriber === "device";
  const available = (transcriber !== undefined && !onDevice) || (onDevice && supportsLocalDictation());

  const transcribe = (audio: Blob, upload: Parameters<typeof transcribeDictation>[1], route: DictationTranscriber) =>
    route === "device"
      ? decodeForWhisper(audio).then((samples) => localTranscriber.transcribe(samples, appLanguage(locale)))
      : transcribeDictation(audio, upload);

  const left = (mine: number) => !mounted.current || attempt.current !== mine;

  const record = async (route: DictationTranscriber, mine: number) => {
    const type =
      typeof MediaRecorder === "undefined" ? null : recordingType((value) => MediaRecorder.isTypeSupported(value));
    if (!type || !navigator.mediaDevices?.getUserMedia) {
      setProblem("microphone");
      setPhase("idle");
      return;
    }
    let microphone: MediaStream;
    try {
      microphone = (await openMicrophone()).stream;
    } catch {
      if (left(mine)) return;
      setProblem("microphone");
      setPhase("idle");
      return;
    }
    if (left(mine)) {
      for (const track of microphone.getTracks()) track.stop();
      return;
    }
    const chunks: Blob[] = [];
    const media = new MediaRecorder(microphone, { mimeType: type.recorder });
    media.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    media.onstop = () => {
      for (const track of microphone.getTracks()) track.stop();
      if (limit.current !== null) window.clearTimeout(limit.current);
      limit.current = null;
      const audio = new Blob(chunks, { type: type.upload });
      if (left(mine)) return;
      setStream(null);
      if (audio.size === 0) {
        setPhase("idle");
        return;
      }
      setPhase("transcribing");
      transcribe(audio, type.upload, route)
        .then((text) => {
          if (left(mine)) return;
          deliver.current(text);
          setPhase("idle");
        })
        .catch(() => {
          if (left(mine)) return;
          setProblem("failed");
          setPhase("idle");
        });
    };
    recorder.current = media;
    media.start();
    setStream(microphone);
    setPhase("recording");
    limit.current = window.setTimeout(() => {
      if (media.state === "recording") media.stop();
    }, maxDictationSeconds * 1000);
  };

  const start = async () => {
    if (!transcriber) return;
    attempt.current += 1;
    const mine = attempt.current;
    setProblem(null);
    if (transcriber === "device" && !localTranscriber.isReady) {
      const device = await localDictationDevice();
      if (await localModelOnDevice(device)) {
        void localTranscriber.prepare(device).catch(() => undefined);
      } else {
        setProgress(0);
        setDownloadMegabytes(localModelMegabytes(device));
        setPhase("preparing");
        try {
          await localTranscriber.prepare(device, (fraction) => {
            if (!left(mine)) setProgress(fraction);
          });
        } catch {
          if (!left(mine)) {
            setProblem("preparation");
            setPhase("idle");
          }
          return;
        }
        if (left(mine)) return;
      }
    }
    await record(transcriber, mine);
  };

  const startByItself = async () => {
    const downloads =
      onDevice && !localTranscriber.isReady && !(await localModelOnDevice(await localDictationDevice()));
    if (!mounted.current) return;
    if (!available || downloads) onRefused?.();
    else await start();
  };

  useEffect(() => {
    if (opening === null || opened.current === opening || status.isPending) return;
    opened.current = opening;
    if (phase === "idle") void startByItself();
  });

  const toggle = () => {
    if (!available) return;
    if (phase === "recording") recorder.current?.stop();
    else if (phase === "idle") void start();
  };

  const discard = () => {
    attempt.current += 1;
    if (recorder.current?.state === "recording") recorder.current.stop();
    setStream(null);
    setProblem(null);
    setPhase("idle");
  };

  const label = !status.data
    ? t("work.dictation.start")
    : !available
      ? t("work.dictation.unsupported")
      : phase === "preparing"
        ? t("work.dictation.preparing", { size: number(downloadMegabytes), percent: Math.round(progress * 100) })
        : phase === "recording"
          ? t("work.dictation.stop")
          : phase === "transcribing"
            ? t(onDevice ? "work.dictation.transcribingOnDevice" : "work.dictation.transcribing")
            : problem === "microphone"
              ? t("work.voice.error.microphone")
              : problem === "failed"
                ? t("work.dictation.failed")
                : problem === "preparation"
                  ? t("work.dictation.preparationFailed")
                  : t(onDevice ? "work.dictation.startOnDevice" : "work.dictation.startOpenai");

  return { phase, problem, progress, stream, transcriber, available, label, toggle, discard };
}

export type Dictation = ReturnType<typeof useDictation>;
