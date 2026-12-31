import { describe, expect, it } from "vitest";
import { applyRealtimeEvent, transcriptOf, type Caption } from "./realtime-session.ts";
import { modelTitle } from "./voice-screen.tsx";

describe("applyRealtimeEvent", () => {
  it("builds captions for both sides from streaming events", () => {
    let captions: Caption[] = [];
    const events = [
      { type: "conversation.item.input_audio_transcription.delta", item_id: "u1", delta: "What should " },
      {
        type: "conversation.item.input_audio_transcription.completed",
        item_id: "u1",
        transcript: "What should I open with?",
      },
      { type: "response.output_audio_transcript.delta", item_id: "a1", delta: "Open with " },
      { type: "response.output_audio_transcript.delta", item_id: "a1", delta: "the usage drop." },
      { type: "session.updated" },
      "not an event",
    ];
    for (const event of events) captions = applyRealtimeEvent(captions, event);
    expect(captions).toEqual([
      { id: "u1", role: "user", text: "What should I open with?", final: true },
      { id: "a1", role: "assistant", text: "Open with the usage drop.", final: false },
    ]);
    expect(transcriptOf([...captions, { id: "x", role: "user", text: "  ", final: true }])).toEqual([
      { role: "user", text: "What should I open with?" },
      { role: "assistant", text: "Open with the usage drop." },
    ]);
  });
});

describe("modelTitle", () => {
  it("reads like the product names", () => {
    expect(modelTitle("gpt-5.5-realtime")).toBe("GPT-5.5 realtime");
    expect(modelTitle("gpt-realtime")).toBe("GPT realtime");
    expect(modelTitle("gpt-realtime-mini")).toBe("GPT realtime mini");
  });
});
