import { and, asc, eq, gte, inArray } from "drizzle-orm";
import { z } from "zod";
import { ApprovalPlace } from "@polen/shared";
import type { Database } from "../db/client.ts";
import { parkedCalls } from "../db/schema.ts";

export type ParkedAnswer = "allowed" | "denied" | "later" | "withdrawn";

export type ParkedCall = {
  approvalId: string;
  conversationId: string;
  tool: string;
  input: unknown;
  title: string;
  source: string;
  scopeKey: string;
  grants: string[];
  permission: boolean;
  place: ApprovalPlace | null;
  state: "waiting" | "approved" | "running" | "settled" | "told";
  answer: ParkedAnswer | null;
  output: string | null;
  failed: boolean;
  createdAt: string;
  answeredAt: string | null;
};

export type NewParkedCall = Pick<
  ParkedCall,
  | "approvalId"
  | "conversationId"
  | "tool"
  | "input"
  | "title"
  | "source"
  | "scopeKey"
  | "grants"
  | "permission"
  | "place"
  | "createdAt"
>;

const Grants = z.array(z.string());

function read(json: string | null): unknown {
  if (json === null) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function written(input: unknown): string {
  return JSON.stringify(input ?? {});
}

function parkedCall(row: typeof parkedCalls.$inferSelect): ParkedCall {
  const { inputJson, grantsJson, placeJson, ...rest } = row;
  const grants = Grants.safeParse(read(grantsJson));
  const place = ApprovalPlace.safeParse(read(placeJson));
  return {
    ...rest,
    input: read(inputJson),
    grants: grants.success ? grants.data : [],
    place: place.success ? place.data : null,
  };
}

export class ParkedCallStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async add(call: NewParkedCall): Promise<void> {
    const { input, grants, place, ...columns } = call;
    await this.db.insert(parkedCalls).values({
      ...columns,
      inputJson: written(input),
      grantsJson: JSON.stringify(grants),
      placeJson: place ? JSON.stringify(place) : null,
      state: "waiting",
    });
  }

  async get(approvalId: string): Promise<ParkedCall | null> {
    const [row] = await this.db.select().from(parkedCalls).where(eq(parkedCalls.approvalId, approvalId)).limit(1);
    return row ? parkedCall(row) : null;
  }

  async inState(states: ParkedCall["state"][], conversationId?: string): Promise<ParkedCall[]> {
    const rows = await this.db
      .select()
      .from(parkedCalls)
      .where(
        and(
          inArray(parkedCalls.state, states),
          ...(conversationId ? [eq(parkedCalls.conversationId, conversationId)] : []),
        ),
      )
      .orderBy(asc(parkedCalls.createdAt));
    return rows.map(parkedCall);
  }

  async hasWaitingPermission(scopeKey: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: parkedCalls.approvalId })
      .from(parkedCalls)
      .where(
        and(eq(parkedCalls.state, "waiting"), eq(parkedCalls.scopeKey, scopeKey), eq(parkedCalls.permission, true)),
      )
      .limit(1);
    return rows.length > 0;
  }

  async hasWaitingCall(call: Pick<ParkedCall, "conversationId" | "tool" | "input">): Promise<boolean> {
    const rows = await this.db
      .select({ id: parkedCalls.approvalId })
      .from(parkedCalls)
      .where(
        and(
          eq(parkedCalls.state, "waiting"),
          eq(parkedCalls.permission, false),
          eq(parkedCalls.conversationId, call.conversationId),
          eq(parkedCalls.tool, call.tool),
          eq(parkedCalls.inputJson, written(call.input)),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async permissionRefusedSince(scopeKey: string, since: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: parkedCalls.approvalId })
      .from(parkedCalls)
      .where(
        and(
          eq(parkedCalls.scopeKey, scopeKey),
          eq(parkedCalls.permission, true),
          eq(parkedCalls.answer, "denied"),
          gte(parkedCalls.answeredAt, since),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async answer(approvalId: string, answer: ParkedAnswer, at: string): Promise<void> {
    const call = await this.get(approvalId);
    if (!call) return;
    await this.db
      .update(parkedCalls)
      .set({ answer, answeredAt: at, state: answer === "allowed" && !call.permission ? "approved" : "settled" })
      .where(and(eq(parkedCalls.approvalId, approvalId), eq(parkedCalls.state, "waiting")));
  }

  async start(approvalId: string): Promise<boolean> {
    const started = await this.db
      .update(parkedCalls)
      .set({ state: "running" })
      .where(and(eq(parkedCalls.approvalId, approvalId), eq(parkedCalls.state, "approved")))
      .returning({ id: parkedCalls.approvalId });
    return started.length > 0;
  }

  async settle(approvalId: string, result: { output: string; failed: boolean }): Promise<void> {
    await this.db
      .update(parkedCalls)
      .set({ ...result, state: "settled" })
      .where(and(eq(parkedCalls.approvalId, approvalId), eq(parkedCalls.state, "running")));
  }

  async tell(approvalIds: string[]): Promise<void> {
    if (approvalIds.length === 0) return;
    await this.db
      .update(parkedCalls)
      .set({ state: "told" })
      .where(and(inArray(parkedCalls.approvalId, approvalIds), eq(parkedCalls.state, "settled")));
  }
}
