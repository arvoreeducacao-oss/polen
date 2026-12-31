import {
  maxSlackApprovalDetailChars,
  type Approval,
  type ModelSelection,
  type SlackPlace,
  type SlackTurnApproval,
  type SlackTurnStart,
  type SlackTurnStatus,
  type TurnFile,
} from "@polen/shared";
import type { ApprovalService } from "../../approvals/service.ts";
import { ChatError, type ChatService } from "../../chat/chat-service.ts";
import type { ChatRepository, StoredMessage } from "../../chat/repository.ts";
import type { TurnRunner } from "../../chat/turn-runner.ts";
import {
  answerOf,
  cutShortCode,
  partsUsePersonData,
  progressOf,
  slackTurnText,
  turnReportOf,
  withoutRoomLine,
} from "./answer.ts";
import type { SlackStore, SlackThread, SlackTurn } from "./store.ts";

const startingCode = "starting";

export class SlackTurnError extends Error {
  readonly code: string;
  readonly status: 400 | 404 | 409;

  constructor(code: string, status: 400 | 404 | 409) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export type SlackServiceDeps = {
  store: SlackStore;
  chat: ChatService;
  repository: ChatRepository;
  runner: TurnRunner;
  approvals: ApprovalService;
  chatModel: () => Promise<ModelSelection | null>;
  turnFiles?: (files: readonly TurnFile[], conversationId: string) => Promise<string[]>;
  outputFiles?: (turn: { requestId: string; conversationId: string; since: number }) => Promise<TurnFile[]>;
  now: () => number;
};

export class SlackService {
  private readonly deps: SlackServiceDeps;
  private readonly collecting = new Map<string, Promise<TurnFile[]>>();

  constructor(deps: SlackServiceDeps) {
    this.deps = deps;
  }

  async start(turn: SlackTurnStart): Promise<{ status: SlackTurnStatus; created: boolean }> {
    const existing = await this.deps.store.turn(turn.requestId);
    if (existing) return { status: await this.statusOf(existing), created: false };
    const thread = await this.threadFor(turn);
    if (this.deps.runner.isRunning(thread.conversationId)) throw new SlackTurnError("busy", 409);
    const reserved: SlackTurn = {
      requestId: turn.requestId,
      threadKey: thread.threadKey,
      conversationId: thread.conversationId,
      assistantMessageId: null,
      errorCode: startingCode,
    };
    if (!(await this.deps.store.reserveTurn(reserved, this.isoNow()))) {
      const raced = await this.deps.store.turn(turn.requestId);
      if (!raced) throw new SlackTurnError("not_found", 404);
      return { status: await this.statusOf(raced), created: false };
    }
    const result = await this.send(thread.conversationId, turn);
    if (result.errorCode === "busy") {
      await this.deps.store.removeTurn(turn.requestId);
      throw new SlackTurnError("busy", 409);
    }
    await this.deps.store.finishStart(turn.requestId, result);
    return { status: await this.statusOf({ ...reserved, ...result }), created: true };
  }

  async status(requestId: string): Promise<SlackTurnStatus> {
    const turn = await this.deps.store.turn(requestId);
    if (!turn) throw new SlackTurnError("not_found", 404);
    return this.statusOf(turn);
  }

  async stop(requestId: string): Promise<SlackTurnStatus> {
    const turn = await this.deps.store.turn(requestId);
    if (!turn) throw new SlackTurnError("not_found", 404);
    const current = await this.statusOf(turn);
    if (current.state !== "running" && current.state !== "waiting_approval") return current;
    this.deps.runner.stop(turn.conversationId);
    return this.statusOf(turn);
  }

  async channelConversation(conversationId: string): Promise<boolean> {
    const place = (await this.deps.store.threadOfConversation(conversationId))?.place;
    return place === "channel" || place === "meeting";
  }

  async placeOf(conversationId: string): Promise<SlackPlace | null> {
    return (await this.deps.store.threadOfConversation(conversationId))?.place ?? null;
  }

  private async threadFor(turn: SlackTurnStart): Promise<SlackThread> {
    const { threadKey, place } = turn;
    const known = await this.deps.store.thread(threadKey);
    if (known) {
      if (known.place !== place) throw new SlackTurnError("place_mismatch", 400);
      if (await this.deps.repository.getConversation(known.conversationId)) return known;
    }
    const conversation = await this.deps.repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    if (turn.title) await this.deps.repository.updateConversation(conversation.id, { title: turn.title });
    const thread = { threadKey, conversationId: conversation.id, place };
    if (known) await this.deps.store.replaceThread(thread);
    else await this.deps.store.insertThread(thread, this.isoNow());
    const stored = await this.deps.store.thread(threadKey);
    if (!stored) throw new SlackTurnError("not_found", 404);
    return stored;
  }

