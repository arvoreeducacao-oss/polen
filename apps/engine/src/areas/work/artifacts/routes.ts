import { join } from "node:path";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
  ArtifactDataKey,
  ArtifactListQuery,
  ArtifactPreviewTheme,
  SaveArtifactDraftBody,
  UpdateArtifactBody,
  artifactFileName,
  documentSpec,
  editableKindSpec,
  isEditableArtifactKind,
  isInstallableArtifactKind,
  maxEditableArtifactBytes,
  ArtifactDataEntry,
  parseEditableContent,
  serializeEditableContent,
  type ArtifactSummary,
  type ArtifactVersion,
  type DocumentContent,
  type OpenInCodeResult,
} from "@polen/shared";
import { boardFromModelInput, boardKindSpec, maxMermaidLength } from "@polen/shared/board";
import { spreadsheetSpec } from "@polen/shared/spreadsheet";
import type { ChatRepository } from "../../../chat/repository.ts";
import type { FileService } from "../../../files/service.ts";
import { fileSecurityPolicy } from "../../../http/file-headers.ts";
import { markdownToBlocks } from "@polen/shared/document-edit";
import { spreadsheetFromFile, spreadsheetTitle } from "../editable/spreadsheet/from-file.ts";
import { checkEditableFiles } from "../editable/files.ts";
import { parseJson } from "../../../http/validation.ts";
import type { ProjectRepository } from "../projects/repository.ts";
import { artifactStorageBridgeScript } from "../../apps/bridge-script.ts";
import type { ArtifactDataStore, WriteArtifactDataResult } from "./data.ts";
import type { ArtifactRepository } from "./repository.ts";
import type { PreviewSigner } from "./preview-token.ts";
import { previewDocument, previewSecurityPolicy, runtimeSource, type RuntimeName } from "./preview.ts";
import { ensureGitRepository, workspaceFiles, writeWorkspace } from "./workspace.ts";

const VersionParams = z.object({ id: z.string().min(1), version: z.coerce.number().int().min(1) });
const DataParams = z.object({ id: z.string().min(1).max(100), key: ArtifactDataKey });
const maxDataBodyBytes = 256 * 1024;

const dataBodyLimit = bodyLimit({
  maxSize: maxDataBodyBytes,
  onError: (c) => c.json({ error: "too_large" }, 413),
});

function dataWritten(c: Context, written: WriteArtifactDataResult): Response {
  return written.ok ? c.body(null, 204) : c.json({ error: written.reason }, 413);
}
const ThemeQuery = z.object({ theme: ArtifactPreviewTheme.default("light") });
const BoardFromMermaidBody = z.object({
  mermaid: z.string().min(1).max(maxMermaidLength),
  title: z.string().trim().min(1).max(120),
  conversationId: z.string().min(1).nullable(),
});
const SpreadsheetFromFileBody = z.object({
  fileId: z.string().min(1).max(100),
  conversationId: z.string().min(1).nullable(),
});

const sourceMimes: Record<string, string> = {
  md: "text/markdown; charset=utf-8",
  html: "text/html; charset=utf-8",
  svg: "image/svg+xml",
  mmd: "text/plain; charset=utf-8",
};

