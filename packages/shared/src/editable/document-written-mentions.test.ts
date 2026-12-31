import { describe, expect, it } from "vitest";
import { markdownToBlocks, resolveWrittenMentions, type DocumentOperation } from "../document-edit.ts";

const grace = { personId: "person_grace_01", name: "Grace" };

async function lookups(operations: DocumentOperation[]): Promise<string[]> {
  const asked: string[] = [];
  await resolveWrittenMentions(
    markdownToBlocks("Owner: @[Grace]"),
    async (name) => {
      asked.push(name);
      return grace;
    },
    operations,
  );
  return asked;
}

describe("mentions an edit wrote", () => {
  it("looks up a name written in the content of an operation", async () => {
    expect(await lookups([{ type: "append", markdown: "Ask @[Grace]" }])).toEqual(["Grace"]);
    expect(await lookups([{ type: "set_cell", block: "table1", row: 1, column: "Owner", value: "Grace" }])).toEqual([
      "Grace",
    ]);
  });

  it("leaves a name alone when it only appears in an id or a column", async () => {
    expect(await lookups([{ type: "delete", block: "grace" }])).toEqual([]);
    expect(await lookups([{ type: "set_cell", block: "table1", row: 1, column: "Grace", value: "Done" }])).toEqual([]);
  });
});
