import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArtifactDataEntry } from "@polen/shared";
import type {
  ArtifactDataValue,
  ArtifactDraft,
  ArtifactKind,
  ArtifactPreviewTheme,
  ArtifactSummary,
  ArtifactVersion,
  ArtifactVersionInfo,
  OpenInCodeResult,
} from "@polen/shared";
import { request } from "../../../lib/api.ts";

const json = (body: unknown) => JSON.stringify(body);
const dataPath = (id: string, key: string) =>
  `/api/artifacts/${encodeURIComponent(id)}/data/${encodeURIComponent(key)}`;

export const artifactKeys = {
  all: ["artifacts"] as const,
  list: (filters: Record<string, string | undefined>) => ["artifacts", "list", filters] as const,
  detail: (id: string) => ["artifacts", "detail", id] as const,
  version: (id: string, version: number) => ["artifacts", "version", id, version] as const,
  previewUrl: (id: string, version: number, theme: ArtifactPreviewTheme) =>
    ["artifacts", "preview", id, version, theme] as const,
};

export const artifactApi = {
  list: (filters: { conversationId?: string; projectId?: string; kind?: ArtifactKind; search?: string }) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
    return request<{ artifacts: ArtifactSummary[]; fileIds: string[] }>(`/api/artifacts?${query.toString()}`);
  },
  get: (id: string) => request<{ artifact: ArtifactSummary; versions: ArtifactVersionInfo[] }>(`/api/artifacts/${id}`),
  version: (id: string, version: number) =>
    request<{ version: ArtifactVersion }>(`/api/artifacts/${id}/versions/${version}`),
  previewUrl: (id: string, version: number, theme: ArtifactPreviewTheme) =>
    request<{ url: string }>(`/api/artifacts/${id}/versions/${version}/preview-url?theme=${theme}`),
  rename: (id: string, title: string) =>
    request<{ artifact: ArtifactSummary }>(`/api/artifacts/${id}`, { method: "PATCH", body: json({ title }) }),
  update: (id: string, body: { title?: string; projectId?: string | null }) =>
    request<{ artifact: ArtifactSummary }>(`/api/artifacts/${id}`, { method: "PATCH", body: json(body) }),
  restore: (id: string, version: number) =>
    request<{ artifact: ArtifactSummary }>(`/api/artifacts/${id}/versions/${version}/restore`, { method: "POST" }),
  boardFromMermaid: (body: { mermaid: string; title: string; conversationId: string | null }) =>
    request<{ artifact: ArtifactSummary }>("/api/artifacts/boards", { method: "POST", body: json(body) }),
  spreadsheetFromFile: (body: { fileId: string; conversationId: string | null }) =>
    request<{ artifact: ArtifactSummary }>("/api/artifacts/spreadsheets/from-file", {
      method: "POST",
      body: json(body),
    }),
  makeDocument: (id: string, version: number) =>
    request<{ artifact: ArtifactSummary }>(`/api/artifacts/${id}/versions/${version}/document`, { method: "POST" }),
  remove: (id: string) => request<{ ok: true }>(`/api/artifacts/${id}`, { method: "DELETE" }),
  draft: (id: string) => request<{ draft: ArtifactDraft | null }>(`/api/artifacts/${id}/draft`),
  saveDraft: (id: string, body: { baseVersion: number; content: string }) =>
    request<{ draft: ArtifactDraft }>(`/api/artifacts/${id}/draft`, { method: "PUT", body: json(body) }),
  commitDraft: (id: string) =>
    request<{ artifact: ArtifactSummary }>(`/api/artifacts/${id}/draft/commit`, { method: "POST" }),
  discardDraft: (id: string) => request<{ ok: true }>(`/api/artifacts/${id}/draft`, { method: "DELETE" }),
  openInCode: (id: string, version: number) =>
    request<OpenInCodeResult>(`/api/artifacts/${id}/versions/${version}/open-in-code`, { method: "POST" }),
  readData: async (id: string, key: string): Promise<ArtifactDataValue> =>
    ArtifactDataEntry.parse(await request(dataPath(id, key))).value,
  writeData: async (id: string, key: string, value: ArtifactDataValue): Promise<void> => {
    await request(dataPath(id, key), { method: "PUT", body: json({ value }) });
  },
  removeData: async (id: string, key: string): Promise<void> => {
    await request(dataPath(id, key), { method: "DELETE" });
  },
  downloadUrl: (id: string, version: number) => `/api/artifacts/${id}/versions/${version}/download`,
  exportUrl: (id: string, version: number, theme: ArtifactPreviewTheme) =>
    `/api/artifacts/${id}/versions/${version}/export?theme=${theme}`,
};

export function useArtifact(id: string | null) {
  return useQuery({
    queryKey: artifactKeys.detail(id ?? "none"),
    queryFn: () => artifactApi.get(id ?? ""),
    enabled: Boolean(id),
  });
}

export function useArtifactVersion(
  id: string | null,
  version: number | null,
  options: { keepPrevious?: boolean } = {},
) {
  return useQuery({
    queryKey: artifactKeys.version(id ?? "none", version ?? 0),
    queryFn: async () => (await artifactApi.version(id ?? "", version ?? 1)).version,
    enabled: Boolean(id && version),
    staleTime: Infinity,
    ...(options.keepPrevious ? { placeholderData: keepPreviousData } : {}),
  });
}

export function usePreviewUrl(
  id: string | null,
  version: number | null,
  theme: ArtifactPreviewTheme,
  enabled: boolean,
) {
  return useQuery({
    queryKey: artifactKeys.previewUrl(id ?? "none", version ?? 0, theme),
    queryFn: async () => (await artifactApi.previewUrl(id ?? "", version ?? 1, theme)).url,
    enabled: enabled && Boolean(id && version),
    staleTime: 30 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
  });
}
