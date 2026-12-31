import { describe, expect, it } from "vitest";
import type { ProviderRound } from "../providers/types.ts";
import { limitedImages, maxRequestImages, roundsWithRecentImages, roundsWithoutImages } from "./tool-images.ts";

const image = (name: string, size = 8) => ({ mime: "image/png", base64: name.padEnd(size, "A") });

function roundOf(id: string, images: { mime: string; base64: string }[]): ProviderRound {
  return {
    text: "",
    toolCalls: [{ id, name: "drive_read", input: {} }],
    toolResults: [{ toolCallId: id, output: `read ${id}`, isError: false, images }],
    native: null,
  };
}

describe("images in tool results", () => {
  it("passes up to five images from one result and says how many were left out", () => {
    const seven = Array.from({ length: 7 }, (_, index) => image(`img${index}`));
    const limited = limitedImages({ output: "seven photos", isError: false, images: seven }, true);
    expect(limited.images).toEqual(seven.slice(0, 5));
    expect(limited.output).toBe("seven photos\n\n[2 more images were left out: a tool result shows up to 5.]");
    expect(limitedImages({ output: "none", isError: false }, false)).toEqual({ output: "none", isError: false });
  });

  it("keeps the newest images in a request and drops older ones past the count", () => {
    const rounds = Array.from({ length: maxRequestImages + 2 }, (_, index) =>
      roundOf(`call_${index}`, [image(`img${index}`)]),
    );
    const sent = roundsWithRecentImages(rounds);
    expect(sent[0]?.toolResults[0]).toEqual({
      toolCallId: "call_0",
      output: "read call_0\n\n[The image from this result is no longer shown. Call the tool again to see it.]",
      isError: false,
    });
    expect(sent[1]?.toolResults[0]?.images).toBeUndefined();
    expect(sent[2]?.toolResults[0]?.images).toEqual([image("img2")]);
    expect(sent.at(-1)?.toolResults[0]?.images).toEqual([image(`img${maxRequestImages + 1}`)]);
    expect(rounds[0]?.toolResults[0]?.images).toEqual([image("img0")]);
  });

  it("keeps the newest images within the size a request can carry", () => {
    const big = 10 * 1024 * 1024;
    const sent = roundsWithRecentImages([
      roundOf("call_a", [image("a", big)]),
      roundOf("call_b", [image("b", big), image("c", big)]),
    ]);
    expect(sent[0]?.toolResults[0]?.images).toBeUndefined();
    expect(sent[1]?.toolResults[0]?.images).toEqual([image("b", big), image("c", big)]);
  });

  it("stores rounds with a note in place of every image", () => {
    const stored = roundsWithoutImages([roundOf("call_a", [image("a"), image("b")]), roundOf("call_b", [])]);
    expect(stored[0]?.toolResults[0]).toEqual({
      toolCallId: "call_a",
      output: "read call_a\n\n[2 images from this result are no longer shown. Call the tool again to see them.]",
      isError: false,
    });
    expect(stored[1]?.toolResults[0]).toEqual({
      toolCallId: "call_b",
      output: "read call_b",
      isError: false,
      images: [],
    });
  });
});
