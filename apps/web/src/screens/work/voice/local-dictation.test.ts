import { describe, expect, it } from "vitest";
import { LocalDictationReply, LocalDictationRequest, localDictationFiles, localDictationModel } from "@polen/shared";
import {
  appLanguage,
  localModelFileUrl,
  localModelMegabytes,
  mixToMono,
  pickLanguage,
  preparedFraction,
} from "./local-dictation.ts";

describe("local dictation", () => {
  it("asks the engine for the model files of the pinned revision", () => {
    expect(localModelFileUrl("http://127.0.0.1:4310", "onnx/encoder_model_quantized.onnx")).toBe(
      `http://127.0.0.1:4310/api/voice/models/${localDictationModel.revision}/onnx-community/whisper-base/onnx/encoder_model_quantized.onnx`,
    );
    expect(localModelMegabytes("wasm")).toBe(80);
    expect(localModelMegabytes("webgpu")).toBe(98);
  });

  it("follows the spoken language and falls back to the app language when unsure", () => {
    expect(appLanguage("pt-BR")).toBe("pt");
    expect(appLanguage("en")).toBe("en");
    expect(pickLanguage({ en: 12, pt: 4 }, "pt")).toBe("en");
    expect(pickLanguage({ en: 3, pt: 9 }, "en")).toBe("pt");
    expect(pickLanguage({ en: 5, pt: 5.4 }, "en")).toBe("en");
    expect(pickLanguage({ en: Number.NaN, pt: 2 }, "pt")).toBe("pt");
    expect(pickLanguage(null, "pt")).toBe("pt");
  });

  it("counts preparation progress over the whole model, once per file", () => {
    const encoder = localDictationFiles("wasm").find((file) => file.path.includes("encoder"));
    if (!encoder) throw new Error("the model has no encoder");
    expect(preparedFraction(new Map(), "wasm")).toBe(0);
    const partly = preparedFraction(new Map([[encoder.path, encoder.bytes]]), "wasm");
    expect(partly).toBeGreaterThan(0.25);
    expect(partly).toBeLessThan(0.35);
    expect(preparedFraction(new Map([[encoder.path, encoder.bytes * 5]]), "wasm")).toBe(partly);
    expect(preparedFraction(new Map([[encoder.path, encoder.bytes]]), "webgpu")).toBe(0);
    for (const device of ["wasm", "webgpu"] as const) {
      const everything = new Map(localDictationFiles(device).map((file) => [file.path, file.bytes]));
      expect(preparedFraction(everything, device)).toBe(1);
    }
    expect(preparedFraction(new Map([["onnx/other.onnx", 1e9]]), "wasm")).toBe(0);
  });

  it("mixes stereo recordings down to one channel", () => {
    const mono = new Float32Array([0.5, -0.5]);
    expect(mixToMono([mono])).toBe(mono);
    expect(Array.from(mixToMono([new Float32Array([1, 0]), new Float32Array([0, 1])]))).toEqual([0.5, 0.5]);
    expect(mixToMono([])).toHaveLength(0);
  });

  it("accepts only well-formed messages between the page and the worker", () => {
    expect(LocalDictationRequest.safeParse({ type: "prepare", device: "webgpu" }).success).toBe(true);
    expect(LocalDictationRequest.safeParse({ type: "prepare", device: "gpu" }).success).toBe(false);
    expect(
      LocalDictationRequest.safeParse({ type: "transcribe", id: 1, audio: new Float32Array(4), fallback: "pt" })
        .success,
    ).toBe(true);
    expect(LocalDictationRequest.safeParse({ type: "transcribe", id: 1, audio: [0, 1], fallback: "pt" }).success).toBe(
      false,
    );
    expect(LocalDictationReply.safeParse({ type: "transcribed", id: 1, text: "Hello", language: "en" }).success).toBe(
      true,
    );
    expect(LocalDictationReply.safeParse({ type: "transcribed", id: 1, text: "Hello", language: "es" }).success).toBe(
      false,
    );
  });
});
