import { afterEach, describe, expect, it } from "vitest";
import type { Approval, MessagePart } from "@polen/shared";
import { ApprovalService } from "../../approvals/service.ts";
import { StreamHub } from "../../chat/stream-hub.ts";
import { openDatabase, type DatabaseHandle } from "../../db/client.ts";
import { QuestionPrompts } from "./prompts.ts";
import { questionRoutes } from "./routes.ts";
import { askQuestionTool } from "./tools.ts";

const handles: DatabaseHandle[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
});

const focus = {
  header: "Focus",
  question: "What should the deck lead with?",
  options: [
    { label: "Result against the goal", description: "Opens with the quarter's number", recommended: true },
    { label: "Growth by region", description: "Shows where sales grew and fell" },
    { label: "Next quarter's plan" },
  ],
};

const content = {
  header: "Content",
  question: "What goes in the deck?",
  multiple: true,
  options: [
    { label: "Monthly sales chart", recommended: true },
    { label: "Sales ranking" },
    { label: "Same quarter last year", recommended: true },
  ],
};

async function setup(options: { waitMs?: number; autonomous?: boolean } = {}) {
  const handle = await openDatabase({ memory: true });
  handles.push(handle);
  const hub = new StreamHub();
  const approvals = new ApprovalService({
    db: handle.db,
    hub,
    allowEverything: async () => true,
    autonomous: async () => options.autonomous === true,
  });
  const prompts = new QuestionPrompts({ approvals, ...(options.waitMs ? { waitMs: options.waitMs } : {}) });
  const tool = askQuestionTool(prompts);
  const app = questionRoutes(prompts);
  const streamed: Approval[] = [];
  hub.subscribe("conv_northwind", (event) => {
    if (event.type === "approval") streamed.push(event.approval);
  });
  const controller = new AbortController();
  const ask = (questions: unknown[] = [focus, content]) =>
    tool.run({ questions }, { conversationId: "conv_northwind", signal: controller.signal });
  const pending = async () => {
    await expect.poll(async () => (await approvals.listPending()).length).toBe(1);
    const [approval] = await approvals.listPending();
    if (!approval) throw new Error("no approval");
    return approval;
  };
  const answer = (id: string, body: unknown) =>
    app.request(`/${id}/answers`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    });
  return { approvals, ask, pending, answer, streamed, controller, tool };
}

function answersPart(parts: MessagePart[] | undefined) {
  const part = parts?.[0];
  if (part?.type !== "question_answers") throw new Error("no answers part");
  return part;
}

