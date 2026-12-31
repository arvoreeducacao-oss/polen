import { describe, expect, it } from "vitest";
import type { AttachmentPart } from "@polen/shared";
import { conversationFiles, filesOfMessages } from "./conversation-files.ts";

const attachment = (fileId: string, name: string, origin?: "connector"): AttachmentPart => ({
  type: "attachment",
  fileId,
  name,
  mime: "text/csv",
  size: 120,
  ...(origin ? { origin } : {}),
});

describe("conversation files", () => {
  const messages = [
    { role: "user" as const, parts: [attachment("file_1", "leads.csv"), { type: "text" as const, text: "Compare" }] },
    {
      role: "assistant" as const,
      parts: [attachment("file_2", "pipeline.csv", "connector"), attachment("file_3", "chart.png")],
    },
  ];

  it("includes what the person attached and what a connector saved, not what the assistant made", () => {
    expect(filesOfMessages(messages).map((file) => file.fileId)).toEqual(["file_1", "file_2"]);
  });

  it("reads the messages of one conversation", async () => {
    const asked: string[] = [];
    const files = await conversationFiles(
      {
        listMessages: async (conversationId) => {
          asked.push(conversationId);
          return messages;
        },
      },
      "chat_northwind",
    );
    expect(asked).toEqual(["chat_northwind"]);
    expect(files.map((file) => file.name)).toEqual(["leads.csv", "pipeline.csv"]);
  });
});
