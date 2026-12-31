import { describe, expect, it, vi } from "vitest";
import { sharedParts, type SharedContent } from "./shared-content.ts";

function collect() {
  const done = vi.fn<(content: SharedContent) => void>();
  return { done, receive: sharedParts(done) };
}

describe("what the phone app shares into the message box", () => {
  it("puts the pieces of each file back together, in order", async () => {
    const { done, receive } = collect();
    receive({ kind: "text", text: "Look at this " });
    receive({ kind: "file", name: "plan.txt", mime: "text/plain" });
    receive({ kind: "chunk", base64: btoa("first ") });
    receive({ kind: "chunk", base64: btoa("second") });
    receive({ kind: "file", name: "dot.png", mime: "image/png" });
    receive({ kind: "chunk", base64: btoa("\u0089PNG") });
    expect(done).not.toHaveBeenCalled();
    receive({ kind: "end" });
    const { text, files } = done.mock.calls[0]![0];
    expect(text).toBe("Look at this");
    expect(files.map(({ name, type }) => [name, type])).toEqual([
      ["plan.txt", "text/plain"],
      ["dot.png", "image/png"],
    ]);
    expect(await files[0]!.text()).toBe("first second");
    expect([...new Uint8Array(await files[1]!.arrayBuffer())]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it("takes a link alone and leaves out what it does not know", () => {
    const { done, receive } = collect();
    receive({ kind: "chunk", base64: btoa("lost") });
    receive({ kind: "file", name: "" });
    receive("text");
    receive({ kind: "text", text: "https://northwind.example/report" });
    receive({ kind: "end" });
    expect(done).toHaveBeenCalledWith({ text: "https://northwind.example/report", files: [] });
  });
});
