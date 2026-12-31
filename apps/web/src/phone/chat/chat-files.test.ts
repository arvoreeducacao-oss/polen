import { describe, expect, it } from "vitest";
import type { Message, MessagePart } from "@polen/shared";
import { filesOfChat, sinceDay } from "./chat-files.ts";

const message = (id: string, parts: MessagePart[]): Message => ({
  id,
  conversationId: "chat_1",
  role: "assistant",
  parts,
  model: null,
  modelLabel: null,
  connectionLabel: null,
  status: "done",
  errorCode: null,
  usage: null,
  compareGroup: null,
  chosen: null,
  feedback: null,
  createdAt: "2027-01-12T12:00:00.000Z",
});

const artifact = (artifactId: string, version: number): MessagePart => ({
  type: "artifact",
  artifactId,
  version,
  title: artifactId,
  kind: "spreadsheet",
});

const attachment = (fileId: string): MessagePart => ({
  type: "attachment",
  fileId,
  name: `${fileId}.pdf`,
  mime: "application/pdf",
  size: 10,
});

describe("filesOfChat", () => {
  it("lists each file once, at its latest version, the newest first", () => {
    const { made, sent } = filesOfChat([
      message("a", [attachment("quote"), attachment("plan")]),
      message("b", [artifact("budget", 1), artifact("deck", 1)]),
      message("c", [attachment("quote"), artifact("budget", 2)]),
    ]);
    expect(made.map((part) => part.type === "artifact" && [part.artifactId, part.version])).toEqual([
      ["budget", 2],
      ["deck", 1],
    ]);
    expect(sent.map((part) => part.fileId)).toEqual(["plan", "quote"]);
  });

  it("has nothing to list in a chat of words", () => {
    expect(filesOfChat([message("a", [{ type: "text", text: "Hello" }])])).toEqual({ made: [], sent: [] });
  });
});

describe("sinceDay", () => {
  const now = new Date(2027, 0, 12, 9);
  const on = (day: Date) => sinceDay("en", day.toISOString(), now);

  it("names today and yesterday by the calendar, not by hours", () => {
    expect(on(new Date(2027, 0, 12, 1))).toBe("today");
    expect(on(new Date(2027, 0, 11, 23))).toBe("yesterday");
    expect(on(new Date(2027, 0, 13, 1))).toBe("today");
  });

  it("gives the date before that, with the year when it is another one", () => {
    expect(on(new Date(2027, 0, 4, 12))).toBe("January 4");
    expect(on(new Date(2026, 10, 30, 12))).toBe("November 30, 2026");
  });
});
