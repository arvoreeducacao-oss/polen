import { useCallback, useEffect, useState } from "react";
import {
  audioInputs,
  labelsHidden,
  listMicrophones,
  microphoneChangeEvent,
  readSavedMicrophone,
  resolveMicrophone,
  saveMicrophone,
  systemDefaultName,
  type MicrophoneOption,
  type SavedMicrophone,
} from "./microphone.ts";

export type MicrophoneState = {
  supported: boolean;
  loaded: boolean;
  options: MicrophoneOption[];
  defaultName: string;
  saved: SavedMicrophone | null;
  chosenId: string | null;
  hidden: boolean;
  missing: boolean;
  revealFailed: boolean;
  choose: (option: MicrophoneOption | null) => void;
  reveal: () => Promise<void>;
};

export function microphonesSupported(): boolean {
  return typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.enumerateDevices);
}

export function useMicrophones(): MicrophoneState {
  const supported = microphonesSupported();
  const [options, setOptions] = useState<MicrophoneOption[]>([]);
  const [defaultName, setDefaultName] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState<SavedMicrophone | null>(readSavedMicrophone);
  const [revealFailed, setRevealFailed] = useState(false);

  const refresh = useCallback(async () => {
    const devices = await listMicrophones();
    setOptions(audioInputs(devices));
    setDefaultName(systemDefaultName(devices));
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!supported) return;
    void refresh();
    const onDevices = () => void refresh();
    const onChoice = () => setSaved(readSavedMicrophone());
    navigator.mediaDevices.addEventListener("devicechange", onDevices);
    window.addEventListener(microphoneChangeEvent, onChoice);
    window.addEventListener("storage", onChoice);
    return () => {
      navigator.mediaDevices.removeEventListener("devicechange", onDevices);
      window.removeEventListener(microphoneChangeEvent, onChoice);
      window.removeEventListener("storage", onChoice);
    };
  }, [supported, refresh]);

  const hidden = labelsHidden(options);
  const chosenId = resolveMicrophone(saved, options);

  const choose = useCallback((option: MicrophoneOption | null) => {
    const next = option && option.deviceId ? { deviceId: option.deviceId, label: option.label } : null;
    saveMicrophone(next);
    setSaved(next);
  }, []);

  const reveal = useCallback(async () => {
    setRevealFailed(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const track of stream.getTracks()) track.stop();
    } catch {
      setRevealFailed(true);
    }
    await refresh();
  }, [refresh]);

  return {
    supported,
    loaded,
    options,
    defaultName,
    saved,
    chosenId,
    hidden,
    missing: loaded && saved !== null && !hidden && chosenId === null,
    revealFailed,
    choose,
    reveal,
  };
}
