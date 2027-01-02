import { queryOptions, useQuery } from "@tanstack/react-query";
import { useId } from "react";
import type {
  ArtifactPreviewTheme,
  DriveAccessList,
  DriveAliasOpened,
  DriveBlobRef,
  DriveBlockAnchor,
  DriveSlideAnchor,
  DriveBoardAnchor,
  DriveCellAnchor,
  DriveCellShift,
  ShiftCellCommentsResult,
  DriveComment,
  DriveCommentAnchor,
  DriveCommentImageRef,
  DriveCommentList,
  DriveEdit,
  DriveEditChoice,
  DriveEditOpened,
  DriveFrameAnchor,
  DriveItem,
  DriveItemKind,
  DriveLink,
  DrivePagePassage,
  DrivePagePiece,
  DrivePageTab,
  DriveStatusHistory,
  DriveRoomFiles,
  DriveStatusLabel,
  DriveStatusSet,
  DriveMentionable,
  DriveOfflineList,
  DrivePrincipal,
  DrivePrincipalSummary,
  DriveRole,
  DriveRowAnchor,
  DriveVideoAnchor,
  DriveFilmAnchor,
  DriveSaveResult,
  DriveSaveSource,
  DriveSearchResults,
  DriveSharedOrder,
  DriveStatus,
  DriveTrash,
  DriveTeamFolders,
  DriveVersion,
  DriveVersionList,
} from "@polen/shared";
import { ApiError, request } from "../../lib/api.ts";
import { giveFile, insideApp } from "../../lib/give-file.ts";
import { requestMarkerHeader, requestMarkerValue } from "@polen/shared";

type DrivePreviewUrl = { url: string; links: boolean };

const json = (body: unknown) => JSON.stringify(body);
const id = (value: string) => encodeURIComponent(value);

export const driveKeys = {
  all: ["drive"] as const,
  status: ["drive", "status"] as const,
  list: (parentId: string | null) => ["drive", "list", parentId] as const,
  item: (itemId: string) => ["drive", "item", itemId] as const,
  version: (itemId: string, number: number) => ["drive", "version", itemId, number] as const,
  versions: (itemId: string) => ["drive", "versions", itemId] as const,
  comments: (itemId: string) => ["drive", "comments", itemId] as const,
  mentionable: (itemId: string, query: string) => ["drive", "mentionable", itemId, query] as const,
  edit: (artifactId: string) => ["drive", "edit", artifactId] as const,
  preview: (itemId: string, number: number, theme: ArtifactPreviewTheme) =>
    ["drive", "preview", itemId, number, theme] as const,
  pagePreview: (itemId: string, number: number, theme: ArtifactPreviewTheme, tab: DrivePageTab, entry: number) =>
    ["drive", "preview", itemId, number, theme, tab, entry] as const,
  itemStatus: (itemId: string) => ["drive", "item-status", itemId] as const,
  roomFiles: (itemId: string) => ["drive", "room-files", itemId] as const,
  alias: (alias: string) => ["drive", "alias", alias] as const,
  screensFocus: (itemId: string) => ["drive", "screens-focus", itemId] as const,
  file: (itemId: string, sha256: string) => ["drive", "file", itemId, sha256] as const,
  access: (itemId: string) => ["drive", "access", itemId] as const,
  directory: (query: string) => ["drive", "directory", query] as const,
  shared: ["drive", "shared"] as const,
  offline: ["drive", "offline"] as const,
  trash: ["drive", "trash"] as const,
  teamFolders: ["drive", "team-folders"] as const,
  search: (query: string, kind: DriveItemKind | null, folderId: string | null = null) =>
    ["drive", "search", query, kind, folderId] as const,
  link: (kind: DriveSaveSource, localId: string) => ["drive", "link", kind, localId] as const,
  links: ["drive", "links"] as const,
};

