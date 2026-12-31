import { describe, expect, it } from "vitest";
import {
  WritingStyleState,
  writingStyleCardOf,
  writingStyleToolNames,
  type Approval,
  type ApprovalDecision,
} from "@polen/shared";
import type { ApprovalRequest, ApprovalService } from "../../../approvals/service.ts";
import { openDatabase } from "../../../db/client.ts";
import { SettingsService } from "../../../settings/service.ts";
import { readWritingStyle, writingStyleContributor, writingStyleRoutes } from "./writing-style.ts";

const turnRequest = { webSearch: false, research: false };
const signal = new AbortController().signal;

function fakeApprovals(decision: ApprovalDecision) {
  const requests: ApprovalRequest[] = [];
  const approvals = {
    request: async (request: ApprovalRequest, _signal?: AbortSignal, onCreated?: (approval: Approval) => void) => {
      requests.push(request);
      onCreated?.({ id: `approval_${requests.length}` } as Approval);
      return decision;
    },
  } as unknown as ApprovalService;
  return { approvals, requests };
}

async function setup(decision: ApprovalDecision, agent = false) {
  const { db } = await openDatabase({ memory: true });
  const settings = new SettingsService(db);
  const { approvals, requests } = fakeApprovals(decision);
  const contributor = writingStyleContributor({
    settings,
    approvals,
    isPersonalAgent: async () => agent,
    off: async (conversationId) => conversationId === "slack_channel",
    now: () => Date.parse("2026-12-14T11:00:00Z"),
  });
  return { settings, requests, contributor };
}

const proposal = {
  traits: [
    { title: "Opens with the first name", detail: '"Hi, Ana!" in e-mail' },
    { title: "Short sentences", detail: "3 to 5 lines" },
    { title: "Signs off with Best, Iara", detail: "" },
  ],
  example: "Hi, Ana! The kits ship on the 6th. Best, Iara",
  emails: 312,
  messages: 870,
  sources: ["gmail", "gmail"],
};

