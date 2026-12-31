import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Connection } from "@polen/shared";
import { api } from "../../../lib/api.ts";
import { keys } from "../../../lib/queries.ts";

export function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved === undefined) return items;
  next.splice(to, 0, moved);
  return next;
}

function sameOrder(connections: Connection[], ids: string[]): boolean {
  return connections.length === ids.length && connections.every(({ id }, index) => id === ids[index]);
}

export function useConnectionOrder(connections: Connection[]) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<Connection[] | null>(null);
  const reorder = useMutation({
    scope: { id: "connection-order" },
    mutationFn: (ids: string[]) => api.reorderConnections(ids),
    onSuccess: (result) => {
      client.setQueryData(keys.connections, result.connections);
      void client.invalidateQueries({ queryKey: keys.models });
    },
    onSettled: (_result, _error, ids) => setDraft((current) => (current && sameOrder(current, ids) ? null : current)),
  });
  return {
    list: draft ?? connections,
    draft,
    setDraft,
    failed: reorder.isError,
    commit: (next: Connection[]) => {
      setDraft(next);
      reorder.mutate(next.map((connection) => connection.id));
    },
  };
}
