vi.hoisted(() => {
  Object.assign(globalThis, { window: globalThis });
});

import { QueryClient, QueryObserver, focusManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installedAppRefresh } from "./api.ts";

afterEach(() => {
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

function observe(fetchApp: () => Promise<{ version: number }>) {
  const client = new QueryClient({
    defaultOptions: { queries: { refetchOnWindowFocus: false, staleTime: 60_000, retry: false } },
  });
  client.mount();
  const observer = new QueryObserver(client, {
    queryKey: ["apps", "detail", "app_1"],
    queryFn: fetchApp,
    ...installedAppRefresh,
  });
  const stop = observer.subscribe(() => undefined);
  return {
    client,
    stop: () => {
      stop();
      client.unmount();
    },
  };
}

describe("installed app window refresh", () => {
  it("asks for the app again when its window comes back, so a new artifact version shows", async () => {
    const fetchApp = vi.fn().mockResolvedValueOnce({ version: 1 }).mockResolvedValue({ version: 2 });
    const { client, stop } = observe(fetchApp);
    await vi.waitFor(() => expect(fetchApp).toHaveBeenCalledTimes(1));
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(fetchApp).toHaveBeenCalledTimes(2));
    expect(client.getQueryData(["apps", "detail", "app_1"])).toEqual({ version: 2 });
    stop();
  });

  it("checks for a new version every 30 seconds while the window stays open", async () => {
    vi.useFakeTimers();
    const fetchApp = vi.fn().mockResolvedValue({ version: 1 });
    const { stop } = observe(fetchApp);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchApp).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchApp).toHaveBeenCalledTimes(2);
    stop();
  });
});
