import { afterEach, describe, expect, it, vi } from "vitest";
import { downsample, floatsFromPcm16Base64, pcm16Base64, rateOf } from "./live-audio.ts";
import { AgentLiveSession, appendCaption, finishCaptions } from "./live-session.ts";

describe("live audio", () => {
  it("averages samples down to the input rate", () => {
    const input = new Float32Array([0, 1, 0.5, 0.5, 0, -0.5, -1, 0, -0.5]);
    expect(Array.from(downsample(input, 48_000, 16_000))).toEqual([0.5, 0, -0.5]);
    expect(downsample(input, 16_000, 16_000)).toBe(input);
  });

  it("round-trips 16-bit PCM through base64", () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const back = floatsFromPcm16Base64(pcm16Base64(samples));
    expect(back).toHaveLength(5);
    back.forEach((value, index) => expect(value).toBeCloseTo(samples[index] ?? 0, 3));
  });

  it("reads the rate from the mime type", () => {
    expect(rateOf("audio/pcm;rate=24000")).toBe(24_000);
    expect(rateOf(undefined)).toBe(24_000);
  });
});

describe("live captions", () => {
  it("grows one caption per role and turn, then closes them", () => {
    let captions = appendCaption([], "assistant", "Good ", 0);
    captions = appendCaption(captions, "assistant", "morning", 0);
    captions = appendCaption(captions, "user", "Hi", 0);
    captions = appendCaption(captions, "assistant", "Next", 1);
    expect(captions.map((caption) => [caption.id, caption.text])).toEqual([
      ["assistant-0", "Good morning"],
      ["user-0", "Hi"],
      ["assistant-1", "Next"],
    ]);
    expect(finishCaptions(captions).every((caption) => caption.final)).toBe(true);
  });
});

describe("live connection", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reports a connection the browser refuses, which fires an error and never a close", async () => {
    const sockets: { url: string; onerror?: () => void }[] = [];
    class RefusedSocket {
      static readonly OPEN = 1;
      readyState = 3;
      binaryType = "";
      onerror?: () => void;
      readonly url: string;
      constructor(url: string) {
        this.url = url;
        sockets.push(this);
      }
      close() {}
    }
    const stopTrack = vi.fn();
    vi.stubGlobal("WebSocket", RefusedSocket);
    vi.stubGlobal("window", { localStorage: { getItem: () => null } });
    vi.stubGlobal("navigator", {
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: stopTrack }] }) },
    });
    vi.stubGlobal(
      "fetch",
      async () => new Response(JSON.stringify({ token: "one-use", model: "voice-model" }), { status: 201 }),
    );
    const onError = vi.fn();
    const session = new AgentLiveSession({} as AudioContext, {
      onCaptions: vi.fn(),
      onLevel: vi.fn(),
      onWorking: vi.fn(),
      onLive: vi.fn(),
      onEnded: vi.fn(),
      onError,
    });
    await session.start({ locale: "en" });
    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.url).toContain("wss://generativelanguage.googleapis.com/");
    sockets[0]?.onerror?.();
    expect(onError).toHaveBeenCalledExactlyOnceWith("dropped");
    expect(stopTrack).toHaveBeenCalledOnce();
  });
});
