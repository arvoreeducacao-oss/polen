import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../../lib/api.ts";
import { artifactApi, artifactKeys, useArtifact, useArtifactVersion } from "../work/artifacts/api.ts";

export function useArtifactFile(id: string, options: { keepPrevious?: boolean } = {}) {
  const [params, setParams] = useSearchParams();
  const detail = useArtifact(id);
  const artifact = detail.data?.artifact ?? null;
  const requested = Number(params.get("v")) || null;
  const versionNumber =
    requested !== null && artifact && requested <= artifact.latestVersion
      ? requested
      : (artifact?.latestVersion ?? null);
  const version = useArtifactVersion(artifact ? id : null, versionNumber, options);
  const pick = (next: number | null) => setParams(next === null ? {} : { v: String(next) }, { replace: true });
  return { detail, artifact, versions: detail.data?.versions ?? [], versionNumber, version, pick };
}

export function useRestoreArtifact(artifactId: string, onRestored: () => void) {
  const client = useQueryClient();
  const [restoring, setRestoring] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const restore = async (version: number): Promise<boolean> => {
    setRestoring(version);
    setFailed(false);
    try {
      await artifactApi.restore(artifactId, version);
      await client.invalidateQueries({ queryKey: artifactKeys.all });
      onRestored();
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      setRestoring(null);
    }
  };
  return { restoring, failed, restore };
}

export function useUploadedFile(id: string) {
  const files = useQuery({ queryKey: ["files", ""], queryFn: async () => (await api.files()).files });
  return { files, file: files.data?.find((item) => item.id === id) ?? null };
}
