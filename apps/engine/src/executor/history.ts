import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { executorOps, parseSyncRecord, type SyncRecord } from "@polen/shared";
import type { Database } from "../db/client.ts";
import { SyncRecords, writeAll } from "../areas/sync/records.ts";
import { syncRecords } from "../areas/sync/schema.ts";
import { ExecutorRefused, type ExecutorHandler } from "./client.ts";
import type { ExecutorHub } from "./hub.ts";
import type { ExecutorPrompt } from "./mac-handlers.ts";

const batchSize = 100;
const maxFileBytes = 10 * 1024 * 1024;
const FileId = z.string().regex(/^file_[a-z0-9]{8,40}$/);

const HistoryEvent = z.union([
  z.object({ records: z.array(z.unknown()).max(batchSize) }),
  z.object({ file: z.object({ id: FileId, base64: z.base64().max(Math.ceil(maxFileBytes / 3) * 4) }) }),
]);

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function macHistoryHandler(options: { db: Database; prompt: ExecutorPrompt | null }): ExecutorHandler {
  return {
    summary: () => "send the history from before the link",
    run: async (_input, call) => {
      const records = new SyncRecords(options.db, {
        digestOf: async (file) => sha256(await readFile(file.storagePath).catch(() => Buffer.alloc(0))),
        storagePathFor: (id) => id,
      });
      const keys = await records.sharedKeys();
      const conversations = keys.filter((key) => key.entity === "conversation").length;
      if (conversations === 0) return { conversations: 0, records: 0 };
      if (!options.prompt) throw new ExecutorRefused("denied_on_mac");
      call.emit({ type: "mac_asking" });
      const answer = await options.prompt({ kind: "history", conversations }, call.signal).catch(() => "deny");
      call.emit({ type: "mac_answered" });
      if (call.signal.aborted) throw new ExecutorRefused("cancelled");
      if (answer === "deny") throw new ExecutorRefused("denied_on_mac");
      let batch: SyncRecord[] = [];
      let sent = 0;
      for (const key of keys) {
        if (call.signal.aborted) throw new ExecutorRefused("cancelled");
        const record = await records.read(key.entity, key.id);
        if (!record || record.deleted) continue;
        if (record.entity === "file") {
          const row = await options.db.query.files.findFirst({ where: (files, { eq }) => eq(files.id, record.id) });
          const bytes = row ? await readFile(row.storagePath).catch(() => null) : null;
          if (!bytes || bytes.byteLength > maxFileBytes) continue;
          call.emit({ file: { id: record.id, base64: bytes.toString("base64") } });
        }
        batch.push(record);
        sent += 1;
        if (batch.length >= batchSize) {
          call.emit({ records: batch });
          batch = [];
        }
      }
      if (batch.length > 0) call.emit({ records: batch });
      return { conversations, records: sent };
    },
  };
}

export type HistoryImport = { conversations: number; records: number; files: number };

export async function importHistory(input: {
  hub: ExecutorHub;
  deviceId: string;
  db: Database;
  dataDir: string;
}): Promise<{ ok: true; imported: HistoryImport } | { ok: false; refusal: string }> {
  const filesRoot = join(input.dataDir, "files");
  const records = new SyncRecords(input.db, {
    digestOf: async () => null,
    storagePathFor: (id) => join(filesRoot, id),
  });
  const received = new Map<string, string>();
  const counts: HistoryImport = { conversations: 0, records: 0, files: 0 };
  let chain = Promise.resolve();
  const handle = async (data: unknown) => {
    const event = HistoryEvent.safeParse(data);
    if (!event.success) return;
    if ("file" in event.data) {
      const bytes = Buffer.from(event.data.file.base64, "base64");
      if (bytes.byteLength > maxFileBytes) return;
      await mkdir(filesRoot, { recursive: true, mode: 0o700 });
      await writeFile(join(filesRoot, event.data.file.id), bytes, { mode: 0o600 });
      received.set(event.data.file.id, sha256(bytes));
      return;
    }
    for (const raw of event.data.records) {
      const record = parseSyncRecord(raw);
      if (!record || record.deleted) continue;
      if (record.entity === "file" && received.get(record.id) !== record.data.sha256) continue;
      await writeAll(input.db, [
        ...records.writes(record, input.deviceId),
        input.db
          .insert(syncRecords)
          .values({ entity: record.entity, entityId: record.id, origin: input.deviceId })
          .onConflictDoUpdate({
            target: [syncRecords.entity, syncRecords.entityId],
            set: { origin: input.deviceId },
          }),
      ]);
      counts.records += 1;
      if (record.entity === "conversation") counts.conversations += 1;
      if (record.entity === "file") counts.files += 1;
    }
  };
  const outcome = await input.hub.call(
    input.deviceId,
    executorOps.history,
    {},
    {
      timeoutMs: null,
      onEvent: (data) => {
        chain = chain.then(() => handle(data)).catch(() => undefined);
      },
    },
  );
  await chain;
  return outcome.ok ? { ok: true, imported: counts } : { ok: false, refusal: outcome.refusal };
}

export function historyRoutes(options: { hub: ExecutorHub; db: Database; dataDir: string }): Hono {
  const app = new Hono();
  const running = new Set<string>();
  app.post("/desktops/:id/history", async (c) => {
    const deviceId = c.req.param("id");
    if (!options.hub.connected(deviceId)) return c.json({ error: "mac_unavailable" }, 409);
    if (running.has(deviceId)) return c.json({ error: "busy" }, 409);
    running.add(deviceId);
    try {
      const result = await importHistory({ hub: options.hub, deviceId, db: options.db, dataDir: options.dataDir });
      if (!result.ok) return c.json({ error: result.refusal }, result.refusal === "denied_on_mac" ? 403 : 502);
      return c.json({ imported: result.imported });
    } finally {
      running.delete(deviceId);
    }
  });
  return app;
}
