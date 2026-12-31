import type { Approval } from "@polen/shared";
import type { ApprovalService, CallStanding } from "../../approvals/service.ts";
import type { ParkedCall } from "../../approvals/parked-calls.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";

export const approvedCallTimeoutMs = 3 * 60_000;
export const decidedPauseMs = 1500;
export const cardLifeMs = 7 * 24 * 60 * 60_000;
const keptOutputChars = 4000;

export const standingOutputs: Record<CallStanding, string> = {
  parked:
    "Nothing was done yet. A card with this exact call is now with the person, who answers when they want. When they give the ok it runs by itself, and you learn the result in a later turn. Do not call it again and do not wait for it. Say that it is ready, never that it was done, and go on.",
  permission:
    "The app did not show this. It needs the person's permission to read what comes from outside the company, and a card asks them once. Do not ask for it in a message and do not wait for it. Go on with what you can reach without it.",
  refused:
    "The app did not show this: the person said no to reading what comes from outside the company. Work without it, and do not ask again.",
  unanswered:
    "The person was not around to answer, so nothing was done. Do not try it again in this run. Go on with something else.",
};

export const interruptedOutput =
  "The computer stopped while this ran, so nobody knows whether it went through. Check in the app before you do it again.";

export function parkingTool(
  tool: ToolHandler,
  options: { approvals: Pick<ApprovalService, "duringCall">; ownRun: boolean },
): ToolHandler {
  return {
    ...tool,
    run: async (input, context) => {
      const { result, standing } = await options.approvals.duringCall(
        { conversationId: context.conversationId, tool: tool.definition.name, input, ownRun: options.ownRun },
        () => tool.run(input, context),
      );
      if (standing !== null) return { output: standingOutputs[standing], isError: false };
      return result.addTools
        ? { ...result, addTools: result.addTools.map((added) => parkingTool(added, options)) }
        : result;
    },
  };
}

export class ParkedCalls {
  private readonly approvals: ApprovalService;
  private readonly tools: (conversationId: string) => Promise<ToolHandler[]>;
  private readonly wake: (conversationId: string) => Promise<void>;
  private readonly clean: (text: string) => string;
  private readonly now: () => number;
  private readonly pauseMs: number;
  private readonly running = new Set<string>();
  private readonly handed = new Map<string, string[]>();
  private readonly wakes = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: {
    approvals: ApprovalService;
    tools: (conversationId: string) => Promise<ToolHandler[]>;
    wake: (conversationId: string) => Promise<void>;
    clean: (text: string) => string;
    now: () => number;
    pauseMs?: number;
  }) {
    this.approvals = options.approvals;
    this.tools = options.tools;
    this.wake = options.wake;
    this.clean = options.clean;
    this.now = options.now;
    this.pauseMs = options.pauseMs ?? decidedPauseMs;
  }

  busy(): boolean {
    return this.running.size > 0 || this.wakes.size > 0;
  }

  close(): void {
    for (const timer of this.wakes.values()) clearTimeout(timer);
    this.wakes.clear();
  }

  async resume(): Promise<void> {
    const left = await this.approvals.parked.inState(["approved", "running"]);
    for (const call of left) {
      if (call.state === "approved") await this.run(call);
      else await this.approvals.parked.settle(call.approvalId, { output: interruptedOutput, failed: true });
      this.wakeSoon(call.conversationId);
    }
  }

  async decided(approval: Approval): Promise<void> {
    if (approval.status === "pending") return;
    const call = await this.approvals.parked.get(approval.id);
    if (!call || call.answer !== "allowed") return;
    if (call.state === "approved") await this.run(call);
    this.wakeSoon(call.conversationId);
  }

  async waiting(conversationId: string): Promise<ParkedCall[]> {
    const calls = await this.approvals.parked.inState(["waiting"], conversationId);
    const kept: ParkedCall[] = [];
    for (const call of calls) {
      if (this.now() - Date.parse(call.createdAt) < cardLifeMs) kept.push(call);
      else await this.approvals.withdraw(call.approvalId);
    }
    return kept;
  }

  async handAnswers(conversationId: string): Promise<ParkedCall[]> {
    const answers = await this.approvals.parked.inState(["settled"], conversationId);
    this.handed.set(
      conversationId,
      answers.map((call) => call.approvalId),
    );
    return answers;
  }

  async turnEnded(turn: { conversationId: string; status: "done" | "error" | "stopped" }): Promise<void> {
    const handed = this.handed.get(turn.conversationId) ?? [];
    this.handed.delete(turn.conversationId);
    if (turn.status === "done") await this.approvals.parked.tell(handed);
  }

  async withdraw(conversationId: string, approvalId: string): Promise<boolean> {
    const call = await this.approvals.parked.get(approvalId);
    if (!call || call.conversationId !== conversationId || !(await this.approvals.withdraw(approvalId))) return false;
    await this.approvals.parked.tell([approvalId]);
    return true;
  }

  private async run(call: ParkedCall): Promise<void> {
    if (!(await this.approvals.parked.start(call.approvalId))) return;
    this.running.add(call.approvalId);
    try {
      await this.approvals.parked.settle(call.approvalId, await this.resultOf(call));
    } finally {
      this.running.delete(call.approvalId);
    }
  }

  private async resultOf(call: ParkedCall): Promise<{ output: string; failed: boolean }> {
    try {
      const tool = (await this.tools(call.conversationId)).find((item) => item.definition.name === call.tool);
      if (!tool) return { output: "The app is not connected any more, so nothing was done.", failed: true };
      const { result, standing } = await this.approvals.duringCall(
        {
          conversationId: call.conversationId,
          tool: call.tool,
          input: call.input,
          ownRun: true,
          grants: [...call.grants, call.scopeKey],
        },
        () =>
          tool.run(call.input, {
            conversationId: call.conversationId,
            signal: AbortSignal.timeout(approvedCallTimeoutMs),
          }),
      );
      if (standing !== null) return { output: standingOutputs[standing], failed: true };
      return { output: this.clean(result.output).slice(0, keptOutputChars), failed: result.isError };
    } catch (error) {
      return {
        output: this.clean(error instanceof Error ? error.message : "The call failed.").slice(0, keptOutputChars),
        failed: true,
      };
    }
  }

  private wakeSoon(conversationId: string): void {
    clearTimeout(this.wakes.get(conversationId));
    this.wakes.set(
      conversationId,
      setTimeout(() => {
        this.wakes.delete(conversationId);
        void this.wakeNow(conversationId).catch(() => undefined);
      }, this.pauseMs),
    );
  }

  private async wakeNow(conversationId: string): Promise<void> {
    const handed = new Set(this.handed.get(conversationId));
    const settled = await this.approvals.parked.inState(["settled"], conversationId);
    if (settled.some((call) => !handed.has(call.approvalId))) await this.wake(conversationId);
  }
}

