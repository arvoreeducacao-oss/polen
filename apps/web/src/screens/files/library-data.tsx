import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { api } from "../../lib/api.ts";
import { driveApi, driveKeys } from "../drive/api.ts";
import { artifactApi, artifactKeys } from "../work/artifacts/api.ts";
import { buildLibrary, type LibraryItem } from "./library.ts";

export function driveKey(item: LibraryItem): string {
  return `${item.type === "artifact" ? "artifact" : "file"}:${item.id}`;
}

export type UploadPlace = { parentId: string | null } | null;

export function useUpload(place: UploadPlace = null) {
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setFailed(null);
    for (const file of Array.from(files)) {
      try {
        const uploaded = await api.upload(file);
        if (place) {
          await driveApi
            .save({ kind: "file", id: uploaded.file.id, parentId: place.parentId, includeAttachments: true })
            .catch(() => null);
        }
      } catch {
        setFailed(file.name);
      }
    }
    setBusy(false);
    if (input.current) input.current.value = "";
    void client.invalidateQueries({ queryKey: ["files"] });
    if (place) void client.invalidateQueries({ queryKey: driveKeys.all });
  };
  const field = (
    <input ref={input} type="file" multiple hidden onChange={(event) => void upload(event.currentTarget.files)} />
  );
  return { busy, failed, field, pick: () => input.current?.click() };
}

export function useLibraryItems(query: string) {
  const files = useQuery({
    queryKey: ["files", query],
    queryFn: async () => (await api.files({ query: query || undefined })).files,
  });
  const artifacts = useQuery({
    queryKey: [...artifactKeys.all, "library", query],
    queryFn: () => artifactApi.list({ search: query || undefined }),
  });
  const items = useMemo(
    () => buildLibrary(files.data ?? [], artifacts.data?.artifacts ?? [], artifacts.data?.fileIds ?? []),
    [files.data, artifacts.data],
  );
  return {
    items,
    loading: files.isLoading || artifacts.isLoading,
    error: files.error ?? artifacts.error,
    retry: async () => {
      const again = await Promise.all([files.refetch(), artifacts.refetch()]);
      return { isError: again.some((result) => result.isError) };
    },
  };
}