  private async send(
    conversationId: string,
    turn: SlackTurnStart,
  ): Promise<{ assistantMessageId: string | null; errorCode: string | null }> {
    try {
      const model = await this.deps.chatModel();
      if (!model) return { assistantMessageId: null, errorCode: "no_connection" };
      const files = turn.files ?? [];
      const attachmentIds =
        files.length > 0 && this.deps.turnFiles ? await this.deps.turnFiles(files, conversationId) : [];
      if (files.length > 0 && attachmentIds.length < files.length) {
        return { assistantMessageId: null, errorCode: "files_unavailable" };
      }
      const { assistants } = await this.deps.chat.send(conversationId, {
        text: slackTurnText(turn),
        attachmentIds,
        model,
        tools: { webSearch: false, research: false },
      });
      const first = assistants[0];
      return first
        ? { assistantMessageId: first.id, errorCode: null }
        : { assistantMessageId: null, errorCode: "no_answer" };
    } catch (error) {
      if (error instanceof ChatError) return { assistantMessageId: null, errorCode: error.code };
      throw error;
    }
  }

  private async statusOf(turn: SlackTurn): Promise<SlackTurnStatus> {
    const base = { requestId: turn.requestId, conversationPath: `/c/${turn.conversationId}` };
    if (!turn.assistantMessageId) {
      if (turn.errorCode === startingCode && this.deps.runner.isRunning(turn.conversationId)) {
        return { ...base, state: "running", answer: null, usedData: false, errorCode: null };
      }
      const errorCode = turn.errorCode === startingCode ? "interrupted" : (turn.errorCode ?? "no_answer");
      return { ...base, state: "failed", answer: null, usedData: false, errorCode };
    }
    const message = await this.deps.repository.getMessage(turn.assistantMessageId);
    if (!message) return { ...base, state: "failed", answer: null, usedData: false, errorCode: "not_found" };
    const usedData = await this.usedPersonData(turn.conversationId, message);
    if (message.status === "streaming") {
      const waiting = (await this.deps.approvals.listPending()).filter(
        (approval) => approval.conversationId === turn.conversationId,
      );
      if (waiting.length === 0) {
        const progress = progressOf(message.parts);
        return {
          ...base,
          state: "running",
          answer: null,
          usedData,
          errorCode: null,
          ...(progress ? { progress } : {}),
        };
      }
      return {
        ...base,
        state: "waiting_approval",
        answer: null,
        usedData,
        errorCode: null,
        approvals: waiting.slice(0, 10).map(turnApproval),
      };
    }
    const answer = answerOf(message.parts);
    const cutShort = answer ? null : cutShortCode(message.parts);
    const report = turnReportOf(message);
    if (message.status === "done" && !message.errorCode && !cutShort) {
      const shown = (await this.placeOf(turn.conversationId)) === "meeting" ? withoutRoomLine(message.parts) : null;
      if (shown) await this.deps.repository.saveParts(message.id, shown);
      const files = await this.outputFilesOf(turn);
      return {
        ...base,
        state: "done",
        answer,
        usedData,
        errorCode: null,
        ...(files.length > 0 ? { files } : {}),
        report,
      };
    }
    return {
      ...base,
      state: "failed",
      answer: null,
      usedData,
      errorCode: message.errorCode ?? (message.status === "stopped" ? "stopped" : (cutShort ?? "no_answer")),
      report,
    };
  }

  private async outputFilesOf(turn: SlackTurn): Promise<TurnFile[]> {
    const collect = this.deps.outputFiles;
    if (!collect) return [];
    const running = this.collecting.get(turn.requestId);
    if (running) return running;
    const job = (async () => {
      const kept = await this.deps.store.outputFiles(turn.requestId);
      if (!kept) return [];
      if (kept.files) return kept.files;
      const files = await collect({
        requestId: turn.requestId,
        conversationId: turn.conversationId,
        since: Date.parse(kept.startedAt),
      }).catch(() => null);
      if (!files) return [];
      await this.deps.store.saveOutputFiles(turn.requestId, files);
      return files;
    })().finally(() => this.collecting.delete(turn.requestId));
    this.collecting.set(turn.requestId, job);
    return job;
  }

  private async usedPersonData(conversationId: string, upTo: StoredMessage): Promise<boolean> {
    const history = await this.deps.repository.listMessages(conversationId);
    return [...history.filter((message) => message.seq < upTo.seq), upTo].some(
      (message) => message.role === "assistant" && partsUsePersonData(message.parts),
    );
  }

  private isoNow(): string {
    return new Date(this.deps.now()).toISOString();
  }
}

function turnApproval(approval: Approval): SlackTurnApproval {
  return {
    id: approval.id,
    kind: approval.kind,
    title: approval.title.slice(0, 300),
    detail: approval.detail.slice(0, maxSlackApprovalDetailChars),
    createdAt: approval.createdAt,
  };
}
