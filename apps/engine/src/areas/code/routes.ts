import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  AttachFolderBody,
  CommitBody,
  CreateCodeSessionBody,
  FolderPathBody,
  MoveToProjectBody,
  PullRequestBody,
  RelocateFolderBody,
  SaveSessionFileBody,
  SetProjectFolderBody,
  SteerBody,
  UpdateCodeSessionBody,
  UpdateProjectFolderBody,
} from "@polen/shared";
import { byteRange, streamPart, wholeFile } from "../../http/byte-range.ts";
import { contentDisposition, fileSecurityPolicy } from "../../http/file-headers.ts";
import { parseJson } from "../../http/validation.ts";
import {
  WorkspaceFileError,
  WorkspaceUnavailableError,
  localWorkspace,
  type WorkspaceHost,
} from "../../workspace-host/index.ts";
import { sessionDiff } from "./diff.ts";
import { CodeError } from "./errors.ts";
import { GitHubError, type GitHubAccount } from "./github/account.ts";
import { listDirectory, readFileContent } from "./files.ts";
import type { FolderService } from "./folders.ts";
import type { GitPublisher } from "./publish.ts";
import { downloadLimitBytes, mimeForFile, type ScratchFolders } from "./scratch.ts";
import type { TerminalManager } from "./terminals.ts";
import type { CodeSessionService } from "./sessions.ts";
import type { CodeSessionRow } from "./schema.ts";
import { OutsideWorkspaceError } from "./workspace.ts";

const playedInline: ReadonlySet<string> = new Set(["video/mp4", "video/webm", "video/quicktime", "image/gif"]);
const PathQuery = z.object({ path: z.string().max(4096).default("") });

function fail(c: Context, error: unknown) {
  if (error instanceof CodeError) return c.json({ error: error.code }, error.status);
  if (error instanceof OutsideWorkspaceError) return c.json({ error: "outside_workspace" }, 400);
  if (error instanceof WorkspaceUnavailableError) return c.json({ error: "local_only" }, 400);
  if (error instanceof WorkspaceFileError) {
    if (error.code === "outside_root") return c.json({ error: "outside_workspace" }, 400);
    if (["not_found", "not_a_file", "not_a_directory"].includes(error.code)) return c.json({ error: "not_found" }, 404);
    if (error.code === "unavailable") return c.json({ error: "local_only" }, 400);
    if (error.code === "too_large") return c.json({ error: "too_large" }, 413);
  }
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOENT" || code === "ENOTDIR") return c.json({ error: "not_found" }, 404);
  if (error instanceof Error && error.message === "not_a_file") return c.json({ error: "not_found" }, 404);
  throw error;
}