function attachment(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

async function loadVersion(
  c: Context,
  artifacts: ArtifactRepository,
): Promise<{ artifact: ArtifactSummary; version: ArtifactVersion } | Response> {
  const params = VersionParams.safeParse(c.req.param());
  if (!params.success) return c.json({ error: "not_found" }, 404);
  const artifact = await artifacts.get(params.data.id);
  if (!artifact) return c.json({ error: "not_found" }, 404);
  const version = await artifacts.version(artifact.id, params.data.version);
  if (!version) return c.json({ error: "not_found" }, 404);
  return { artifact, version };
}

async function imageBytes(files: FileService, version: ArtifactVersion): Promise<Buffer | null> {
  if (!version.fileId) return null;
  return (await files.read(version.fileId))?.bytes ?? null;
}

export function artifactRoutes(options: {
  artifacts: ArtifactRepository;
  data: ArtifactDataStore;
  projects: Pick<ProjectRepository, "get">;
  chats: Pick<ChatRepository, "getConversation">;
  files: FileService;
  signer: PreviewSigner;
  workspaceRoot: string;
}): Hono {
  const { artifacts, data, projects, chats, files, signer } = options;
  const app = new Hono();

  app.post("/boards", async (c) => {
    const { mermaid, title, conversationId } = await parseJson(c, BoardFromMermaidBody);
    const conversation = conversationId ? await chats.getConversation(conversationId) : null;
    if (conversationId && !conversation) return c.json({ error: "conversation_not_found" }, 404);
    const built = boardFromModelInput({ mermaid });
    if (!built.ok) return c.json({ error: "not_a_board_diagram", message: built.error }, 400);
    const content = serializeEditableContent(built.scene);
    if (Buffer.byteLength(content, "utf8") > maxEditableArtifactBytes) return c.json({ error: "too_large" }, 413);
    if (!parseEditableContent(boardKindSpec, content).ok) return c.json({ error: "invalid_content" }, 400);
    const artifact = await artifacts.create({
      conversationId: conversation?.id ?? null,
      projectId: conversation?.projectId ?? null,
      title,
      kind: "board",
      language: null,
      content,
      author: { type: "person" },
    });
    return c.json({ artifact }, 201);
  });

  app.post("/spreadsheets/from-file", async (c) => {
    const { fileId, conversationId } = await parseJson(c, SpreadsheetFromFileBody);
    const conversation = conversationId ? await chats.getConversation(conversationId) : null;
    if (conversationId && !conversation) return c.json({ error: "conversation_not_found" }, 404);
    const loaded = await files.read(fileId);
    if (!loaded) return c.json({ error: "not_found" }, 404);
    const imported = await spreadsheetFromFile(loaded.file, loaded.bytes);
    if (!imported.ok) return c.json({ error: imported.reason }, imported.reason === "too_large" ? 413 : 400);
    const content = serializeEditableContent(imported.workbook);
    if (Buffer.byteLength(content, "utf8") > maxEditableArtifactBytes) return c.json({ error: "too_large" }, 413);
    if (!parseEditableContent(spreadsheetSpec, content).ok) return c.json({ error: "invalid_content" }, 400);
    const artifact = await artifacts.create({
      conversationId: conversation?.id ?? null,
      projectId: conversation?.projectId ?? null,
      title: spreadsheetTitle(loaded.file.name),
      kind: "spreadsheet",
      language: null,
      content,
      author: { type: "person" },
    });
    return c.json({ artifact }, 201);
  });

  app.get("/", async (c) => {
    const query = ArtifactListQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_query" }, 400);
    const [listed, fileIds] = await Promise.all([artifacts.list(query.data), artifacts.fileIds()]);
    return c.json({ artifacts: listed, fileIds });
  });

  app.get("/:id", async (c) => {
    const artifact = await artifacts.get(c.req.param("id"));
    if (!artifact) return c.json({ error: "not_found" }, 404);
    return c.json({ artifact, versions: await artifacts.versions(artifact.id) });
  });

  app.patch("/:id", async (c) => {
    const body = await parseJson(c, UpdateArtifactBody);
    const id = c.req.param("id");
    if (!(await artifacts.get(id))) return c.json({ error: "not_found" }, 404);
    if (body.projectId && !(await projects.get(body.projectId))) return c.json({ error: "project_not_found" }, 404);
    if (body.title !== undefined) await artifacts.rename(id, body.title);
    if (body.projectId !== undefined) await artifacts.setProject(id, body.projectId);
    return c.json({ artifact: await artifacts.get(id) });
  });

  app.delete("/:id", async (c) => {
    if (!(await artifacts.get(c.req.param("id")))) return c.json({ error: "not_found" }, 404);
    await artifacts.remove(c.req.param("id"));
    return c.json({ ok: true });
  });

  app.get("/:id/data/:key", async (c) => {
    const params = DataParams.safeParse(c.req.param());
    if (!params.success) return c.json({ error: "invalid_key" }, 400);
    const artifact = await artifacts.get(params.data.id);
    if (!artifact) return c.json({ error: "not_found" }, 404);
    const value = await data.read(artifact.id, params.data.key);
    if (value === undefined) return c.json({ error: "not_found" }, 404);
    return c.json({ value });
  });

  app.put("/:id/data/:key", dataBodyLimit, async (c) => {
    const params = DataParams.safeParse(c.req.param());
    if (!params.success) return c.json({ error: "invalid_key" }, 400);
    const body = await parseJson(c, ArtifactDataEntry);
    const artifact = await artifacts.get(params.data.id);
    if (!artifact) return c.json({ error: "not_found" }, 404);
    return dataWritten(c, await data.write(artifact.id, params.data.key, body.value));
  });

  app.delete("/:id/data/:key", async (c) => {
    const params = DataParams.safeParse(c.req.param());
    if (!params.success) return c.json({ error: "invalid_key" }, 400);
    const artifact = await artifacts.get(params.data.id);
    if (!artifact) return c.json({ error: "not_found" }, 404);
    await data.remove(artifact.id, params.data.key);
    return c.body(null, 204);
  });

  app.get("/:id/draft", async (c) => {
    const artifact = await artifacts.get(c.req.param("id"));
    if (!artifact) return c.json({ error: "not_found" }, 404);
    return c.json({ draft: await artifacts.draft(artifact.id) });
  });

  app.put("/:id/draft", async (c) => {
    const body = await parseJson(c, SaveArtifactDraftBody);
    const artifact = await artifacts.get(c.req.param("id"));
    if (!artifact) return c.json({ error: "not_found" }, 404);
    if (!isEditableArtifactKind(artifact.kind)) return c.json({ error: "not_editable" }, 400);
    const spec = editableKindSpec(artifact.kind);
    if (!spec) return c.json({ error: "unsupported_kind" }, 400);
    if (!parseEditableContent(spec, body.content).ok) return c.json({ error: "invalid_content" }, 400);
    const latest = await artifacts.version(artifact.id, artifact.latestVersion);
    if (!(await checkEditableFiles(files, artifact.kind, body.content, latest?.content ?? null)).ok) {
      return c.json({ error: "invalid_image" }, 400);
    }
    if (body.baseVersion !== artifact.latestVersion) {
      return c.json({ error: "version_conflict", latestVersion: artifact.latestVersion }, 409);
    }
    return c.json({ draft: await artifacts.saveDraft(artifact.id, body) });
  });

  app.post("/:id/draft/commit", async (c) => {
    const committed = await artifacts.commitDraft(c.req.param("id"));
    if (committed.ok) return c.json({ artifact: committed.artifact });
    if (committed.reason === "version_conflict") return c.json({ error: "version_conflict" }, 409);
    return c.json({ error: committed.reason }, 404);
  });

  app.delete("/:id/draft", async (c) => {
    const artifact = await artifacts.get(c.req.param("id"));
    if (!artifact) return c.json({ error: "not_found" }, 404);
    await artifacts.discardDraft(artifact.id);
    return c.json({ ok: true });
  });

  app.get("/:id/versions/:version", async (c) => {
    const loaded = await loadVersion(c, artifacts);
    if (loaded instanceof Response) return loaded;
    return c.json({ version: loaded.version });
  });

  app.post("/:id/versions/:version/restore", async (c) => {
    const loaded = await loadVersion(c, artifacts);
    if (loaded instanceof Response) return loaded;
    if (loaded.version.version === loaded.artifact.latestVersion) return c.json({ artifact: loaded.artifact });
    const artifact = await artifacts.addVersion(loaded.artifact.id, {
      content: loaded.version.content,
      fileId: loaded.version.fileId,
      author: { type: "person" },
    });
    if (!artifact) return c.json({ error: "not_found" }, 404);
    return c.json({ artifact }, 201);
  });

  app.post("/:id/versions/:version/document", async (c) => {
    const loaded = await loadVersion(c, artifacts);
    if (loaded instanceof Response) return loaded;
    const { artifact, version } = loaded;
    if (artifact.kind !== "markdown") return c.json({ error: "not_markdown" }, 400);
    const converted: DocumentContent = { schemaVersion: 1, blocks: markdownToBlocks(version.content) };
    const content = serializeEditableContent(converted);
    if (Buffer.byteLength(content, "utf8") > maxEditableArtifactBytes) return c.json({ error: "too_large" }, 413);
    if (!parseEditableContent(documentSpec, content).ok) return c.json({ error: "invalid_content" }, 400);
    const created = await artifacts.create({
      conversationId: artifact.conversationId,
      projectId: artifact.projectId,
      title: artifact.title,
      kind: "document",
      language: null,
      content,
      author: { type: "person" },
    });
    return c.json({ artifact: created }, 201);
  });

  app.get("/:id/versions/:version/preview-url", async (c) => {
    const loaded = await loadVersion(c, artifacts);
    if (loaded instanceof Response) return loaded;
    const theme = ThemeQuery.safeParse(c.req.query());
    const { expires, signature } = signer.sign(loaded.artifact.id, loaded.version.version);
    const query = new URLSearchParams({
      exp: String(expires),
      sig: signature,
      theme: theme.success ? theme.data.theme : "light",
    });
    return c.json({ url: `/api/artifact-preview/${loaded.artifact.id}/${loaded.version.version}?${query.toString()}` });
  });

  app.get("/:id/versions/:version/download", async (c) => {
    const loaded = await loadVersion(c, artifacts);
    if (loaded instanceof Response) return loaded;
    const { artifact, version } = loaded;
    const name = artifactFileName(artifact.title, artifact.kind, artifact.language);
    if (artifact.kind === "image") {
      const bytes = await imageBytes(files, version);
      if (!bytes) return c.json({ error: "not_found" }, 404);
      return new Response(new Uint8Array(bytes), {
        headers: {
          "content-type": "application/octet-stream",
          "content-disposition": attachment(name),
          "x-content-type-options": "nosniff",
          "content-security-policy": fileSecurityPolicy,
        },
      });
    }
    const extension = name.split(".").pop() ?? "txt";
    return new Response(version.content, {
      headers: {
        "content-type": sourceMimes[extension] ?? "text/plain; charset=utf-8",
        "content-disposition": attachment(name),
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
      },
    });
  });

  app.get("/:id/versions/:version/export", async (c) => {
    const loaded = await loadVersion(c, artifacts);
    if (loaded instanceof Response) return loaded;
    const { artifact, version } = loaded;
    const theme = ThemeQuery.safeParse(c.req.query());
    const image = artifact.kind === "image" ? await imageBytes(files, version) : null;
    const html = previewDocument({
      kind: artifact.kind,
      title: artifact.title,
      content: version.content,
      language: artifact.language,
      theme: theme.success ? theme.data.theme : "light",
      mode: "export",
      imageDataUrl: image ? `data:image/png;base64,${image.toString("base64")}` : null,
    });
    const base = artifactFileName(artifact.title, artifact.kind, artifact.language).replace(/\.[^.]+$/, "");
    return new Response(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-disposition": attachment(`${base}.html`),
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
      },
    });
  });

  app.post("/:id/versions/:version/open-in-code", async (c) => {
    const loaded = await loadVersion(c, artifacts);
    if (loaded instanceof Response) return loaded;
    const { artifact, version } = loaded;
    const image = artifact.kind === "image" ? await imageBytes(files, version) : null;
    const written = await writeWorkspace({
      root: options.workspaceRoot,
      artifactId: artifact.id,
      title: artifact.title,
      version: version.version,
      files: workspaceFiles(artifact, version.content, image ? new Uint8Array(image) : null),
    });
    const git = await ensureGitRepository(written.folder, `${artifact.title}, version ${version.version}`);
    const result: OpenInCodeResult = { folder: written.folder, files: written.files, git };
    return c.json(result, written.created ? 201 : 200);
  });

  return app;
}

