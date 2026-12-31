import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ArtifactSummary, ArtifactVersion } from "@polen/shared";
import { ApiError } from "../../../lib/api.ts";
import { artifactApi, artifactKeys } from "../artifacts/api.ts";
import { registerFlush } from "./editing-store.ts";
import { requestMarkerHeader, requestMarkerValue } from "@polen/shared";

export type DraftStatus = "idle" | "saving" | "saved" | "failed" | "conflict";

export const draftSaveDelayMs = 800;
export const draftCommitDelayMs = 30_000;

export type EditableDraft = {
  raw: string;
  status: DraftStatus;
  onChange: (raw: string) => void;
  commit: () => Promise<void>;
  keepMine: () => Promise<void>;
  takeLatest: () => Promise<void>;
};

export function useEditableDraft(options: {
  artifact: ArtifactSummary;
  version: ArtifactVersion;
  conversationId: string | null;
  editable: boolean;
}): EditableDraft {
  const { artifact, version, conversationId, editable } = options;
  const client = useQueryClient();
  const [raw, setRaw] = useState(version.content);
  const [status, setStatus] = useState<DraftStatus>("idle");
  const latest = useRef(raw);
  const dirty = useRef(false);
  const saved = useRef(true);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const baseVersion = artifact.latestVersion;

  const refresh = useCallback(async () => {
    await client.invalidateQueries({ queryKey: artifactKeys.detail(artifact.id) });
    await client.invalidateQueries({ queryKey: artifactKeys.all });
  }, [artifact.id, client]);

  const clearTimers = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (commitTimer.current) clearTimeout(commitTimer.current);
    saveTimer.current = null;
    commitTimer.current = null;
  }, []);

  useEffect(() => {
    if (dirty.current) return;
    latest.current = version.content;
    setRaw(version.content);
  }, [version.content]);

  useEffect(() => {
    if (!editable) return;
    let cancelled = false;
    void artifactApi
      .draft(artifact.id)
      .then(({ draft }) => {
        if (cancelled || !draft || draft.baseVersion !== baseVersion || dirty.current) return;
        dirty.current = true;
        saved.current = true;
        latest.current = draft.content;
        setRaw(draft.content);
        setStatus("saved");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [artifact.id, baseVersion, editable]);

  const saveDraft = useCallback(
    async (content: string, base: number) => {
      setStatus("saving");
      try {
        await artifactApi.saveDraft(artifact.id, { baseVersion: base, content });
        saved.current = content === latest.current;
        if (saved.current) setStatus("saved");
      } catch (error) {
        setStatus(error instanceof ApiError && error.code === "version_conflict" ? "conflict" : "failed");
        throw error;
      }
    },
    [artifact.id],
  );

  const commit = useCallback(async () => {
    clearTimers();
    if (!dirty.current) return;
    if (!saved.current) await saveDraft(latest.current, baseVersion);
    await artifactApi.commitDraft(artifact.id);
    dirty.current = false;
    setStatus("saved");
    await refresh();
  }, [artifact.id, baseVersion, clearTimers, refresh, saveDraft]);

  const onChange = useCallback(
    (next: string) => {
      if (!editable) return;
      latest.current = next;
      dirty.current = true;
      saved.current = false;
      setRaw(next);
      setStatus("saving");
      clearTimers();
      saveTimer.current = setTimeout(() => {
        void saveDraft(next, baseVersion).catch(() => undefined);
      }, draftSaveDelayMs);
      commitTimer.current = setTimeout(() => {
        void commit().catch(() => undefined);
      }, draftCommitDelayMs);
    },
    [baseVersion, clearTimers, commit, editable, saveDraft],
  );

  const keepMine = useCallback(async () => {
    const fresh = await artifactApi.get(artifact.id);
    await saveDraft(latest.current, fresh.artifact.latestVersion);
    await artifactApi.commitDraft(artifact.id);
    dirty.current = false;
    setStatus("saved");
    await refresh();
  }, [artifact.id, refresh, saveDraft]);

  const takeLatest = useCallback(async () => {
    clearTimers();
    await artifactApi.discardDraft(artifact.id).catch(() => undefined);
    dirty.current = false;
    setStatus("idle");
    await refresh();
  }, [artifact.id, clearTimers, refresh]);

  useEffect(() => {
    if (!conversationId || !editable) return;
    return registerFlush(conversationId, () => commit().catch(() => undefined));
  }, [commit, conversationId, editable]);

  useEffect(
    () => () => {
      clearTimers();
      if (!dirty.current || saved.current) return;
      void fetch(`/api/artifacts/${artifact.id}/draft`, {
        method: "PUT",
        keepalive: true,
        headers: { "content-type": "application/json", [requestMarkerHeader]: requestMarkerValue },
        body: JSON.stringify({ baseVersion, content: latest.current }),
      }).catch(() => undefined);
    },
    [artifact.id, baseVersion, clearTimers],
  );

  return { raw, status, onChange, commit, keepMine, takeLatest };
}
