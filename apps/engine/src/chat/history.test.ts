import { describe, expect, it } from "vitest";
import type { MessagePart } from "@polen/shared";
import type { FileService } from "../files/service.ts";
import type { ProviderRound } from "../providers/types.ts";
import { buildTurns } from "./history.ts";
import type { StoredMessage } from "./repository.ts";

const files = {} as FileService;

function round(id: string): ProviderRound {
  return {
    text: "",
    toolCalls: [{ id, name: "browse", input: {} }],
    toolResults: [{ toolCallId: id, output: "Opened.", isError: false }],
    native: null,
  };
}

function message(
  seq: number,
  role: "user" | "assistant",
  parts: MessagePart[],
  rounds: ProviderRound[] = [],
): StoredMessage {
  return {
    id: `msg_${seq}`,
    conversationId: "chat_test",
    seq,
    role,
    parts,
    rounds,
    model: role === "assistant" ? { connectionId: "con_test", modelId: "test-small" } : null,
    modelLabel: null,
    connectionLabel: null,
    status: "done",
    errorCode: null,
    usage: null,
    compareGroup: null,
    chosen: null,
    feedback: null,
    createdAt: "2026-12-01T10:00:00.000Z",
  };
}

describe("buildTurns after a summary", () => {
  it("starts from the latest summary and keeps only the rounds that came after it", async () => {
    const history = [
      message(0, "user", [{ type: "text", text: "Update the Northwind price sheet." }]),
      message(1, "assistant", [{ type: "text", text: "Done with the first tab." }], [round("call_a")]),
      message(2, "user", [{ type: "text", text: "Now every region." }]),
      message(
        3,
        "assistant",
        [{ type: "compaction", status: "done", summary: "Tabs 1 to 4 are done.", round: 2 }],
        [round("call_b"), round("call_c"), round("call_d")],
      ),
      message(4, "user", [{ type: "text", text: "Thanks, also sort them." }]),
    ];

    const turns = await buildTurns(history, files);

    expect(turns.map((turn) => turn.role)).toEqual(["user", "assistant", "user"]);
    expect(JSON.stringify(turns[0])).toContain("Tabs 1 to 4 are done.");
    expect(JSON.stringify(turns)).not.toContain("Update the Northwind price sheet.");
    const kept = turns[1]?.role === "assistant" ? turns[1].rounds.map((item) => item.toolCalls[0]?.id) : [];
    expect(kept).toEqual(["call_d"]);
  });

  it("ignores a summary that failed", async () => {
    const history = [
      message(0, "user", [{ type: "text", text: "Update the Northwind price sheet." }]),
      message(1, "assistant", [{ type: "compaction", status: "failed", summary: null, round: 1 }], [round("call_a")]),
    ];

    const turns = await buildTurns(history, files);

    expect(turns.map((turn) => turn.role)).toEqual(["user", "assistant"]);
    expect(JSON.stringify(turns[0])).toContain("Update the Northwind price sheet.");
  });
});

describe("buildTurns with what is on screen", () => {
  it("tells the model what the person sees in a live view before their words", async () => {
    const history = [
      message(0, "user", [
        {
          type: "live_view_state",
          messageId: "msg_prev",
          viewId: "lv_sales",
          title: "Northwind sales",
          label: "Quarter, North region",
          state: { period: "quarter", region: "north" },
        },
        { type: "text", text: "Why this one?" },
      ]),
    ];

    const turns = await buildTurns(history, files);

    const text = JSON.stringify(turns[0]);
    expect(text).toContain('in your live view \\"Northwind sales\\" (lv_sales)');
    expect(text).toContain("the person sees: Quarter, North region.");
    expect(text).toContain('{\\"period\\":\\"quarter\\",\\"region\\":\\"north\\"}');
    expect(text.indexOf("Quarter, North region")).toBeLessThan(text.indexOf("Why this one?"));
  });
});

describe("buildTurns with an attached picture", () => {
  it("tells the model the id of the file, so it can place the original", async () => {
    const picture = {
      type: "attachment",
      fileId: "file_harbor",
      name: "harbor.jpg",
      mime: "image/jpeg",
      size: 10,
    } as const;
    const withPicture = {
      toProviderBlock: async () => ({ type: "image", mime: "image/jpeg", base64: "eA==" }),
    } as unknown as FileService;
    const turns = await buildTurns(
      [message(0, "user", [picture, { type: "text", text: "Animate this photo." }])],
      withPicture,
    );
    expect(turns[0]).toMatchObject({
      role: "user",
      blocks: [
        { type: "image" },
        { type: "text", text: expect.stringContaining('src="moss-file:file_harbor"') },
        { type: "text", text: "Animate this photo." },
      ],
    });
  });
});
