import type { QueryClient } from "@tanstack/react-query";

type Page = EventTarget & { document: EventTarget & { visibilityState: DocumentVisibilityState } };

export function refreshChatsOnReturn(client: QueryClient, page: Page = window): () => void {
  const refresh = () => {
    if (page.document.visibilityState === "hidden") return;
    void client.invalidateQueries({ queryKey: ["conversations"] }, { cancelRefetch: false });
  };
  page.addEventListener("focus", refresh);
  page.document.addEventListener("visibilitychange", refresh);
  return () => {
    page.removeEventListener("focus", refresh);
    page.document.removeEventListener("visibilitychange", refresh);
  };
}