export const driveApi = {
  status: () => request<DriveStatus>("/api/drive/status"),
  mine: () => request<{ items: DriveItem[] }>("/api/drive/mine"),
  shared: (query: { q: string; order: DriveSharedOrder } = { q: "", order: "newest" }) => {
    const params = new URLSearchParams({ order: query.order });
    if (query.q) params.set("q", query.q);
    return request<{ items: DriveItem[] }>(`/api/drive/shared?${params.toString()}`);
  },
  link: (kind: DriveSaveSource, localId: string) =>
    request<{ link: DriveLink | null }>(`/api/drive/links?kind=${kind}&id=${id(localId)}`),
  links: () => request<{ links: DriveLink[] }>("/api/drive/links/all"),
  save: (body: { kind: DriveSaveSource; id: string; parentId: string | null; includeAttachments: boolean }) =>
    request<DriveSaveResult>("/api/drive/save", { method: "POST", body: json(body) }),
  children: (folderId: string) => request<{ items: DriveItem[] }>(`/api/drive/folders/${id(folderId)}/children`),
  item: (itemId: string) => request<DriveItem>(`/api/drive/items/${id(itemId)}`),
  version: (itemId: string, number: number) =>
    request<DriveVersion>(`/api/drive/items/${id(itemId)}/versions/${number}`),
  versions: (itemId: string) => request<DriveVersionList>(`/api/drive/items/${id(itemId)}/versions`),
  restore: (itemId: string, number: number, baseVersion: number) =>
    request<DriveItem>(`/api/drive/items/${id(itemId)}/versions/${number}/restore`, {
      method: "POST",
      body: json({ baseVersion }),
    }),
  comments: (itemId: string) => request<DriveCommentList>(`/api/drive/items/${id(itemId)}/comments`),
  addComment: (
    itemId: string,
    body: {
      body: string;
      parentId: string | null;
      anchor?: DriveCommentAnchor | null;
      page?: DrivePagePassage;
      pagePiece?: DrivePagePiece;
      row?: DriveRowAnchor;
      frame?: DriveFrameAnchor;
      block?: DriveBlockAnchor;
      slide?: DriveSlideAnchor;
      board?: DriveBoardAnchor;
      cells?: DriveCellAnchor;
      video?: DriveVideoAnchor;
      film?: DriveFilmAnchor;
      mentions?: string[];
      images?: DriveCommentImageRef[];
    },
  ) => request<DriveComment>(`/api/drive/items/${id(itemId)}/comments`, { method: "POST", body: json(body) }),
  shiftCellComments: (itemId: string, shifts: DriveCellShift[]) =>
    request<ShiftCellCommentsResult>(`/api/drive/items/${id(itemId)}/comments/cell-shifts`, {
      method: "POST",
      body: json({ shifts }),
    }),
  uploadCommentImage: (image: File) => {
    const form = new FormData();
    form.append("image", image);
    return request<DriveCommentImageRef>(
      "/api/drive/comment-images",
      { method: "POST", body: form },
      { waitsForComputer: true },
    );
  },
  mentionable: (itemId: string, query: string) =>
    request<DriveMentionable>(`/api/drive/items/${id(itemId)}/mentionable?q=${encodeURIComponent(query)}`),
  deleteComment: (itemId: string, commentId: string) =>
    request<{ deleted: true }>(`/api/drive/items/${id(itemId)}/comments/${id(commentId)}`, { method: "DELETE" }),
  resolveComment: (itemId: string, commentId: string, reopen: boolean) =>
    request<DriveComment>(`/api/drive/items/${id(itemId)}/comments/${id(commentId)}/resolve`, {
      method: "POST",
      body: json({ reopen }),
    }),
  editComment: (itemId: string, commentId: string, body: { body: string; mentions?: string[] }) =>
    request<DriveComment>(`/api/drive/items/${id(itemId)}/comments/${id(commentId)}`, {
      method: "PATCH",
      body: json(body),
    }),
  previewUrl: (itemId: string, number: number, theme: ArtifactPreviewTheme) =>
    request<DrivePreviewUrl>(`/api/drive/items/${id(itemId)}/versions/${number}/preview-url?theme=${theme}`),
  pagePreviewUrl: (itemId: string, number: number, theme: ArtifactPreviewTheme, tab: DrivePageTab, entry: number) =>
    request<DrivePreviewUrl>(
      `/api/drive/items/${id(itemId)}/versions/${number}/preview-url?theme=${theme}&tab=${tab}&entry=${entry}`,
    ),
  itemStatus: (itemId: string) => request<DriveStatusHistory>(`/api/drive/items/${id(itemId)}/status`),
  roomFiles: (itemId: string) => request<DriveRoomFiles>(`/api/drive/items/${id(itemId)}/room-files`),
  shareRoomImages: (itemId: string, fileIds: string[]) =>
    request<DriveRoomFiles>(
      `/api/drive/items/${id(itemId)}/room-files`,
      { method: "POST", body: json({ fileIds }) },
      { waitsForComputer: true },
    ),
  alias: (alias: string) => request<DriveAliasOpened>(`/api/drive/aliases/${id(alias)}`),
  screensFocus: (itemId: string) =>
    request<{ proposal: string | null }>(`/api/drive/screens-view/${id(itemId)}/api/focus`),
  screenbookAddress: (product: string, proposal: string | null) =>
    request<{ itemId: string; fileId: string; proposal: string | null }>(
      `/api/drive/screenbook-address/${id(product)}${proposal ? `?proposal=${id(proposal)}` : ""}`,
    ),
  setItemStatus: (itemId: string, label: DriveStatusLabel, reopen: boolean) =>
    request<DriveStatusSet>(`/api/drive/items/${id(itemId)}/status`, {
      method: "PUT",
      body: json({ label, reopen }),
    }),
  access: (itemId: string) => request<DriveAccessList>(`/api/drive/items/${id(itemId)}/access`),
  grant: (itemId: string, principal: DrivePrincipal, role: DriveRole | null) =>
    request<DriveAccessList>(`/api/drive/items/${id(itemId)}/grants`, {
      method: "PUT",
      body: json({ principal, role }),
    }),
  requestAccess: (itemId: string, role: DriveRole) =>
    request<{ requested: true }>(`/api/drive/items/${id(itemId)}/access-requests`, {
      method: "POST",
      body: json({ role }),
    }),
  dismissRequest: (itemId: string, personId: string) =>
    request<DriveAccessList>(`/api/drive/items/${id(itemId)}/access-requests/${id(personId)}`, {
      method: "DELETE",
    }),
  directory: (query: string) =>
    request<{ results: DrivePrincipalSummary[] }>(`/api/drive/directory?q=${encodeURIComponent(query)}`),
  openEdit: (itemId: string) =>
    request<DriveEditOpened>(`/api/drive/items/${id(itemId)}/edit`, { method: "POST" }, { waitsForComputer: true }),
  edit: (artifactId: string) => request<{ edit: DriveEdit | null }>(`/api/drive/edits/${id(artifactId)}`),
  resolveEdit: (artifactId: string, choice: DriveEditChoice) =>
    request<{ edit: DriveEdit }>(`/api/drive/edits/${id(artifactId)}/resolve`, {
      method: "POST",
      body: json({ choice }),
    }),
  followEdit: (artifactId: string) =>
    request<{ edit: DriveEdit }>(`/api/drive/edits/${id(artifactId)}/follow`, { method: "POST" }),
  continueChat: (itemId: string) =>
    request<{ conversationId: string }>(
      `/api/drive/items/${id(itemId)}/continue`,
      { method: "POST" },
      { waitsForComputer: true },
    ),
  teamFolders: () => request<DriveTeamFolders>("/api/drive/team-folders"),
  createTeamFolder: (title: string, groupId: string) =>
    request<DriveItem>("/api/drive/folders", {
      method: "POST",
      body: json({ title, parentId: null, teamGroupId: groupId }),
    }),
  search: (query: string, kind: DriveItemKind | null, folderId: string | null = null) => {
    const params = new URLSearchParams({ q: query, limit: "30" });
    if (kind) params.set("kind", kind);
    if (folderId) params.set("folderId", folderId);
    return request<DriveSearchResults>(`/api/drive/search?${params.toString()}`);
  },
  offline: () => request<DriveOfflineList>("/api/drive/offline"),
  createFolder: (title: string, parentId: string | null) =>
    request<DriveItem>("/api/drive/folders", { method: "POST", body: json({ title, parentId }) }),
  createScreensFile: (title: string, parentId: string | null) =>
    request<{ item: DriveItem }>("/api/drive/screens-files", { method: "POST", body: json({ title, parentId }) }),
  rename: (itemId: string, title: string) =>
    request<DriveItem>(`/api/drive/items/${id(itemId)}`, { method: "PATCH", body: json({ title }) }),
  trash: () => request<DriveTrash>("/api/drive/trash"),
  moveToTrash: (itemIds: string[]) =>
    request<{ trashed: number }>("/api/drive/trash", { method: "POST", body: json({ itemIds }) }),
  restoreFromTrash: (itemId: string) =>
    request<DriveItem>(`/api/drive/trash/${id(itemId)}/restore`, { method: "POST" }),
  move: (itemIds: string[], parentId: string | null, confirmAccessChange: boolean) =>
    request<{ moved: number }>("/api/drive/move", {
      method: "POST",
      body: json({ itemIds, parentId, confirmAccessChange }),
    }),
};

