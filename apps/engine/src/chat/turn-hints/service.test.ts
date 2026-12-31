import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MessagePart, StreamEvent } from "@polen/shared";
import { openDatabase, type DatabaseHandle } from "../../db/client.ts";
import { approvals } from "../../db/schema.ts";
import { ChatRepository } from "../repository.ts";
import { StreamHub } from "../stream-hub.ts";
import type { EndedTurn } from "../turn-runner.ts";
import { TurnHints } from "./service.ts";

const minute = 60_000;
const startedAt = Date.parse("2026-11-30T14:00:00.000Z");

function browserParts(): MessagePart[] {
  const read = (index: number): MessagePart => ({
    type: "tool",
    id: `read_${index}`,
    name: "user_browser_read",
    title: null,
    input: { tab: "t1" },
    output: null,
    status: "done",
  });
  return [
    {
      type: "tool",
      id: "open",
      name: "user_browser_open",
      title: null,
      input: { url: "https://docs.google.com/spreadsheets/d/northwind/edit" },
      output: null,
      status: "done",
    },
    ...Array.from({ length: 5 }, (_, index) => read(index)),
  ];
}

describe("TurnHints", () => {
  let handle: DatabaseHandle;
  let repository: ChatRepository;
  let hub: StreamHub;
  let hints: TurnHints;
  let events: StreamEvent[];

  beforeEach(async () => {
    handle = await openDatabase({ memory: true });
    repository = new ChatRepository(handle.db);
    hub = new StreamHub();
    events = [];
    hints = new TurnHints({ db: handle.db, repository, hub });
    hints.useConnectors(async () => [{ name: "Google Sheets", catalogId: "google-sheets", url: null }]);
  });

  afterEach(() => handle.close());

  async function answer(kind: "chat" | "code" = "chat", compareGroup: string | null = null) {
    const conversation = await repository.createConversation({ kind, projectId: null, model: null, effort: null });
    hub.subscribe(conversation.id, (event) => events.push(event));
    const message = await repository.insertMessage({
      conversationId: conversation.id,
      seq: 1,
      role: "assistant",
      parts: [],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup,
    });
    return { conversationId: conversation.id, messageId: message.id };
  }

  function turn(ids: { conversationId: string; messageId: string }, extra: Partial<EndedTurn> = {}): EndedTurn {
    return {
      ...ids,
      status: "done",
      startedAt,
      endedAt: startedAt + 40 * minute,
      modelCalls: 6,
      inputTokens: 600_000,
      parts: browserParts(),
      ...extra,
    };
  }

  async function waitedApproval(conversationId: string, created: number, decided: number | null) {
    await handle.db.insert(approvals).values({
      id: `apr_${created}`,
      conversationId,
      messageId: null,
      kind: "tool",
      title: "Send the weekly report",
      detail: "{}",
      source: "Northwind mail",
      status: decided === null ? "pending" : "decided",
      decision: decided === null ? null : "allow_once",
      sessionAllowed: true,
      scopeKey: "mail.send",
      createdAt: new Date(created).toISOString(),
      decidedAt: decided === null ? null : new Date(decided).toISOString(),
    });
  }

  it("saves the hints of a long turn on the answer and sends the updated answer", async () => {
    const ids = await answer();
    await waitedApproval(ids.conversationId, startedAt + 2 * minute, startedAt + 25 * minute);
    await hints.noteTurn(turn(ids));
    const saved = await repository.getMessage(ids.messageId);
    expect(saved?.hints).toEqual([
      { code: "use_connector", connector: "Google Sheets", site: "docs.google.com", uses: 6, dismissed: false },
      { code: "approval_wait", minutes: 23, dismissed: false },
    ]);
    expect(events).toContainEqual(expect.objectContaining({ type: "message" }));
  });

  it("counts a request still waiting when the turn ended, and ignores requests of other turns", async () => {
    const ids = await answer();
    await waitedApproval(ids.conversationId, startedAt - 60 * minute, startedAt - 20 * minute);
    await waitedApproval(ids.conversationId, startedAt + 30 * minute, null);
    await hints.noteTurn(turn(ids, { parts: [] }));
    expect((await repository.getMessage(ids.messageId))?.hints).toEqual([
      { code: "approval_wait", minutes: 10, dismissed: false },
    ]);
  });

  it("fires each rule once per conversation when turns end together", async () => {
    const ids = await answer();
    const next = await repository.insertMessage({
      conversationId: ids.conversationId,
      seq: 3,
      role: "assistant",
      parts: [],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    await Promise.all([hints.noteTurn(turn(ids)), hints.noteTurn(turn({ ...ids, messageId: next.id }))]);
    expect((await repository.getMessage(ids.messageId))?.hints).toHaveLength(1);
    expect((await repository.getMessage(next.id))?.hints).toBeUndefined();
  });

  it("keeps a dismissed hint dismissed", async () => {
    const ids = await answer();
    await hints.noteTurn(turn(ids));
    expect(await repository.dismissHint(ids.messageId, "use_connector")).toBe(true);
    expect(await repository.dismissHint(ids.messageId, "use_connector")).toBe(false);
    expect((await repository.getMessage(ids.messageId))?.hints).toEqual([
      { code: "use_connector", connector: "Google Sheets", site: "docs.google.com", uses: 6, dismissed: true },
    ]);
    expect(await repository.hintCodesIn(ids.conversationId)).toEqual(new Set(["use_connector"]));
  });

  it("keeps both dismissals when two hints are dismissed together", async () => {
    const ids = await answer();
    await waitedApproval(ids.conversationId, startedAt + 2 * minute, startedAt + 25 * minute);
    await hints.noteTurn(turn(ids));
    expect(
      await Promise.all([
        repository.dismissHint(ids.messageId, "use_connector"),
        repository.dismissHint(ids.messageId, "approval_wait"),
      ]),
    ).toEqual([true, true]);
    expect((await repository.getMessage(ids.messageId))?.hints?.map((hint) => hint.dismissed)).toEqual([true, true]);
  });

  it("skips short turns, code sessions and side-by-side answers", async () => {
    const short = await answer();
    await hints.noteTurn(turn(short, { endedAt: startedAt + 30_000, modelCalls: 2 }));
    expect((await repository.getMessage(short.messageId))?.hints).toBeUndefined();
    const code = await answer("code");
    await hints.noteTurn(turn(code));
    expect((await repository.getMessage(code.messageId))?.hints).toBeUndefined();
    const compared = await answer("chat", "cmp_northwind");
    await hints.noteTurn(turn(compared));
    expect((await repository.getMessage(compared.messageId))?.hints).toBeUndefined();
    expect(events).toEqual([]);
  });

  it("still gives the other hints when the connector list fails", async () => {
    hints.useConnectors(async () => {
      throw new Error("offline");
    });
    const ids = await answer();
    await waitedApproval(ids.conversationId, startedAt + 2 * minute, startedAt + 25 * minute);
    await hints.noteTurn(turn(ids));
    expect((await repository.getMessage(ids.messageId))?.hints).toEqual([
      { code: "approval_wait", minutes: 23, dismissed: false },
    ]);
  });
});
