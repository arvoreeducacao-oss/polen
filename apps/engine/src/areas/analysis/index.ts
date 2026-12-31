import { existsSync } from "node:fs";
import { join } from "node:path";
import { bundledPythonFolder } from "../../http/static.ts";
import type { AreaContext, AreaModule } from "../context.ts";
import { analysisRoutes } from "./routes.ts";
import { AnalysisRuns } from "./runs.ts";
import { analysisInstructions, attachedFiles, runPythonTool } from "./tool.ts";

export function registerAnalysis(context: AreaContext): AreaModule {
  const runs = new AnalysisRuns({ claimTimeoutMs: 20_000, graceMs: 15_000 });
  const tool = runPythonTool({ runs, files: context.files, repository: context.repository });
  return {
    routes: [
      { path: "/analysis", app: analysisRoutes(runs, { bundledPython: hasBundledPython(context.config.webDir) }) },
    ],
    contributors: [
      async (conversationId) => {
        const conversation = await context.repository.getConversation(conversationId);
        if (conversation?.kind !== "chat") return { instructions: [], tools: [] };
        if ((await context.company.me().catch(() => null))?.autonomous === true) return { instructions: [], tools: [] };
        const files = await attachedFiles(context.repository, conversationId);
        return { instructions: [analysisInstructions(files)], tools: [tool] };
      },
    ],
    close: () => runs.close(),
  };
}

function hasBundledPython(webDir: string | null): boolean {
  return webDir !== null && existsSync(join(webDir, bundledPythonFolder, "pyodide.js"));
}
