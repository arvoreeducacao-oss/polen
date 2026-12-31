import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { AnalysisFailureBody, AnalysisResultBody, type AnalysisRun, type AnalysisRuntime } from "@polen/shared";
import { bundledPythonFolder } from "../../http/static.ts";
import { parseJson } from "../../http/validation.ts";
import type { AnalysisRuns } from "./runs.ts";
import { sandboxPage } from "./sandbox-page.ts";

const Token = z.object({ token: z.string().min(1).max(200) });

export function analysisRoutes(runs: AnalysisRuns, options: { bundledPython?: boolean } = {}): Hono {
  const app = new Hono();
  const pythonOrigin = (url: string) => (options.bundledPython ? new URL(url).origin : null);

  app.get("/sandbox", (c) => sandboxPage(pythonOrigin(c.req.url)));

  app.get("/runtime", (c) => {
    const origin = pythonOrigin(c.req.url);
    const runtime: AnalysisRuntime = { indexUrl: origin ? `${origin}/${bundledPythonFolder}/` : null };
    return c.json(runtime);
  });

  app.get("/stream", (c) =>
    streamSSE(c, async (stream) => {
      const queue: AnalysisRun[] = [...runs.waiting()];
      let wake: (() => void) | null = null;
      const unsubscribe = runs.subscribe((run) => {
        queue.push(run);
        wake?.();
      });
      let open = true;
      stream.onAbort(() => {
        open = false;
        unsubscribe();
        wake?.();
      });
      await stream.writeSSE({ event: "ready", data: "{}" });
      while (open) {
        while (queue.length > 0) {
          const run = queue.shift();
          if (run) await stream.writeSSE({ event: "run", data: JSON.stringify({ id: run.id }) });
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(resolve, 15_000);
        });
        wake = null;
        if (open && queue.length === 0) await stream.writeSSE({ event: "ping", data: "{}" });
      }
    }),
  );

  app.post("/runs/:id/claim", (c) => {
    const claimed = runs.claim(c.req.param("id"));
    if (!claimed) return c.json({ error: "taken" }, 409);
    return c.json(claimed);
  });

  app.post("/runs/:id/result", async (c) => {
    const body = await parseJson(c, AnalysisResultBody.extend(Token.shape));
    const { token, ...result } = body;
    if (!runs.complete(c.req.param("id"), token, result)) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true });
  });

  app.post("/runs/:id/fail", async (c) => {
    const body = await parseJson(c, AnalysisFailureBody.extend(Token.shape));
    if (!runs.fail(c.req.param("id"), body.token, body.reason)) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true });
  });

  return app;
}
