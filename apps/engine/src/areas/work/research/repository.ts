import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  ResearchSource,
  ResearchStep,
  type MessageStatus,
  type ResearchRun,
  type ResearchRunStatus,
} from "@polen/shared";
import type { Database } from "../../../db/client.ts";
import { messages } from "../../../db/schema.ts";
import { newId, nowIso } from "../../../ids.ts";
import { workResearchRuns } from "../schema.ts";

type RunRow = typeof workResearchRuns.$inferSelect;

const StoredSteps = z.array(ResearchStep);
const StoredSources = z.array(ResearchSource);

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function normalizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^utm_/i.test(key)) parsed.searchParams.delete(key);
    }
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return url.trim();
  }
}

export class ResearchRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async start(conversationId: string, messageId: string, steps: string[]): Promise<RunRow> {
    const existing = await this.forMessage(messageId);
    const now = nowIso();
    const planned = steps.map((title) => ({ title, status: "pending" as const }));
    if (existing) {
      await this.db
        .update(workResearchRuns)
        .set({ stepsJson: JSON.stringify(planned), updatedAt: now })
        .where(eq(workResearchRuns.id, existing.id));
      return { ...existing, stepsJson: JSON.stringify(planned), updatedAt: now };
    }
    const row: RunRow = {
      id: newId("rsr"),
      conversationId,
      messageId,
      stepsJson: JSON.stringify(planned),
      sourcesJson: "[]",
      wrapUp: false,
      createdAt: now,
      updatedAt: now,
    };
    await this.db.insert(workResearchRuns).values(row);
    return row;
  }

  async forMessage(messageId: string): Promise<RunRow | null> {
    const [row] = await this.db.select().from(workResearchRuns).where(eq(workResearchRuns.messageId, messageId));
    return row ?? null;
  }

  async latest(conversationId: string): Promise<RunRow | null> {
    const [row] = await this.db
      .select()
      .from(workResearchRuns)
      .where(eq(workResearchRuns.conversationId, conversationId))
      .orderBy(desc(workResearchRuns.createdAt))
      .limit(1);
    return row ?? null;
  }

  async list(conversationId: string): Promise<RunRow[]> {
    return this.db
      .select()
      .from(workResearchRuns)
      .where(eq(workResearchRuns.conversationId, conversationId))
      .orderBy(desc(workResearchRuns.createdAt));
  }

  async progress(
    run: RunRow,
    update: { step: number; status: "running" | "done"; sources: { url: string; title: string }[] },
  ): Promise<{ run: RunRow; added: ResearchSource[] }> {
    const steps = parseSteps(run.stepsJson).map((step, index) => {
      if (index === update.step - 1) return { ...step, status: update.status };
      if (update.status === "running" && step.status === "running") return { ...step, status: "done" as const };
      return step;
    });
    const sources = parseSources(run.sourcesJson);
    const known = new Map(sources.map((source) => [normalizeUrl(source.url), source]));
    const added: ResearchSource[] = [];
    for (const candidate of update.sources) {
      const key = normalizeUrl(candidate.url);
      const existing = known.get(key);
      if (existing) {
        added.push(existing);
        continue;
      }
      const source = {
        number: sources.length + 1,
        url: candidate.url,
        title: candidate.title.trim() || domainOf(candidate.url),
        domain: domainOf(candidate.url),
      };
      sources.push(source);
      known.set(key, source);
      added.push(source);
    }
    const next = {
      ...run,
      stepsJson: JSON.stringify(steps),
      sourcesJson: JSON.stringify(sources),
      updatedAt: nowIso(),
    };
    await this.db
      .update(workResearchRuns)
      .set({ stepsJson: next.stepsJson, sourcesJson: next.sourcesJson, updatedAt: next.updatedAt })
      .where(eq(workResearchRuns.id, run.id));
    return { run: next, added };
  }

  async requestWrapUp(conversationId: string): Promise<RunRow | null> {
    const run = await this.latest(conversationId);
    if (!run) return null;
    await this.db
      .update(workResearchRuns)
      .set({ wrapUp: true, updatedAt: nowIso() })
      .where(eq(workResearchRuns.id, run.id));
    return { ...run, wrapUp: true };
  }

  async toPublic(row: RunRow): Promise<ResearchRun> {
    const [message] = await this.db
      .select({ status: messages.status, parts: messages.partsJson })
      .from(messages)
      .where(and(eq(messages.id, row.messageId)));
    const steps = parseSteps(row.stepsJson);
    return {
      id: row.id,
      conversationId: row.conversationId,
      messageId: row.messageId,
      steps,
      sources: parseSources(row.sourcesJson),
      status: runStatus(message?.status as MessageStatus | undefined, steps, row.wrapUp),
      wrapUpRequested: row.wrapUp,
      startedAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}

function runStatus(
  messageStatus: MessageStatus | undefined,
  steps: ResearchStep[],
  wrapUp: boolean,
): ResearchRunStatus {
  if (messageStatus === "done") return "done";
  if (messageStatus === "stopped" || messageStatus === "error" || !messageStatus) return "stopped";
  if (wrapUp || (steps.length > 0 && steps.every((step) => step.status === "done"))) return "writing";
  return "researching";
}

export function parseSteps(json: string): ResearchStep[] {
  const parsed = StoredSteps.safeParse(JSON.parse(json));
  return parsed.success ? parsed.data : [];
}

export function parseSources(json: string): ResearchSource[] {
  const parsed = StoredSources.safeParse(JSON.parse(json));
  return parsed.success ? parsed.data : [];
}
