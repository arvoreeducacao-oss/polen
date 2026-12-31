import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { waitsForFirstAnswer } from "./first-answer.ts";

describe("waitsForFirstAnswer", () => {
  it("waits for the first answer only, so a refetch after a failure keeps the page that is open", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const observer = new QueryObserver(client, {
      queryKey: ["company"],
      queryFn: () => Promise.reject(new Error("forbidden")),
    });
    const stop = observer.subscribe(() => undefined);
    expect(waitsForFirstAnswer(observer.getCurrentResult())).toBe(true);

    await observer.refetch({ cancelRefetch: false });
    expect(waitsForFirstAnswer(observer.getCurrentResult())).toBe(false);

    const again = observer.refetch();
    expect(observer.getCurrentResult().isLoading).toBe(true);
    expect(waitsForFirstAnswer(observer.getCurrentResult())).toBe(false);
    await again;
    stop();
  });
});
