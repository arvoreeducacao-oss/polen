import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "./api.ts";
import { offlineCopiesAllowed, readSavedChats, type SavedChat } from "./offline-store.ts";
import { keys } from "./queries.ts";

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

export function useOffline(): boolean {
  const online = useOnline();
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  return !online && me.data?.mode === "server";
}

export function useSavedChats(active: boolean): SavedChat[] {
  const [saved, setSaved] = useState<SavedChat[]>([]);
  useEffect(() => {
    if (active) setSaved(readSavedChats(Date.now()));
  }, [active]);
  return active ? saved : [];
}

export function useOfflineCopiesAllowed(active: boolean): boolean {
  const [allowed, setAllowed] = useState(true);
  useEffect(() => {
    if (active) setAllowed(offlineCopiesAllowed());
  }, [active]);
  return allowed;
}
