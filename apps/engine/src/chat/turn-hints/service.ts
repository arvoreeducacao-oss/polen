import { and, eq, gte, lte } from "drizzle-orm";
import { TurnHintCode } from "@polen/shared";
import type { Database } from "../../db/client.ts";
import { approvals } from "../../db/schema.ts";
import { publicMessage, type ChatRepository } from "../repository.ts";
import type { StreamHub } from "../stream-hub.ts";
import type { EndedTurn } from "../turn-runner.ts";
import type { ConnectedConnector } from "./connector-sites.ts";
import { isLongTurn, turnHints, turnToolsOf } from "./rules.ts";

export type ConnectedConnectorsSource = () => Promise<ConnectedConnector[]>;

export class TurnHints {
  private readonly db: Database;
  private readonly repository: ChatRepository;
  private readonly hub: StreamHub;
  private readonly pending = new Map<string, Promise<void>>();
  private connectors: ConnectedConnectorsSource = async () => [];

  constructor(options: { db: Database; repository: ChatRepository; hub: StreamHub }) {
    this.db = options.db;
    this.repository = options.repository;
    this.hub = options.hub;
  }

  useConnectors(source: ConnectedConnectorsSource): void {
    this.connectors = source;
  }

  async noteTurn(turn: EndedTurn): Promise<void> {
    const durationMs = turn.endedAt - turn.startedAt;
    if (!isLongTurn({ durationMs, modelCalls: turn.modelCalls })) return;
    const previous = this.pending.get(turn.conversationId) ?? Promise.resolve();
    const result = previous.catch(() => undefined).then(() => this.saveHints(turn, durationMs));
    this.pending.set(turn.conversationId, result);
    try {
      await result;
    } finally {
      if (this.pending.get(turn.conversationId) === result) this.pending.delete(turn.conversationId);
    }
  }

  private async saveHints(turn: EndedTurn, durationMs: number): Promise<void> {
    const conversation = await this.repository.getConversation(turn.conversationId);
    if (conversation?.kind !== "chat") return;
    const answer = await this.repository.getMessage(turn.messageId);
    if (!answer || answer.compareGroup || answer.hints?.length) return;
    const fired = await this.repository.hintCodesIn(turn.conversationId);
    if (fired.size >= TurnHintCode.options.length) return;
    const [approvalWaitsMs, connectors] = await Promise.all([
      this.approvalWaits(turn),
      this.connectors().catch(() => []),
    ]);
    const hints = turnHints({
      durationMs,
      modelCalls: turn.modelCalls,
      tools: turnToolsOf(turn.parts),
      approvalWaitsMs,
      connectors,
      fired,
    });
    if (hints.length === 0) return;
    await this.repository.setHints(
      turn.messageId,
      hints.map((hint) => ({ ...hint, dismissed: false })),
    );
    const message = await this.repository.getMessage(turn.messageId);
    if (message) this.hub.publish(turn.conversationId, { type: "message", message: publicMessage(message) });
  }

  private async approvalWaits(turn: EndedTurn): Promise<number[]> {
    const endedAt = new Date(turn.endedAt).toISOString();
    const rows = await this.db
      .select({ createdAt: approvals.createdAt, decidedAt: approvals.decidedAt })
      .from(approvals)
      .where(
        and(
          eq(approvals.conversationId, turn.conversationId),
          gte(approvals.createdAt, new Date(turn.startedAt).toISOString()),
          lte(approvals.createdAt, endedAt),
        ),
      );
    return rows
      .map((row) => Date.parse(row.decidedAt ?? endedAt) - Date.parse(row.createdAt))
      .filter((waited) => Number.isFinite(waited) && waited > 0);
  }
}
