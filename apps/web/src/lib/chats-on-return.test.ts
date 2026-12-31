import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { refreshChatsOnReturn } from "./chats-on-return.ts";
import { keys } from "./queries.ts";

function openPage() {
  const visibility: { visibilityState: DocumentVisibilityState } = { visibilityState: "visible" };
  const document = Object.assign(new EventTarget(), visibility);
  const page = Object.assign(new EventTarget(), { document });
  const client = new QueryClient();
  client.setQueryData(keys.conversations("recent"), []);
  client.setQueryData(keys.preferences, {});
  const stale = (queryKey: readonly unknown[]) => client.getQueryState(queryKey)?.isInvalidated;
  return { page, client, stale };
}

describe("coming back to a window left open", () => {
  it("reads the chat list again when the window gets the focus", () => {
    const { page, client, stale } = openPage();
    refreshChatsOnReturn(client, page);
    expect(stale(keys.conversations("recent"))).toBe(false);
    page.dispatchEvent(new Event("focus"));
    expect(stale(keys.conversations("recent"))).toBe(true);
    expect(stale(keys.preferences)).toBe(false);
  });

  it("reads it when the page shows again, and not when it hides", () => {
    const { page, client, stale } = openPage();
    refreshChatsOnReturn(client, page);
    page.document.visibilityState = "hidden";
    page.document.dispatchEvent(new Event("visibilitychange"));
    expect(stale(keys.conversations("recent"))).toBe(false);
    page.document.visibilityState = "visible";
    page.document.dispatchEvent(new Event("visibilitychange"));
    expect(stale(keys.conversations("recent"))).toBe(true);
  });

  it("stops when it is told to", () => {
    const { page, client, stale } = openPage();
    refreshChatsOnReturn(client, page)();
    page.dispatchEvent(new Event("focus"));
    expect(stale(keys.conversations("recent"))).toBe(false);
  });
});