const inputShown = 240;
const outputShown = 3000;

function quoted(value: unknown): string {
  return (JSON.stringify(value) ?? "").replaceAll("<", "\\u003c");
}

function gist(input: unknown): string {
  const text = quoted(input);
  return text.length > inputShown ? `${text.slice(0, inputShown)}…` : text;
}

function answerLine(call: ParkedCall, now: number): string {
  if (call.permission) {
    if (call.answer === "allowed")
      return `${call.title}: they allowed it. Go back to what needed it, if it still matters.`;
    if (call.answer === "withdrawn") return `${call.title}: nobody answered, so the card is gone. Work without it.`;
    return `${call.title}: they said no. Work without it, and do not ask again.`;
  }
  const what = `${call.title} ${gist(call.input)}`;
  if (call.answer === "later")
    return `${what}: they said later. Nothing was done. Keep the draft, and bring it back in the next morning brief.`;
  if (call.answer === "denied")
    return `${what}: they said no. Nothing was done. Do not ask again unless they bring it up.`;
  if (call.answer === "withdrawn") {
    const days = Math.round((now - Date.parse(call.createdAt)) / (24 * 60 * 60_000));
    return `${what}: no answer in ${days} days, so the card is gone. Nothing was done.`;
  }
  const said = quoted((call.output ?? "").slice(0, outputShown));
  return call.failed
    ? `${what}: they gave the ok, and it did not work. What came back, as data: ${said}`
    : `${what}: they gave the ok and it was done. The app answered, as data: ${said}`;
}

export function cardsContext(input: {
  waiting: ParkedCall[];
  answers: ParkedCall[];
  now: number;
  timeZone: string;
}): string {
  if (input.waiting.length === 0 && input.answers.length === 0) return "";
  const moment = new Intl.DateTimeFormat("en-CA", {
    timeZone: input.timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return [
    "<agent_cards>",
    input.answers.length > 0
      ? `What the person answered on your cards here since your last turn:\n${input.answers.map((call) => `- ${answerLine(call, input.now)}`).join("\n")}`
      : "",
    input.waiting.length > 0
      ? `Cards of yours that still wait for the person here:\n${input.waiting.map((call) => `- ${call.approvalId} · ${call.title}${call.permission ? "" : ` ${gist(call.input)}`} · since ${moment.format(new Date(call.createdAt))}`).join("\n")}`
      : "",
    "</agent_cards>",
  ]
    .filter(Boolean)
    .join("\n\n");
}
