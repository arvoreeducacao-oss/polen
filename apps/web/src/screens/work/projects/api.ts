import { useQuery } from "@tanstack/react-query";
import type {
  Project,
  ProjectChat,
  ProjectContext,
  ProjectFile,
  ProjectSummary,
  UpdateProjectBody,
} from "@polen/shared";
import { request } from "../../../lib/api.ts";

const json = (body: unknown) => JSON.stringify(body);

export type ProjectDetail = { project: Project; files: ProjectFile[]; chats: ProjectChat[]; context: ProjectContext };

export const projectKeys = {
  all: ["projects"] as const,
  list: ["projects", "list"] as const,
  detail: (id: string) => ["projects", "detail", id] as const,
};

export const projectApi = {
  list: () => request<{ projects: ProjectSummary[] }>("/api/projects"),
  create: (body: { name: string; description: string }) =>
    request<{ project: Project }>("/api/projects", { method: "POST", body: json(body) }),
  get: (id: string) => request<ProjectDetail>(`/api/projects/${id}`),
  update: (id: string, body: UpdateProjectBody) =>
    request<{ project: Project }>(`/api/projects/${id}`, { method: "PATCH", body: json(body) }),
  remove: (id: string) => request<{ ok: true }>(`/api/projects/${id}`, { method: "DELETE" }),
  addFile: (id: string, fileId: string) =>
    request<ProjectDetail>(`/api/projects/${id}/files`, { method: "POST", body: json({ fileId }) }),
  removeFile: (id: string, fileId: string) =>
    request<ProjectDetail>(`/api/projects/${id}/files/${fileId}`, { method: "DELETE" }),
};

export function useProjects() {
  return useQuery({ queryKey: projectKeys.list, queryFn: async () => (await projectApi.list()).projects });
}

export function useProject(id: string | null | undefined) {
  return useQuery({
    queryKey: projectKeys.detail(id ?? "none"),
    queryFn: () => projectApi.get(id ?? ""),
    enabled: Boolean(id),
  });
}
