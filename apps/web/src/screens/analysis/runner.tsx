import { useEffect } from "react";
import {
  AnalysisAnnouncement,
  AnalysisClaim,
  type AnalysisFailureBody,
  type AnalysisResultBody,
  type AnalysisRun,
  requestMarkerHeader,
  requestMarkerValue,
} from "@polen/shared";
import { holdPage } from "../../lib/held-page.ts";
import { PythonSandbox, sandboxFileNames, type SandboxFile } from "./sandbox.ts";

async function post(path: string, body?: unknown): Promise<Response> {
  return fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { [requestMarkerHeader]: requestMarkerValue, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function loadFiles(run: AnalysisRun): Promise<SandboxFile[]> {
  const names = sandboxFileNames(run.files.map((file) => file.name));
  return Promise.all(
    run.files.map(async (file, index) => {
      const response = await fetch(`/api/files/${encodeURIComponent(file.fileId)}`, { credentials: "same-origin" });
      if (!response.ok) throw new Error("file_unavailable");
      return { name: names[index] ?? file.name, bytes: await response.arrayBuffer() };
    }),
  );
}

export async function handleRun(sandbox: PythonSandbox, id: string): Promise<void> {
  const claimed = await post(`/api/analysis/runs/${encodeURIComponent(id)}/claim`).catch(() => null);
  if (!claimed?.ok) return;
  const parsed = AnalysisClaim.safeParse(await claimed.json().catch(() => null));
  if (!parsed.success) return;
  const { run, token } = parsed.data;
  const base = `/api/analysis/runs/${encodeURIComponent(run.id)}`;
  const fail = (reason: AnalysisFailureBody["reason"]) => post(`${base}/fail`, { token, reason });
  let files: SandboxFile[];
  try {
    files = await loadFiles(run);
  } catch {
    await fail("crashed");
    return;
  }
  const outcome = await sandbox.run(run.code, files, run.timeoutMs);
  if (outcome.type === "failed") {
    await fail(outcome.reason);
    return;
  }
  const result: AnalysisResultBody = {
    stdout: outcome.stdout,
    error: outcome.error,
    images: outcome.images,
    outputs: outcome.outputs,
  };
  await post(`${base}/result`, { token, ...result });
}

export function AnalysisRunner() {
  useEffect(() => {
    const sandbox = new PythonSandbox();
    const source = new EventSource("/api/analysis/stream");
    source.addEventListener("run", (event: MessageEvent<string>) => {
      let data: unknown;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      const announced = AnalysisAnnouncement.safeParse(data);
      if (announced.success) void handleRun(sandbox, announced.data.id).finally(holdPage());
    });
    return () => {
      source.close();
      sandbox.dispose();
    };
  }, []);
  return null;
}
