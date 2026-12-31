import { afterEach, describe, expect, it, vi } from "vitest";
import { holdPage } from "./held-page.ts";
import { entryOf, freshStart, newerBuild, refreshFor } from "./new-build.ts";

const page = (entry: string) =>
  `<html><head><script src="/theme-boot.js"></script><script type="module" crossorigin src="${entry}"></script>` +
  `<link rel="modulepreload" href="/assets/vendor-1.js"></head></html>`;

function serve(html: string, status = 200) {
  vi.stubGlobal("fetch", async () => new Response(html, { status }));
}

function place() {
  const saved = new Map<string, string>();
  const reload = vi.fn();
  return {
    reload,
    storage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("noticing a new build of the page", () => {
  it("reads the entry script and nothing else", () => {
    expect(entryOf(page("/assets/index-new.js"))).toBe("/assets/index-new.js");
    expect(entryOf('<script type="module" src="/src/main.tsx"></script>')).toBeNull();
  });

  it("tells only when the server has a different one", async () => {
    serve(page("/assets/index-new.js"));
    expect(await newerBuild("/assets/index-old.js")).toBe("/assets/index-new.js");
    expect(await newerBuild("/assets/index-new.js")).toBeNull();
    expect(await newerBuild(null)).toBeNull();
    serve(page("/assets/index-new.js"), 503);
    expect(await newerBuild("/assets/index-old.js")).toBeNull();
  });
});

describe("loading the new build", () => {
  it("waits for an empty home screen", () => {
    expect(freshStart({ pathname: "/", search: "", state: null })).toBe(true);
    expect(freshStart({ pathname: "/", search: "?text=hello", state: null })).toBe(false);
    expect(freshStart({ pathname: "/", search: "", state: { pendingText: "hello" } })).toBe(false);
    expect(freshStart({ pathname: "/c/chat_1", search: "", state: null })).toBe(false);
  });

  it("never drops what the person has not sent yet", () => {
    const { reload, storage } = place();
    const release = holdPage();
    expect(refreshFor("/assets/index-new.js", { storage, reload })).toBe(false);
    release();
    expect(refreshFor("/assets/index-new.js", { storage, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("loads each build once, so a page that stays old does not reload forever", () => {
    const { reload, storage } = place();
    refreshFor("/assets/index-new.js", { storage, reload });
    expect(refreshFor("/assets/index-new.js", { storage, reload })).toBe(false);
    expect(refreshFor("/assets/index-newer.js", { storage, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
