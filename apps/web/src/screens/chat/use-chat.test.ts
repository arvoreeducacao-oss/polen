import { describe, expect, it } from "vitest";
import type { Message } from "@polen/shared";
import { groupRows } from "./use-chat.ts";

function message(id: string, role: Message["role"], compareGroup: string | null = null): Message {
  return {
    id,
    conversationId: "conv_1",
    role,
    parts: [{ type: "text", text: id }],
    model: null,
    modelLabel: null,
    connectionLabel: null,
    status: "done",
    errorCode: null,
    usage: null,
    compareGroup,
    chosen: null,
    feedback: null,
    createdAt: "2026-03-02T10:00:00.000Z",
  };
}

describe("groupRows", () => {
  it("keeps the order of the questions and the answers", () => {
    const rows = groupRows([message("u1", "user"), message("a1", "assistant"), message("u2", "user")]);
    expect(rows.map((row) => row.kind)).toEqual(["user", "assistant", "user"]);
  });

  it("puts the answers of one comparison in a single row", () => {
    const rows = groupRows([
      message("u1", "user"),
      message("a1", "assistant", "cmp_1"),
      message("a2", "assistant", "cmp_1"),
      message("u2", "user"),
    ]);
    expect(rows.map((row) => row.kind)).toEqual(["user", "compare", "user"]);
    const compared = rows[1];
    expect(compared?.kind === "compare" ? compared.messages.map((item) => item.id) : []).toEqual(["a1", "a2"]);
  });
});
