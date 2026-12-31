import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "./api.ts";
import { setComputerState, useComputerState, type ComputerState } from "./computer.ts";
import { pageHeld } from "./held-page.ts";
import { pageBuildKey, useNewBuild } from "./new-build.ts";
import { keys } from "./queries.ts";

export const versionCheckMs = 5 * 60_000;
export const changeCheckMs = 20_000;
export const changingCheckMs = 3_000;

export type ComputerStatus = "ready" | "starting" | "updating" | "unavailable";

let updating = false;

export function computerUpdating(): boolean {
  return updating;
}

export function resetComputerUpdateForTests(next = false): void {
  updating = next;
}

export function computerStatusOf(state: ComputerState, restarting: boolean, changing: boolean): ComputerStatus {
  if (state === "unavailable") return "unavailable";
  if (state === "starting") return restarting ? "updating" : "starting";
  return changing ? "updating" : "ready";
}

function useServerMode(): boolean {
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  return me.data?.mode === "server";
}

function useComputerVersion() {
  const state = useComputerState();
  const server = useServerMode();
  return useQuery({
    queryKey: ["computer", "version"],
    queryFn: api.computerVersion,
    enabled: server && state === "ready",
    refetchInterval: versionCheckMs,
    retry: false,
  });
}

export function useComputerStatus(): ComputerStatus {
  const state = useComputerState();
  const version = useComputerVersion();
  const change = useQuery({
    queryKey: ["computer", "change"],
    queryFn: api.computerChange,
    enabled: version.data?.inPlace === true && state === "ready",
    refetchInterval: (query) => (query.state.data?.changing ? changingCheckMs : changeCheckMs),
    retry: false,
  });
  return computerStatusOf(state, computerUpdating(), change.data?.changing === true);
}

export function useKeepCurrent(): void {
  const client = useQueryClient();
  const state = useComputerState();
  const status = useComputerStatus();
  const server = useServerMode();
  const previousState = useRef(state);
  const previousStatus = useRef(status);
  useNewBuild(server && state === "ready");

  useEffect(() => {
    const was = previousState.current;
    previousState.current = state;
    if (state !== "ready" || was === "ready") return;
    const updated = updating;
    updating = false;
    if (updated && !pageHeld()) {
      window.location.reload();
      return;
    }
    void client.invalidateQueries();
  }, [state, client]);

  useEffect(() => {
    const was = previousStatus.current;
    previousStatus.current = status;
    if (was === "updating" && status === "ready") void client.invalidateQueries({ queryKey: pageBuildKey });
  }, [status, client]);
}

export function useComputerUpdate(): {
  outdated: boolean;
  busy: boolean;
  update: () => void;
  dismiss: () => void;
} {
  const state = useComputerState();
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const version = useComputerVersion();
  const update = () => {
    if (busy) return;
    setBusy(true);
    void api
      .updateComputer()
      .then((result) => {
        if (!result.updating) return version.refetch();
        updating = true;
        setComputerState("starting");
        return undefined;
      })
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };
  const dismiss = () => setDismissed(true);
  return {
    outdated: !dismissed && state === "ready" && version.data?.outdated === true,
    busy,
    update,
    dismiss,
  };
}
