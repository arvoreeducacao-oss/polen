import { describe, expect, it } from "vitest";
import polenTheme from "../public/screens-viewer-host/polen-theme.js?raw";

type Element = { dataset: Record<string, string | undefined>; classes: Set<string> };
type Watcher = { target: Element; callback: () => void };

function element(theme?: string): Element {
  return { dataset: theme ? { theme } : {}, classes: new Set() };
}

function viewer({
  hostTheme,
  stored,
  storedKey = "polen-theme",
  systemDark = false,
  framed = true,
}: {
  hostTheme?: string;
  stored?: string;
  storedKey?: string;
  systemDark?: boolean;
  framed?: boolean;
}) {
  const root = element("light");
  const host = element(hostTheme);
  const storage = new Map<string, string>(stored ? [[storedKey, stored]] : []);
  const watchers: Watcher[] = [];
  const mediaListeners: (() => void)[] = [];
  const media = {
    matches: systemDark,
    addEventListener: (_: string, listener: () => void) => mediaListeners.push(listener),
  };
  const window: Record<string, unknown> = {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    matchMedia: () => media,
  };
  window.parent = framed ? { document: { documentElement: host } } : window;
  const document = { documentElement: { ...root, classList: { add: (name: string) => root.classes.add(name) } } };
  document.documentElement.dataset = root.dataset;
  class MutationObserver {
    private readonly callback: () => void;
    constructor(callback: () => void) {
      this.callback = callback;
    }
    observe(target: { dataset: Element["dataset"] }) {
      watchers.push({ target: target as Element, callback: this.callback });
    }
  }
  new Function("window", "document", "MutationObserver", polenTheme)(window, document, MutationObserver);
  const changed = (target: Element) => {
    for (const watcher of watchers) if (watcher.target.dataset === target.dataset) watcher.callback();
  };
  return {
    root,
    storage,
    setHostTheme: (theme: string) => {
      host.dataset.theme = theme;
      changed(host);
    },
    overwriteViewerTheme: (theme: string) => {
      root.dataset.theme = theme;
      changed(root);
    },
    setSystemDark: (dark: boolean) => {
      media.matches = dark;
      for (const listener of mediaListeners) listener();
    },
  };
}

describe("the canvas viewer inside Pólen", () => {
  it("takes the theme the page around it applied and marks itself as hosted", () => {
    const page = viewer({ hostTheme: "dark", systemDark: false });
    expect(page.root.dataset.theme).toBe("dark");
    expect(page.root.classes.has("polen-host")).toBe(true);
    expect(page.storage.get("screenbook.theme")).toBe("dark");
  });

  it("follows the page around it when the person switches theme", () => {
    const page = viewer({ hostTheme: "light" });
    page.setHostTheme("dark");
    expect(page.root.dataset.theme).toBe("dark");
    page.setHostTheme("light");
    expect(page.root.dataset.theme).toBe("light");
  });

  it("puts the page's theme back when the viewer's own code writes another", () => {
    const page = viewer({ hostTheme: "light", systemDark: true });
    page.overwriteViewerTheme("dark");
    expect(page.root.dataset.theme).toBe("light");
  });

  it("falls back to the person's saved choice, then to the system, when opened on its own", () => {
    expect(viewer({ framed: false, stored: "dark" }).root.dataset.theme).toBe("dark");
    expect(viewer({ framed: false, stored: "dark", storedKey: "moss-theme" }).root.dataset.theme).toBe("dark");
    const system = viewer({ framed: false, stored: "system", systemDark: true });
    expect(system.root.dataset.theme).toBe("dark");
    system.setSystemDark(false);
    expect(system.root.dataset.theme).toBe("light");
  });
});
