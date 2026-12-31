import type {
  Approval,
  ApprovalDecision,
  AttachFolderBody,
  CodeEngine,
  CodeFolder,
  CodeSession,
  CreateCodeSessionBody,
  FileContent,
  FileEntry,
  FolderSuggestion,
  GitHubDevice,
  GitHubStatus,
  GitJob,
  MoveToProjectBody,
  ProjectFolder,
  PublishInfo,
  PullRequestBody,
  RelocateFolderBody,
  SavedSessionFile,
  SetProjectFolderBody,
  SessionDiff,
  SteerBody,
  TerminalInfo,
  UpdateCodeSessionBody,
  UpdateProjectFolderBody,
} from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { requestMarkerHeader, requestMarkerValue } from "@polen/shared";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set(requestMarkerHeader, requestMarkerValue);
  if (init.body) headers.set("content-type", "application/json");
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "offline");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(response.status, body.error ?? "unknown");
  }
  return (await response.json()) as T;
}

const json = (body: unknown) => JSON.stringify(body);

export type CodeCapabilities = {
  local: boolean;
  cloud: { available: boolean; reason: string };
  engines: Record<CodeEngine, { supported: boolean; connected: boolean }>;
};

export const codeApi = {
  capabilities: () => request<CodeCapabilities>("/api/code/capabilities"),
  folders: () => request<{ folders: CodeFolder[] }>("/api/code/folders"),
  addFolder: (path: string) =>
    request<{ folder: CodeFolder }>("/api/code/folders", { method: "POST", body: json({ path }) }),
  removeFolder: (path: string) =>
    request<{ ok: true }>("/api/code/folders/remove", { method: "POST", body: json({ path }) }),
  suggest: (prefix: string) =>
    request<{ suggestions: FolderSuggestion[] }>(`/api/code/folders/suggest?prefix=${encodeURIComponent(prefix)}`),
  branches: (path: string) =>
    request<{ branches: string[]; current: string | null }>(
      `/api/code/folders/branches?path=${encodeURIComponent(path)}`,
    ),
  sessions: () => request<{ sessions: CodeSession[] }>("/api/code/sessions?limit=50"),
  session: (id: string) => request<{ session: CodeSession }>(`/api/code/sessions/${id}`),
  createSession: (
    body: Partial<CreateCodeSessionBody> & Pick<CreateCodeSessionBody, "folderPath" | "model" | "text">,
  ) => request<{ session: CodeSession }>("/api/code/sessions", { method: "POST", body: json(body) }),
  updateSession: (id: string, body: UpdateCodeSessionBody) =>
    request<{ session: CodeSession }>(`/api/code/sessions/${id}`, { method: "PATCH", body: json(body) }),
  removeSession: (id: string) => request<{ ok: true }>(`/api/code/sessions/${id}`, { method: "DELETE" }),
  attachFolder: (conversationId: string, body: Partial<AttachFolderBody> & Pick<AttachFolderBody, "folderPath">) =>
    request<{ session: CodeSession }>(`/api/code/conversations/${encodeURIComponent(conversationId)}/folder`, {
      method: "POST",
      body: json(body),
    }),
  relocateFolder: (conversationId: string, body: RelocateFolderBody) =>
    request<{ session: CodeSession }>(`/api/code/conversations/${encodeURIComponent(conversationId)}/folder/relocate`, {
      method: "POST",
      body: json(body),
    }),
  projectFolder: (projectId: string) =>
    request<{ folder: ProjectFolder | null }>(`/api/code/projects/${encodeURIComponent(projectId)}/folder`),
  linkProjectFolder: (projectId: string, body: SetProjectFolderBody) =>
    request<{ folder: ProjectFolder | null }>(`/api/code/projects/${encodeURIComponent(projectId)}/folder`, {
      method: "PUT",
      body: json(body),
    }),
  updateProjectFolder: (projectId: string, body: UpdateProjectFolderBody) =>
    request<{ folder: ProjectFolder | null }>(`/api/code/projects/${encodeURIComponent(projectId)}/folder`, {
      method: "PATCH",
      body: json(body),
    }),
  unlinkProjectFolder: (projectId: string) =>
    request<{ ok: true }>(`/api/code/projects/${encodeURIComponent(projectId)}/folder`, { method: "DELETE" }),
  github: () => request<GitHubStatus>("/api/code/github"),
  githubDevice: () => request<GitHubDevice>("/api/code/github/device", { method: "POST" }),
  githubSignOut: () => request<{ ok: true }>("/api/code/github", { method: "DELETE" }),
  detachFolder: (conversationId: string) =>
    request<{ ok: true }>(`/api/code/conversations/${encodeURIComponent(conversationId)}/folder`, {
      method: "DELETE",
    }),
  steer: (id: string, body: Partial<SteerBody> & { text: string }) =>
    request<{ ok: true }>(`/api/code/sessions/${id}/steer`, { method: "POST", body: json(body) }),
  files: (id: string, path: string) =>
    request<{ entries: FileEntry[] }>(`/api/code/sessions/${id}/files?path=${encodeURIComponent(path)}`),
  file: (id: string, path: string) =>
    request<{ file: FileContent }>(`/api/code/sessions/${id}/file?path=${encodeURIComponent(path)}`),
  downloadUrl: (id: string, path: string) => `/api/code/sessions/${id}/download?path=${encodeURIComponent(path)}`,
  mediaUrl: (id: string, path: string) => `/api/code/sessions/${id}/media?path=${encodeURIComponent(path)}`,
  saveFile: (id: string, path: string) =>
    request<{ file: SavedSessionFile }>(`/api/code/sessions/${id}/save-file`, {
      method: "POST",
      body: json({ path }),
    }),
  moveToProject: (id: string, body: MoveToProjectBody) =>
    request<{ session: CodeSession }>(`/api/code/sessions/${id}/move-to-project`, {
      method: "POST",
      body: json(body),
    }),
  diff: (id: string) => request<{ diff: SessionDiff }>(`/api/code/sessions/${id}/diff`),
  publishInfo: (id: string) => request<{ info: PublishInfo; job: GitJob | null }>(`/api/code/sessions/${id}/publish`),
  gitJob: (id: string) => request<{ job: GitJob | null }>(`/api/code/sessions/${id}/git-job`),
  commit: (id: string, message: string) =>
    request<{ job: GitJob }>(`/api/code/sessions/${id}/commit`, { method: "POST", body: json({ message }) }),
  pullRequest: (id: string, body: PullRequestBody) =>
    request<{ job: GitJob }>(`/api/code/sessions/${id}/pull-request`, { method: "POST", body: json(body) }),
  terminals: (id: string) =>
    request<{ available: boolean; terminals: TerminalInfo[] }>(`/api/code/sessions/${id}/terminals`),
  createTerminal: (id: string) =>
    request<{ terminal: TerminalInfo }>(`/api/code/sessions/${id}/terminals`, { method: "POST" }),
  closeTerminal: (id: string, terminalId: string) =>
    request<{ ok: boolean }>(`/api/code/sessions/${id}/terminals/${terminalId}`, { method: "DELETE" }),
  terminalTicket: (id: string, terminalId: string) =>
    request<{ ticket: string }>(`/api/code/sessions/${id}/terminals/${terminalId}/ticket`, { method: "POST" }),
  previews: (id: string) => request<{ urls: string[] }>(`/api/code/sessions/${id}/previews`),
  approvals: (conversationId: string) =>
    request<{ approvals: Approval[] }>(`/api/approvals/conversation/${conversationId}`),
  decide: (approvalId: string, decision: ApprovalDecision) =>
    request<{ approval: Approval }>(`/api/approvals/${approvalId}`, { method: "POST", body: json({ decision }) }),
};

export const codeKeys = {
  capabilities: ["code", "capabilities"] as const,
  folders: ["code", "folders"] as const,
  branches: (path: string) => ["code", "branches", path] as const,
  sessions: ["code", "sessions"] as const,
  session: (id: string) => ["code", "session", id] as const,
  files: (id: string, path: string) => ["code", "files", id, path] as const,
  file: (id: string, path: string) => ["code", "file", id, path] as const,
  approvals: (id: string) => ["code", "approvals", id] as const,
  diff: (id: string) => ["code", "diff", id] as const,
  publish: (id: string) => ["code", "publish", id] as const,
  gitJob: (id: string) => ["code", "git-job", id] as const,
  terminals: (id: string) => ["code", "terminals", id] as const,
  previews: (id: string) => ["code", "previews", id] as const,
  projectFolder: (projectId: string) => ["code", "project-folder", projectId] as const,
  github: ["code", "github"] as const,
};
