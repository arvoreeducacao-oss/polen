import { describe, expect, it } from "vitest";
import { errorDetail, isStaleBuildError, reloadOnceForNewBuild, type ReloadPlace } from "./stale-build.ts";

function memoryStorage(): ReloadPlace["storage"] & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

function place(storage: ReloadPlace["storage"], now: number, reloads: string[]): ReloadPlace {
  return {
    storage,
    href: "https://polen.northwind.example/c/chat_1",
    now,
    reload: (url) => {
      reloads.push(url);
    },
  };
}

describe("a tab that still runs the previous build", () => {
  it("recognizes a missing chunk in every browser's words, and nothing else", () => {
    expect(
      isStaleBuildError(
        new TypeError(
          "Failed to fetch dynamically imported module: https://polen.northwind.example/assets/editor-qhXbtTnn.js",
        ),
      ),
    ).toBe(true);
    expect(isStaleBuildError(new TypeError("error loading dynamically imported module"))).toBe(true);
    expect(isStaleBuildError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isStaleBuildError(new Error("Unable to preload CSS for /assets/editor-qhXbtTnn.css"))).toBe(true);
    expect(isStaleBuildError(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(false);
    expect(isStaleBuildError({ status: 404, statusText: "Not Found" })).toBe(false);
  });

  it("reloads once at the same address, then stops so the person sees the update screen", () => {
    const storage = memoryStorage();
    const reloads: string[] = [];
    expect(reloadOnceForNewBuild(place(storage, 1_000, reloads))).toBe(true);
    expect(reloads).toEqual(["https://polen.northwind.example/c/chat_1"]);
    expect(reloadOnceForNewBuild(place(storage, 20_000, reloads))).toBe(false);
    expect(reloads).toHaveLength(1);
  });

  it("reloads again for a later update, or for another address", () => {
    const storage = memoryStorage();
    const reloads: string[] = [];
    reloadOnceForNewBuild(place(storage, 1_000, reloads));
    expect(reloadOnceForNewBuild(place(storage, 1_000 + 2 * 60_000, reloads))).toBe(true);
    expect(
      reloadOnceForNewBuild({
        ...place(storage, 1_000 + 2 * 60_000, reloads),
        href: "https://polen.northwind.example/",
      }),
    ).toBe(true);
    expect(reloads).toHaveLength(3);
  });

  it("never reloads when it cannot remember that it already did", () => {
    const reloads: string[] = [];
    expect(reloadOnceForNewBuild(place(null, 1_000, reloads))).toBe(false);
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(reloadOnceForNewBuild(place(full, 1_000, reloads))).toBe(false);
    expect(reloads).toEqual([]);
  });

  it("keeps the details short", () => {
    const error = new Error("Boom at the Northwind screen");
    expect(errorDetail(error)).toContain("Error: Boom at the Northwind screen");
    expect(errorDetail({ status: 404, statusText: "Not Found" })).toBe("404 Not Found");
    expect(errorDetail("x".repeat(5000))).toHaveLength(2000);
  });
});