export function artifactPreviewRoutes(options: {
  artifacts: ArtifactRepository;
  files: FileService;
  signer: PreviewSigner;
}): Hono {
  const { artifacts, files, signer } = options;
  const app = new Hono();

  app.get("/:id/:version", async (c) => {
    const params = VersionParams.safeParse(c.req.param());
    const query = z
      .object({ exp: z.coerce.number().int(), sig: z.string().min(1).max(100), theme: ArtifactPreviewTheme })
      .safeParse(c.req.query());
    if (!params.success || !query.success) return c.text("Not found", 404);
    if (!signer.verify(params.data.id, params.data.version, query.data.exp, query.data.sig)) {
      return c.text("This preview link expired. Reopen the artifact.", 403);
    }
    const artifact = await artifacts.get(params.data.id);
    const version = artifact ? await artifacts.version(artifact.id, params.data.version) : null;
    if (!artifact || !version) return c.text("Not found", 404);
    const image = artifact.kind === "image" ? await imageBytes(files, version) : null;
    const html = previewDocument({
      kind: artifact.kind,
      title: artifact.title,
      content: version.content,
      language: artifact.language,
      theme: query.data.theme,
      mode: "preview",
      imageDataUrl: image ? `data:image/png;base64,${image.toString("base64")}` : null,
      bootScript: isInstallableArtifactKind(artifact.kind) ? artifactStorageBridgeScript() : null,
    });
    return new Response(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": previewSecurityPolicy(artifact.kind, "preview"),
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "cache-control": "private, no-store",
      },
    });
  });

  return app;
}

export function artifactRuntimeRoutes(): Hono {
  const app = new Hono();
  app.get("/:file", (c) => {
    const match = /^(react|mermaid)\.js$/.exec(c.req.param("file"));
    if (!match) return c.text("Not found", 404);
    return new Response(runtimeSource(match[1] as RuntimeName), {
      headers: {
        "content-type": "text/javascript; charset=utf-8",
        "x-content-type-options": "nosniff",
        "cache-control": "public, max-age=31536000, immutable",
        "cross-origin-resource-policy": "cross-origin",
      },
    });
  });
  return app;
}

export function defaultWorkspaceRoot(dataDir: string): string {
  return join(dataDir, "artifact-folders");
}