export function useCommentImage(itemId: string, commentId: string, position: number) {
  return useQuery({
    queryKey: [...driveKeys.comments(itemId), "image", commentId, position],
    queryFn: async () => {
      const response = await fetch(`/api/drive/items/${id(itemId)}/comments/${id(commentId)}/images/${position}`, {
        headers: { [requestMarkerHeader]: requestMarkerValue },
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error(`comment image ${response.status}`);
      return await response.blob();
    },
    staleTime: Infinity,
    retry: false,
  });
}

export async function fetchDriveFile(itemId: string, ref: DriveBlobRef): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(`/api/drive/items/${id(itemId)}/blobs/${ref.sha256}`, {
      headers: { [requestMarkerHeader]: requestMarkerValue },
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "offline");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(response.status, body.error ?? "unknown");
  }
  return await response.blob();
}

export async function downloadDriveFile(itemId: string, ref: DriveBlobRef): Promise<void> {
  const blob = await fetchDriveFile(itemId, ref);
  if (insideApp()) {
    const given = await giveFile(new File([blob], ref.name, { type: ref.mediaType }));
    if (given === "failed") throw new Error("The file was not handed over.");
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = ref.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const driveStatusQuery = queryOptions({
  queryKey: driveKeys.status,
  queryFn: driveApi.status,
  staleTime: 30_000,
});

export function useDriveStatus() {
  return useQuery(driveStatusQuery);
}

export function useCanCreateScreensFiles(): boolean {
  const status = useDriveStatus();
  return status.data?.state === "ready" && status.data.person.screensReadOnly !== true;
}

export const driveListQuery = (parentId: string | null) =>
  queryOptions({
    queryKey: driveKeys.list(parentId),
    queryFn: async () => (parentId === null ? await driveApi.mine() : await driveApi.children(parentId)).items,
  });

export function useDriveList(parentId: string | null, enabled = true) {
  return useQuery({ ...driveListQuery(parentId), enabled });
}

export function useDriveTrash(enabled = true) {
  return useQuery({ queryKey: driveKeys.trash, queryFn: driveApi.trash, enabled });
}

export function useDriveTeamFolders(enabled = true) {
  return useQuery({ queryKey: driveKeys.teamFolders, queryFn: driveApi.teamFolders, enabled });
}

export function useDriveSearch(
  query: string,
  kind: DriveItemKind | null,
  enabled: boolean,
  folderId: string | null = null,
  keepWhile: (previousQuery: string) => boolean = () => false,
) {
  return useQuery({
    queryKey: driveKeys.search(query, kind, folderId),
    queryFn: () => driveApi.search(query, kind, folderId),
    enabled: enabled && query.length > 0,
    placeholderData: (previous, previousQuery) =>
      previousQuery && keepWhile(previousQuery.queryKey[2]) ? previous : undefined,
    staleTime: 15_000,
    retry: false,
  });
}

export function useDriveOffline(enabled: boolean) {
  return useQuery({ queryKey: driveKeys.offline, queryFn: driveApi.offline, enabled, retry: false });
}

export const driveItemQuery = (itemId: string) =>
  queryOptions({ queryKey: driveKeys.item(itemId), queryFn: () => driveApi.item(itemId), retry: false });

export function useDriveItem(itemId: string | undefined) {
  return useQuery({ ...driveItemQuery(itemId ?? ""), enabled: Boolean(itemId) });
}

export const driveVersionQuery = (itemId: string, number: number) =>
  queryOptions({
    queryKey: driveKeys.version(itemId, number),
    queryFn: () => driveApi.version(itemId, number),
    staleTime: Infinity,
    retry: false,
  });

export function useDriveVersion(itemId: string, number: number) {
  return useQuery({ ...driveVersionQuery(itemId, number), enabled: number > 0 });
}

export function useDriveVersions(itemId: string, currentVersion: number) {
  return useQuery({
    queryKey: [...driveKeys.versions(itemId), currentVersion],
    queryFn: async () => (await driveApi.versions(itemId)).versions,
    retry: false,
  });
}

export function useMentionable(itemId: string, query: string | null) {
  return useQuery({
    queryKey: driveKeys.mentionable(itemId, query ?? ""),
    queryFn: () => driveApi.mentionable(itemId, query ?? ""),
    enabled: query !== null,
    staleTime: 30_000,
    retry: false,
    placeholderData: (previous) => previous,
  });
}

export function useDriveComments(itemId: string, enabled: boolean) {
  return useQuery({
    queryKey: driveKeys.comments(itemId),
    queryFn: () => driveApi.comments(itemId),
    enabled,
    retry: false,
  });
}

export function useDriveEdit(artifactId: string, latestVersion: number, enabled: boolean) {
  return useQuery({
    queryKey: [...driveKeys.edit(artifactId), latestVersion],
    queryFn: async () => (await driveApi.edit(artifactId)).edit,
    enabled,
    retry: false,
    refetchInterval: (query) => (query.state.data?.state === "saving" ? 2_000 : false),
  });
}

const linkOfOneFrame = { staleTime: "static", gcTime: 0, retry: false } as const;

export function useDrivePreviewUrl(itemId: string, number: number, theme: ArtifactPreviewTheme, enabled: boolean) {
  const frame = useId();
  return useQuery({
    queryKey: [...driveKeys.preview(itemId, number, theme), frame],
    queryFn: () => driveApi.previewUrl(itemId, number, theme),
    enabled,
    ...linkOfOneFrame,
  });
}

export function useDrivePagePreviewUrl(
  itemId: string,
  number: number,
  theme: ArtifactPreviewTheme,
  tab: DrivePageTab,
  entry: number,
  enabled: boolean,
) {
  const frame = useId();
  return useQuery({
    queryKey: [...driveKeys.pagePreview(itemId, number, theme, tab, entry), frame],
    queryFn: () => driveApi.pagePreviewUrl(itemId, number, theme, tab, entry),
    enabled,
    ...linkOfOneFrame,
  });
}

export function useDriveAlias(alias: string) {
  return useQuery({
    queryKey: driveKeys.alias(alias),
    queryFn: () => driveApi.alias(alias),
    enabled: alias.length > 0,
    retry: false,
  });
}

export function useScreensFocus(itemId: string) {
  return useQuery({
    queryKey: driveKeys.screensFocus(itemId),
    queryFn: () => driveApi.screensFocus(itemId),
    retry: false,
  });
}

export function useDriveItemStatus(itemId: string, enabled: boolean) {
  return useQuery({
    queryKey: driveKeys.itemStatus(itemId),
    queryFn: () => driveApi.itemStatus(itemId),
    enabled,
    retry: false,
  });
}

export const driveFileTextQuery = (itemId: string, ref: DriveBlobRef) =>
  queryOptions({
    queryKey: driveKeys.file(itemId, ref.sha256),
    queryFn: async () => await (await fetchDriveFile(itemId, ref)).text(),
    staleTime: Infinity,
    retry: false,
  });

export function useDriveFileText(itemId: string, ref: DriveBlobRef, enabled: boolean) {
  return useQuery({ ...driveFileTextQuery(itemId, ref), enabled });
}

export function useDriveFileBlob(itemId: string, ref: DriveBlobRef, enabled: boolean) {
  return useQuery({
    queryKey: [...driveKeys.file(itemId, ref.sha256), "blob"],
    queryFn: () => fetchDriveFile(itemId, ref),
    enabled,
    staleTime: Infinity,
    retry: false,
  });
}

export function useDriveAccess(itemId: string, enabled: boolean) {
  return useQuery({
    queryKey: driveKeys.access(itemId),
    queryFn: () => driveApi.access(itemId),
    enabled,
    retry: false,
  });
}

export function useDriveDirectory(query: string, enabled: boolean) {
  return useQuery({
    queryKey: driveKeys.directory(query),
    queryFn: async () => (await driveApi.directory(query)).results,
    enabled: enabled && query.length > 0,
    staleTime: 30_000,
    retry: false,
  });
}

export function useDriveShared(
  enabled = true,
  query: { q: string; order: DriveSharedOrder } = { q: "", order: "newest" },
) {
  return useQuery({
    queryKey: [...driveKeys.shared, query.q, query.order],
    queryFn: async () => (await driveApi.shared(query)).items,
    enabled,
    placeholderData: (previous) => previous,
  });
}

export function useDriveLink(kind: DriveSaveSource, localId: string, enabled = true, expected = false) {
  return useQuery({
    queryKey: driveKeys.link(kind, localId),
    queryFn: async () => (await driveApi.link(kind, localId)).link,
    enabled,
    refetchInterval: (query) => (expected && query.state.data === null ? 4_000 : false),
  });
}

export function useDriveLinks(enabled = true) {
  return useQuery({
    queryKey: driveKeys.links,
    queryFn: async () => (await driveApi.links()).links,
    enabled,
  });
}