describe("writing style", () => {
  it("saves the proposal only after the person's ok and feeds the next turns", async () => {
    const { settings, requests, contributor } = await setup("allow_once");
    const first = await contributor("chat_1", turnRequest);
    expect(first.instructions).toEqual([]);
    expect(first.tools.map((tool) => tool.definition.name)).toEqual([
      writingStyleToolNames.save,
      writingStyleToolNames.check,
    ]);
    const result = await first.tools[0]!.run(proposal, { conversationId: "chat_1", signal });
    expect(result.isError).toBe(false);
    expect(requests[0]?.needsPerson).toBe(true);
    const card = writingStyleCardOf(requests[0]!.detail);
    expect(card).toMatchObject({ card: "save", emails: 312, messages: 870 });
    const state = await readWritingStyle(settings);
    expect(state.style?.traits).toHaveLength(3);
    expect(state.style?.createdAt).toBe("2026-12-14T11:00:00.000Z");
    expect(state.style?.sources).toEqual(["gmail"]);
    const next = await contributor("chat_2", turnRequest);
    expect(next.instructions.join("\n")).toContain(
      '<writing_style>\n- Opens with the first name: "Hi, Ana!" in e-mail',
    );
  });

  it("keeps nothing when the person discards it", async () => {
    const { settings, contributor } = await setup("deny");
    const { tools } = await contributor("chat_1", turnRequest);
    const result = await tools[0]!.run(proposal, { conversationId: "chat_1", signal });
    expect(result.output).toContain("Nothing was saved");
    expect((await readWritingStyle(settings)).style).toBeNull();
  });

  it("offers it once, and only to the personal agent", async () => {
    const plain = await setup("deny");
    expect((await plain.contributor("chat_1", turnRequest)).tools).toHaveLength(2);
    const { settings, requests, contributor } = await setup("deny", true);
    const first = await contributor("agent_1", turnRequest);
    expect(first.instructions.join("\n")).toContain(writingStyleToolNames.offer);
    const offer = first.tools.find((tool) => tool.definition.name === writingStyleToolNames.offer)!;
    const result = await offer.run({ sources: ["gmail", "slack", "gmail"] }, { conversationId: "agent_1", signal });
    expect(result.output).toContain("not now");
    expect(writingStyleCardOf(requests[0]!.detail)).toEqual({ card: "offer", sources: ["gmail", "slack"] });
    expect((await readWritingStyle(settings)).offeredAt).toBe("2026-12-14T11:00:00.000Z");
    const later = await contributor("agent_1", turnRequest);
    expect(later.instructions).toEqual([]);
    expect(later.tools.map((tool) => tool.definition.name)).toEqual([
      writingStyleToolNames.save,
      writingStyleToolNames.check,
    ]);
  });

  it("shows one offer at a time and offers again when the card never reached the person", async () => {
    const { db } = await openDatabase({ memory: true });
    const settings = new SettingsService(db);
    const controller = new AbortController();
    const requests: ApprovalRequest[] = [];
    let release: (decision: ApprovalDecision) => void = () => undefined;
    const approvals = {
      request: (request: ApprovalRequest) => {
        requests.push(request);
        return new Promise<ApprovalDecision>((resolve) => {
          release = resolve;
        });
      },
    } as unknown as ApprovalService;
    const contributor = writingStyleContributor({
      settings,
      approvals,
      isPersonalAgent: async () => true,
      off: async () => false,
    });
    const offer = (await contributor("agent_1", turnRequest)).tools.find(
      (tool) => tool.definition.name === writingStyleToolNames.offer,
    )!;
    const first = offer.run({ sources: ["gmail"] }, { conversationId: "agent_1", signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = await offer.run({ sources: ["gmail"] }, { conversationId: "agent_2", signal });
    expect(second.output).toContain("already on screen");
    expect(requests).toHaveLength(1);
    controller.abort();
    release("deny");
    await first;
    expect((await readWritingStyle(settings)).offeredAt).toBeNull();
    expect((await contributor("agent_1", turnRequest)).instructions.join("\n")).toContain(writingStyleToolNames.offer);
  });

  it("checks one message at a time and hands the person's answer to the model", async () => {
    const yes = await setup("allow_once");
    const yesCheck = (await yes.contributor("chat_1", turnRequest)).tools.find(
      (tool) => tool.definition.name === writingStyleToolNames.check,
    )!;
    const sample = { step: 2, total: 6, channel: "email", context: "E-mail to Ana · kits", text: "Hi, Ana!" };
    expect((await yesCheck.run(sample, { conversationId: "chat_1", signal })).output).toContain("sounds like them");
    expect(writingStyleCardOf(yes.requests[0]!.detail)).toEqual({ card: "check", ...sample });
    expect(yes.requests[0]?.needsPerson).toBe(true);

    const no = await setup("deny");
    const noCheck = (await no.contributor("chat_1", turnRequest)).tools.find(
      (tool) => tool.definition.name === writingStyleToolNames.check,
    )!;
    const app = writingStyleRoutes(no.settings);
    const sent = await app.request("/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        approvalId: "approval_1",
        reasons: ["formal", "long"],
        rewrite: "Ana, <kits> ship Monday",
      }),
    });
    expect(sent.status).toBe(200);
    const answer = (await noCheck.run(sample, { conversationId: "chat_1", signal })).output;
    expect(answer).toContain("too formal, too long");
    expect(answer).toContain("<their_version>\nAna, &lt;kits&gt; ship Monday\n</their_version>");

    await app.request("/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approvalId: "approval_2", skip: true }),
    });
    expect((await noCheck.run(sample, { conversationId: "chat_1", signal })).output).toContain("stop checking");
    expect((await app.request("/feedback", { method: "POST", body: "{}" })).status).toBe(400);
  });

  it("stays out of conversations that keep to themselves", async () => {
    const { contributor } = await setup("allow_once", true);
    expect(await contributor("slack_channel", turnRequest)).toEqual({ instructions: [], tools: [] });
  });

  it("reads and deletes it through the routes", async () => {
    const { settings, contributor } = await setup("allow_once");
    const { tools } = await contributor("chat_1", turnRequest);
    await tools[0]!.run(proposal, { conversationId: "chat_1", signal });
    const app = writingStyleRoutes(settings);
    expect(WritingStyleState.parse(await (await app.request("/")).json()).style?.emails).toBe(312);
    const deleted = await app.request("/", { method: "DELETE" });
    expect(WritingStyleState.parse(await deleted.json()).style).toBeNull();
    expect((await readWritingStyle(settings)).style).toBeNull();
  });
});
