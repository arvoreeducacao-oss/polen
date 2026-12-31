import { useSyncExternalStore } from "react";
import { ApiError } from "../../lib/api.ts";
import { sendFile } from "../../lib/send-file.ts";
import { driveApi } from "../../screens/drive/api.ts";
import { feel } from "../touch.ts";

export type UploadProblem = "offline" | "too_large" | "not_sent" | "not_saved";

export type SendingFile = {
  id: number;
  name: string;
  parentId: string | null;
  share: number;
  problem: UploadProblem | null;
};

export type UploadPlace = { parentId: string | null; saves: boolean; onArrived: () => void };

type Job = SendingFile & UploadPlace & { file: File; sentId: string | null };

export type UploadSteps = {
  send: (file: File, onShare: (share: number) => void, signal: AbortSignal) => Promise<string>;
  save: (fileId: string, parentId: string | null) => Promise<unknown>;
  onEnd: (arrived: boolean) => void;
};

function problemOf(error: unknown, sent: boolean): UploadProblem {
  if (error instanceof ApiError && error.code === "offline") return "offline";
  if (error instanceof ApiError && (error.status === 413 || error.code === "too_large")) return "too_large";
  return sent ? "not_saved" : "not_sent";
}

export function createUploads(steps: UploadSteps) {
  let jobs: readonly Job[] = [];
  let lastId = 0;
  let current: { id: number; stop: AbortController } | null = null;
  const listeners = new Set<() => void>();

  const publish = (next: readonly Job[]) => {
    jobs = next;
    for (const listener of listeners) listener();
  };
  const change = (id: number, changes: Partial<Job>) =>
    publish(jobs.map((job) => (job.id === id ? { ...job, ...changes } : job)));
  const has = (id: number) => jobs.some((job) => job.id === id);

  const carry = async (job: Job, signal: AbortSignal) => {
    const sentId = job.sentId ?? (await steps.send(job.file, (share) => change(job.id, { share }), signal));
    change(job.id, { sentId, share: 1 });
    if (job.saves) await steps.save(sentId, job.parentId);
  };

  const next = async (): Promise<void> => {
    if (current) return;
    const job = jobs.find((waiting) => waiting.problem === null);
    if (!job) return;
    const stop = new AbortController();
    current = { id: job.id, stop };
    try {
      await carry(job, stop.signal);
      publish(jobs.filter((other) => other.id !== job.id));
      job.onArrived();
      steps.onEnd(true);
    } catch (error) {
      if (has(job.id)) {
        const sent = jobs.find((other) => other.id === job.id)?.sentId !== null;
        change(job.id, { problem: problemOf(error, sent), share: 0 });
        if (sent) job.onArrived();
        steps.onEnd(false);
      }
    }
    current = null;
    return next();
  };

  return {
    add(files: readonly File[], place: UploadPlace) {
      const added = files.map((file): Job => {
        lastId += 1;
        return { ...place, id: lastId, name: file.name, file, share: 0, problem: null, sentId: null };
      });
      publish([...jobs, ...added]);
      return next();
    },
    retry(id: number) {
      change(id, { problem: null });
      return next();
    },
    drop(id: number) {
      publish(jobs.filter((job) => job.id !== id));
      if (current?.id === id) current.stop.abort();
    },
    list: (): readonly SendingFile[] => jobs,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const uploads = createUploads({
  send: sendFile,
  save: (id, parentId) => driveApi.save({ kind: "file", id, parentId, includeAttachments: true }),
  onEnd: (arrived) => feel(arrived ? "done" : "wrong"),
});

const noFiles: readonly SendingFile[] = [];

export function useUploads(): readonly SendingFile[] {
  return useSyncExternalStore(uploads.subscribe, uploads.list, () => noFiles);
}
