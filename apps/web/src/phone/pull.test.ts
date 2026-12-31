import { onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pullHeight, pullPath, readyAt, refreshShown } from "./pull.ts";

describe("where a touch goes", () => {
  it("pulls only down, and only from the top of the list", () => {
    expect(pullPath({ dx: 2, dy: 12, top: 0 })).toBe("pull");
    expect(pullPath({ dx: 2, dy: -12, top: 0 })).toBe("other");
    expect(pullPath({ dx: 2, dy: 12, top: 40 })).toBe("other");
  });

  it("leaves a swipe on a row and a touch that barely moved alone", () => {
    expect(pullPath({ dx: 20, dy: 12, top: 0 })).toBe("other");
    expect(pullPath({ dx: 1, dy: 3, top: 0 })).toBe("still");
  });
});

describe("how far the list follows", () => {
  it("gets harder with the distance, and never goes above the list", () => {
    expect(pullHeight(-40)).toBe(0);
    expect(pullHeight(40)).toBeLessThan(readyAt);
    expect(pullHeight(140)).toBeGreaterThanOrEqual(readyAt);
    expect(pullHeight(2_000)).toBe(88);
  });
});

describe("what a pull brings", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const watch = (client: QueryClient, name: string, read: () => Promise<string>) =>
    new QueryObserver(client, { queryKey: [name], queryFn: read, retry: false }).subscribe(() => undefined);

  it("reads again what is on the screen, and nothing else", async () => {
    const client = new QueryClient();
    const shown = vi.fn(async () => "chats");
    const hidden = vi.fn(async () => "files");
    const stop = watch(client, "chats", shown);
    watch(client, "files", hidden)();
    await vi.advanceTimersByTimeAsync(1);
    const [before, unseen] = [shown.mock.calls.length, hidden.mock.calls.length];
    const pulled = refreshShown(client);
    await vi.advanceTimersByTimeAsync(600);
    expect(await pulled).toBe(true);
    expect(shown.mock.calls.length).toBe(before + 1);
    expect(hidden.mock.calls.length).toBe(unseen);
    stop();
  });

  it("says when a list did not come back, even if the rest of the screen did", async () => {
    const client = new QueryClient();
    let answers = true;
    const stopName = watch(client, "me", async () => "Ana");
    const stopChats = watch(client, "chats", async () => {
      if (!answers) throw new Error("no answer");
      return "chats";
    });
    await vi.advanceTimersByTimeAsync(5);
    answers = false;
    const pulled = refreshShown(client);
    await vi.advanceTimersByTimeAsync(600);
    expect(await pulled).toBe(false);
    stopName();
    stopChats();
  });

  it("does not blame a part that was already failing", async () => {
    const client = new QueryClient();
    const stopChats = watch(client, "chats", async () => "chats");
    const stopPlans = watch(client, "plans", async () => {
      throw new Error("no answer");
    });
    await vi.advanceTimersByTimeAsync(5);
    const pulled = refreshShown(client);
    await vi.advanceTimersByTimeAsync(600);
    expect(await pulled).toBe(true);
    stopChats();
    stopPlans();
  });

  it("does not wait for a phone with no network", async () => {
    onlineManager.setOnline(false);
    const pulled = refreshShown(new QueryClient());
    await vi.advanceTimersByTimeAsync(600);
    expect(await pulled).toBe(false);
    onlineManager.setOnline(true);
  });

  it("lets go of an answer that never comes", async () => {
    const client = new QueryClient();
    const stop = watch(client, "chats", () => new Promise<string>(() => undefined));
    const pulled = refreshShown(client);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pulled).toBe(false);
    stop();
  });
});
