import { FileCsvIcon, FileDocIcon, FilePdfIcon, type Icon } from "@phosphor-icons/react";
import { FileIcon, FileTextIcon } from "../../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ProjectFile, UpdateProjectBody } from "@polen/shared";
import { api } from "../../../lib/api.ts";
import { projectApi, projectKeys, type ProjectDetail } from "./api.ts";

export function useRefreshProjects(): () => void {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: projectKeys.all });
    void client.invalidateQueries({ queryKey: ["conversations"] });
    void client.invalidateQueries({ queryKey: ["search"] });
  };
}

export function useSaveProject(projectId: string): (patch: UpdateProjectBody) => Promise<void> {
  const client = useQueryClient();
  return async (patch) => {
    const { project } = await projectApi.update(projectId, patch);
    client.setQueryData<ProjectDetail>(projectKeys.detail(projectId), (current) =>
      current ? { ...current, project } : current,
    );
    void client.invalidateQueries({ queryKey: projectKeys.detail(projectId) });
    void client.invalidateQueries({ queryKey: projectKeys.list });
  };
}

export function useProjectFiles(projectId: string) {
  const client = useQueryClient();
  const [adding, setAdding] = useState<string[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const keep = (detail: ProjectDetail) => client.setQueryData(projectKeys.detail(projectId), detail);

  const add = async (list: FileList) => {
    setFailed(null);
    for (const file of Array.from(list)) {
      setAdding((current) => [...current, file.name]);
      try {
        const uploaded = await api.upload(file);
        keep(await projectApi.addFile(projectId, uploaded.file.id));
      } catch {
        setFailed(file.name);
      } finally {
        setAdding((current) => current.filter((name) => name !== file.name));
      }
    }
  };
  const remove = async (file: ProjectFile) => {
    keep(await projectApi.removeFile(projectId, file.fileId));
  };
  const putBack = async (file: ProjectFile) => {
    keep(await projectApi.addFile(projectId, file.fileId));
  };

  return { adding, failed, add, remove, putBack };
}

export function fileIconOf(name: string): Icon {
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  if (extension === "csv" || extension === "tsv") return FileCsvIcon;
  if (extension === "pdf") return FilePdfIcon;
  if (extension === "doc" || extension === "docx") return FileDocIcon;
  if (["md", "txt", "markdown"].includes(extension)) return FileTextIcon;
  return FileIcon;
}