export function codeRoutes(options: {
  sessions: CodeSessionService;
  folders: FolderService;
  capabilities: () => Promise<unknown>;
  publisher: GitPublisher;
  suggestion: (id: string) => Promise<{ title: string; body: string }>;
  terminals: TerminalManager;
  workspace?: WorkspaceHost;
  hostOf?: (row: CodeSessionRow) => WorkspaceHost;
  github?: GitHubAccount | null;
  scratch?: ScratchFolders | null;
}): Hono {
  const { sessions, folders } = options;
  const workspace = options.workspace ?? localWorkspace;
  const hostOf = options.hostOf ?? (() => workspace);
  const app = new Hono();

  app.get("/capabilities", async (c) => c.json(await options.capabilities()));

  app.get("/github", (c) =>
    c.json(options.github?.status() ?? { available: false, connected: false, login: null, waiting: false }),
  );

  app.post("/github/device", async (c) => {
    if (!options.github) return c.json({ error: "github_unavailable" }, 400);
    try {
      return c.json(await options.github.startDevice());
    } catch (error) {
      if (error instanceof GitHubError) {
        return error.code === "unavailable"
          ? c.json({ error: "github_unavailable" }, 400)
          : c.json({ error: "github_failed" }, 502);
      }
      throw error;
    }
  });

  app.delete("/github", (c) => {
    options.github?.signOut();
    return c.json({ ok: true });
  });

  app.get("/folders", async (c) => {
    try {
      return c.json({ folders: await folders.list() });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/folders", async (c) => {
    const body = await parseJson(c, FolderPathBody);
    try {
      return c.json({ folder: await folders.add(body.path) }, 201);
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/folders/remove", async (c) => {
    const body = await parseJson(c, FolderPathBody);
    try {
      await folders.remove(body.path);
      return c.json({ ok: true });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/folders/suggest", async (c) => {
    const query = z.object({ prefix: z.string().max(4096).default("") }).safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_query" }, 400);
    try {
      return c.json({ suggestions: await folders.suggest(query.data.prefix) });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/folders/branches", async (c) => {
    const query = PathQuery.safeParse(c.req.query());
    if (!query.success || !query.data.path) return c.json({ error: "invalid_query" }, 400);
    try {
      return c.json(await folders.branches(query.data.path));
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/projects/:id/folder", async (c) => {
    try {
      return c.json({ folder: await folders.projectFolder(c.req.param("id")) });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.put("/projects/:id/folder", async (c) => {
    const body = await parseJson(c, SetProjectFolderBody);
    try {
      return c.json({ folder: await folders.linkProjectFolder(c.req.param("id"), body) });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.patch("/projects/:id/folder", async (c) => {
    const body = await parseJson(c, UpdateProjectFolderBody);
    try {
      return c.json({ folder: await folders.updateProjectFolder(c.req.param("id"), body.startsChats) });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.delete("/projects/:id/folder", async (c) => {
    try {
      await folders.unlinkProjectFolder(c.req.param("id"));
      return c.json({ ok: true });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/conversations/:id/folder", async (c) => {
    const body = await parseJson(c, AttachFolderBody);
    try {
      return c.json({ session: await sessions.attach(c.req.param("id"), body) }, 201);
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/conversations/:id/folder/relocate", async (c) => {
    const body = await parseJson(c, RelocateFolderBody);
    try {
      return c.json({ session: await sessions.relocate(c.req.param("id"), body) });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.delete("/conversations/:id/folder", async (c) => {
    try {
      await sessions.detach(c.req.param("id"));
      return c.json({ ok: true });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/sessions", async (c) => {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }).safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_query" }, 400);
    return c.json({ sessions: await sessions.list(query.data.limit) });
  });

  app.post("/sessions", async (c) => {
    const body = await parseJson(c, CreateCodeSessionBody);
    try {
      return c.json({ session: await sessions.create(body) }, 201);
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/sessions/:id", async (c) => {
    try {
      return c.json({ session: await sessions.get(c.req.param("id")) });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.patch("/sessions/:id", async (c) => {
    const body = await parseJson(c, UpdateCodeSessionBody);
    try {
      return c.json({ session: await sessions.update(c.req.param("id"), body) });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.delete("/sessions/:id", async (c) => {
    try {
      await sessions.remove(c.req.param("id"));
      return c.json({ ok: true });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/sessions/:id/steer", async (c) => {
    const body = await parseJson(c, SteerBody);
    try {
      await sessions.steer(c.req.param("id"), body);
      return c.json({ ok: true }, 201);
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/sessions/:id/files", async (c) => {
    const query = PathQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_query" }, 400);
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      return c.json({
        entries: await listDirectory(
          session.workPath,
          query.data.path || ".",
          hostOf(session).within(session.workPath),
        ),
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/sessions/:id/file", async (c) => {
    const query = PathQuery.safeParse(c.req.query());
    if (!query.success || !query.data.path) return c.json({ error: "invalid_query" }, 400);
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      return c.json({
        file: await readFileContent(session.workPath, query.data.path, hostOf(session).within(session.workPath)),
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  const scratchOf = () => {
    if (!options.scratch) throw new CodeError("local_only", 400);
    return options.scratch;
  };

  app.get("/sessions/:id/download", async (c) => {
    const query = PathQuery.safeParse(c.req.query());
    if (!query.success || !query.data.path) return c.json({ error: "invalid_query" }, 400);
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      const file = await scratchOf().openFile(session, query.data.path, downloadLimitBytes);
      return new Response(streamPart(file.read, wholeFile(file.size)), {
        headers: {
          "content-type": "application/octet-stream",
          "content-length": String(file.size),
          "content-disposition": contentDisposition("attachment", file.name),
          "x-content-type-options": "nosniff",
          "content-security-policy": fileSecurityPolicy,
          "cache-control": "no-store",
        },
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/sessions/:id/media", async (c) => {
    const query = PathQuery.safeParse(c.req.query());
    const mime = query.success ? mimeForFile(query.data.path) : "";
    if (!query.success || !playedInline.has(mime)) return c.json({ error: "invalid_query" }, 400);
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      const file = await scratchOf().openFile(session, query.data.path, downloadLimitBytes);
      const range = byteRange(c.req.header("range"), file.size);
      if (range === "unsatisfiable") {
        return new Response(null, { status: 416, headers: { "content-range": `bytes */${file.size}` } });
      }
      const part = range ?? wholeFile(file.size);
      return new Response(streamPart(file.read, part), {
        status: range ? 206 : 200,
        headers: {
          "content-type": mime,
          "content-length": String(part.end - part.start + 1),
          "content-disposition": contentDisposition("inline", file.name),
          "x-content-type-options": "nosniff",
          "content-security-policy": fileSecurityPolicy,
          "cache-control": "no-store",
          "accept-ranges": "bytes",
          ...(range ? { "content-range": `bytes ${range.start}-${range.end}/${file.size}` } : {}),
        },
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/sessions/:id/save-file", async (c) => {
    const body = await parseJson(c, SaveSessionFileBody);
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      return c.json({ file: await scratchOf().saveToFiles(session, body.path) }, 201);
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/sessions/:id/move-to-project", async (c) => {
    const body = await parseJson(c, MoveToProjectBody);
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      await scratchOf().moveToProject(session, body);
      return c.json({ session: await sessions.get(session.conversationId) });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/sessions/:id/diff", async (c) => {
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      return c.json({ diff: await sessionDiff(session, hostOf(session).within(session.workPath)) });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/sessions/:id/publish", async (c) => {
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      const info = await options.publisher.info(session, await options.suggestion(session.conversationId));
      return c.json({ info, job: options.publisher.job(session.conversationId) });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/sessions/:id/git-job", async (c) => {
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      return c.json({ job: options.publisher.job(session.conversationId) });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/sessions/:id/terminals", async (c) => {
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      return c.json({
        available: await options.terminals.available(),
        terminals: options.terminals.list(session.conversationId),
      });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/sessions/:id/terminals", async (c) => {
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      if (!(await options.terminals.available())) return c.json({ error: "terminal_unavailable" }, 400);
      return c.json({ terminal: await options.terminals.createShell(session.conversationId) }, 201);
    } catch (error) {
      if (error instanceof Error && error.message === "too_many_terminals") {
        return c.json({ error: "too_many_terminals" }, 409);
      }
      return fail(c, error);
    }
  });

  app.post("/sessions/:id/terminals/:terminalId/ticket", async (c) => {
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      const ticket = options.terminals.issueTicket(session.conversationId, c.req.param("terminalId"));
      if (!ticket) return c.json({ error: "not_found" }, 404);
      return c.json({ ticket });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.delete("/sessions/:id/terminals/:terminalId", async (c) => {
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      return c.json({ ok: options.terminals.kill(session.conversationId, c.req.param("terminalId")) });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.get("/sessions/:id/previews", async (c) => {
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      return c.json({ urls: options.terminals.previewUrls(session.conversationId) });
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/sessions/:id/commit", async (c) => {
    const body = await parseJson(c, CommitBody);
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      return c.json({ job: options.publisher.startCommit(session, body.message) }, 202);
    } catch (error) {
      return fail(c, error);
    }
  });

  app.post("/sessions/:id/pull-request", async (c) => {
    const body = await parseJson(c, PullRequestBody);
    try {
      const session = await sessions.requireRow(c.req.param("id"));
      return c.json({ job: options.publisher.startPullRequest(session, body) }, 202);
    } catch (error) {
      return fail(c, error);
    }
  });

  return app;
}
