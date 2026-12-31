import {
  env,
  pipeline,
  Tensor,
  type AutomaticSpeechRecognitionPipeline,
  type ProgressInfo,
} from "@huggingface/transformers";
import runtimeFactoryUrl from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url";
import runtimeUrl from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url";
import {
  LocalDictationRequest,
  localDictationModel,
  type LocalDictationDevice,
  type LocalDictationReply,
  type SpokenLanguage,
} from "@polen/shared";
import { localModelHost, pickLanguage, whisperSampleRate } from "./local-dictation.ts";

type Loaded = { transcriber: AutomaticSpeechRecognitionPipeline; device: LocalDictationDevice };
type LanguageConfig = { decoder_start_token_id?: number; lang_to_id?: Record<string, number> };

const scope = self as unknown as {
  postMessage: (message: LocalDictationReply) => void;
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
};

env.allowLocalModels = false;
env.remoteHost = localModelHost(self.location.origin);
env.remotePathTemplate = "{model}/";
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.wasmPaths = {
    wasm: new URL(runtimeUrl, self.location.href).href,
    mjs: new URL(runtimeFactoryUrl, self.location.href).href,
  };
}

let loading: Promise<Loaded> | null = null;

function reportProgress(info: ProgressInfo): void {
  if (info.status === "progress") scope.postMessage({ type: "progress", file: info.file, loaded: info.loaded });
}

const sessionsOn = {
  webgpu: {
    device: { encoder_model: "webgpu", decoder_model_merged: "wasm" },
    dtype: { encoder_model: "fp16", decoder_model_merged: "q8" },
  },
  wasm: { device: "wasm", dtype: { encoder_model: "q8", decoder_model_merged: "q8" } },
} as const;

function loadOn(device: LocalDictationDevice): Promise<AutomaticSpeechRecognitionPipeline> {
  return pipeline("automatic-speech-recognition", localDictationModel.repo, {
    ...sessionsOn[device],
    progress_callback: reportProgress,
  });
}

async function load(device: LocalDictationDevice): Promise<Loaded> {
  if (device === "webgpu") {
    const onGpu = await loadOn("webgpu").catch(() => null);
    if (onGpu) return { transcriber: onGpu, device: "webgpu" };
  }
  return { transcriber: await loadOn("wasm"), device: "wasm" };
}

function prepare(device: LocalDictationDevice): Promise<Loaded> {
  if (!loading) {
    loading = load(device);
    loading.then(
      (loaded) => scope.postMessage({ type: "ready", device: loaded.device }),
      () => {
        loading = null;
        scope.postMessage({ type: "unavailable" });
      },
    );
  }
  return loading;
}

async function languageScores(
  transcriber: AutomaticSpeechRecognitionPipeline,
  audio: Float32Array,
): Promise<Record<SpokenLanguage, number> | null> {
  const config = transcriber.model.generation_config as unknown as LanguageConfig | null;
  const start = config?.decoder_start_token_id;
  const english = config?.lang_to_id?.["<|en|>"];
  const portuguese = config?.lang_to_id?.["<|pt|>"];
  if (start === undefined || english === undefined || portuguese === undefined) return null;
  const features = (await transcriber.processor(audio.subarray(0, whisperSampleRate * 30))) as unknown as {
    input_features: Tensor;
  };
  const firstToken = new Tensor("int64", BigInt64Array.from([BigInt(start)]), [1, 1]);
  const { logits } = (await transcriber.model({
    input_features: features.input_features,
    decoder_input_ids: firstToken,
  })) as unknown as { logits: Tensor };
  const scores = logits.data as Float32Array;
  const englishScore = scores[english];
  const portugueseScore = scores[portuguese];
  if (englishScore === undefined || portugueseScore === undefined) return null;
  return { en: englishScore, pt: portugueseScore };
}

async function transcribe(
  audio: Float32Array,
  fallback: SpokenLanguage,
): Promise<{ text: string; language: SpokenLanguage }> {
  if (!loading) throw new Error("not_prepared");
  const { transcriber, device } = await loading;
  const scores = device === "webgpu" ? await languageScores(transcriber, audio).catch(() => null) : null;
  const language = pickLanguage(scores, fallback);
  const output = await transcriber(audio, {
    language: language === "pt" ? "portuguese" : "english",
    task: "transcribe",
    chunk_length_s: 30,
    stride_length_s: 5,
  });
  const parts = Array.isArray(output) ? output : [output];
  return {
    text: parts
      .map((part) => part.text.trim())
      .join(" ")
      .trim(),
    language,
  };
}

scope.onmessage = (event) => {
  const request = LocalDictationRequest.safeParse(event.data);
  if (!request.success) return;
  if (request.data.type === "prepare") {
    void prepare(request.data.device).catch(() => undefined);
    return;
  }
  const { id, audio, fallback } = request.data;
  transcribe(audio, fallback).then(
    ({ text, language }) => scope.postMessage({ type: "transcribed", id, text, language }),
    () => scope.postMessage({ type: "failed", id }),
  );
};