describe("asking the person with options", () => {
  it("shows a card that waits even when everything is allowed, and gives the model the picked labels", async () => {
    const { ask, pending, answer, streamed } = await setup();

    const result = ask();
    const approval = await pending();
    expect(approval).toMatchObject({
      kind: "question",
      status: "pending",
      sessionAllowed: false,
      message: { key: "question.waiting", params: { question: focus.question } },
      question: {
        questions: [
          { header: "Focus", multiple: false },
          { header: "Content", multiple: true },
        ],
      },
    });
    expect(approval.question?.questions[0]?.options[0]).toMatchObject({ recommended: true });

    const response = await answer(approval.id, {
      answers: [
        { picked: [0], other: null, skipped: false },
        { picked: [0, 2], other: "Risks for next quarter", skipped: false },
      ],
      written: null,
    });
    expect(response.status).toBe(200);

    const done = await result;
    expect(done.isError).toBe(false);
    expect(done.output).toContain('1. Focus (What should the deck lead with?): "Result against the goal"');
    expect(done.output).toContain(
      '2. Content (What goes in the deck?): "Monthly sales chart"; "Same quarter last year"; in their own words: "Risks for next quarter"',
    );
    expect(done.output).toContain("in this same reply");
    expect(answersPart(done.parts)).toMatchObject({
      approvalId: approval.id,
      written: null,
      items: [
        { header: "Focus", answers: ["Result against the goal"], status: "answered" },
        {
          header: "Content",
          answers: ["Monthly sales chart", "Same quarter last year", "Risks for next quarter"],
          status: "answered",
        },
      ],
    });
    expect(streamed.at(-1)).toMatchObject({ id: approval.id, status: "allowed", decidedBy: "person" });
  });

  it("goes on with the recommended option when the person skips, and says so to the model", async () => {
    const { ask, pending, answer } = await setup();
    const result = ask();
    const approval = await pending();

    await answer(approval.id, {
      answers: [
        { picked: [1], other: null, skipped: false },
        { picked: [], other: null, skipped: true },
      ],
      written: null,
    });

    const done = await result;
    expect(done.output).toContain('"Growth by region"');
    expect(done.output).toContain(
      'skipped; go on with your recommended options "Monthly sales chart", "Same quarter last year"',
    );
    expect(done.output).toContain("say in your answer which option you used");
    expect(answersPart(done.parts).items[1]).toMatchObject({
      status: "skipped",
      answers: ["Monthly sales chart", "Same quarter last year"],
    });
  });

  it("takes what the person wrote in the message box as the answer to what they did not pick", async () => {
    const { ask, pending, answer } = await setup();
    const result = ask();
    const approval = await pending();

    await answer(approval.id, {
      answers: [{ picked: [0], other: null, skipped: false }],
      written: "Only the chart, and keep it short",
    });

    const done = await result;
    expect(done.output).toContain('"Result against the goal"');
    expect(done.output).toContain("not picked; see what they wrote below");
    expect(done.output).toContain('the person wrote: "Only the chart, and keep it short"');
    expect(answersPart(done.parts)).toMatchObject({
      written: "Only the chart, and keep it short",
      items: [{ status: "answered" }, { status: "written", answers: [] }],
    });
  });

  it("refuses answers that do not fit the questions and keeps waiting", async () => {
    const { ask, pending, answer, controller } = await setup();
    const result = ask();
    const approval = await pending();

    const twoForOne = await answer(approval.id, {
      answers: [{ picked: [0, 1], other: null, skipped: false }],
      written: null,
    });
    expect(twoForOne.status).toBe(400);
    const missingOption = await answer(approval.id, {
      answers: [{ picked: [3], other: null, skipped: false }],
      written: null,
    });
    expect(missingOption.status).toBe(400);
    const nothing = await answer(approval.id, {
      answers: [{ picked: [], other: null, skipped: false }],
      written: null,
    });
    expect(nothing.status).toBe(400);
    const oneOfTwo = await answer(approval.id, {
      answers: [{ picked: [0], other: null, skipped: false }],
      written: null,
    });
    expect(oneOfTwo.status).toBe(400);
    expect((await pending()).status).toBe("pending");

    controller.abort();
    expect((await result).output).toContain("stopped");
  });

  it("answers 404 for a question that is no longer open", async () => {
    const { answer } = await setup();
    const response = await answer("apr_gone", { answers: [], written: null });
    expect(response.status).toBe(404);
  });

  it("tells the model to go on with the recommended options when nobody can answer", async () => {
    const { ask, approvals } = await setup({ autonomous: true });
    const done = await ask();
    expect(done.isError).toBe(false);
    expect(done.output).toContain("No one can answer questions in this conversation");
    expect(done.output).toContain('1. Focus: skipped; go on with your recommended option "Result against the goal"');
    expect(done.parts).toBeUndefined();
    expect(await approvals.listPending()).toEqual([]);
  });

  it("stops waiting after the time limit and goes on with the recommended options", async () => {
    const { ask } = await setup({ waitMs: 30 });
    const done = await ask([focus]);
    expect(done.output).toContain("Nobody answered the questions in time");
    expect(done.output).toContain('"Result against the goal"');
  });

  it("treats a skip from another device as skipping every question", async () => {
    const { ask, pending, approvals } = await setup();
    const result = ask([focus]);
    const approval = await pending();
    await approvals.decide(approval.id, "deny");
    const done = await result;
    expect(done.output).toContain("The person skipped the questions");
  });

  it("never settles a question through the generic allow route", async () => {
    const { ask, pending, approvals, controller } = await setup();
    const result = ask([focus]);
    const approval = await pending();
    expect(await approvals.decide(approval.id, "allow_once")).toBeNull();
    controller.abort();
    await result;
  });

  it("explains what is wrong with a question the model wrote badly", async () => {
    const { tool } = await setup();
    const run = (questions: unknown) =>
      tool.run({ questions }, { conversationId: "conv_northwind", signal: new AbortController().signal });

    const oneOption = await run([{ ...focus, options: [focus.options[0]] }]);
    expect(oneOption.isError).toBe(true);
    expect(oneOption.output).toContain("questions.0.options");

    const twoRecommended = await run([
      { ...focus, options: focus.options.map((option) => ({ ...option, recommended: true })) },
    ]);
    expect(twoRecommended.isError).toBe(true);
    expect(twoRecommended.output).toContain("recommend only one");

    const tooMany = await run([focus, focus, focus, focus, focus]);
    expect(tooMany.isError).toBe(true);
  });

  it("keeps the question on the approval so the conversation can list it later", async () => {
    const { ask, pending, approvals, answer } = await setup();
    const result = ask([focus]);
    const approval = await pending();
    await answer(approval.id, { answers: [{ picked: [2], other: null, skipped: false }], written: null });
    await result;
    const [listed] = await approvals.listForConversation("conv_northwind");
    expect(listed).toMatchObject({
      kind: "question",
      status: "allowed",
      question: { questions: [{ header: "Focus" }] },
    });
  });
});
