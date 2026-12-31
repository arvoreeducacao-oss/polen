import { describe, expect, it } from "vitest";
import { driveFrameLinksScript, withFrameLinks } from "./frame-links.ts";

class FakeElement {
  attributes = new Map<string, string>();
  constructor(target: string) {
    this.attributes.set("target", target);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  closest() {
    return this;
  }
}

function run() {
  const calls: unknown[][] = [];
  const listeners = new Map<string, { handler: (event: { target: unknown }) => void; capture: boolean }>();
  const fakeWindow = {
    open: (...args: unknown[]) => {
      calls.push(args);
      return null;
    },
  };
  const fakeDocument = {
    addEventListener: (type: string, handler: (event: { target: unknown }) => void, capture: boolean) =>
      listeners.set(type, { handler, capture }),
  };
  new Function("window", "document", "Element", driveFrameLinksScript())(fakeWindow, fakeDocument, FakeElement);
  return { calls, listeners, fakeWindow };
}

describe("drive frame links script", () => {
  it("parses and never reaches the host or the network", () => {
    const script = driveFrameLinksScript();
    expect(() => new Function(script)).not.toThrow();
    expect(script).not.toMatch(
      /window\.(parent|top|opener)|fetch\(|XMLHttpRequest|postMessage|localStorage|document\.cookie/,
    );
  });

  it("keeps the opened tab from reaching back to the page", () => {
    const { listeners } = run();
    for (const type of ["click", "auxclick"]) {
      const listener = listeners.get(type);
      expect(listener?.capture).toBe(true);
      const link = new FakeElement("_blank");
      link.setAttribute("rel", "opener");
      listener?.handler({ target: link });
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      const named = new FakeElement("report");
      listener?.handler({ target: named });
      expect(named.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });

  it("leaves links that stay in the frame alone", () => {
    const { listeners } = run();
    for (const target of ["_self", "_parent", "_TOP"]) {
      const link = new FakeElement(target);
      listeners.get("click")?.handler({ target: link });
      expect(link.getAttribute("rel")).toBeNull();
    }
  });

  it("opens every window from a script without an opener", () => {
    const { calls, fakeWindow } = run();
    fakeWindow.open("https://example.com", "_blank");
    fakeWindow.open("https://example.com", "_blank", "width=400");
    expect(calls).toEqual([
      ["https://example.com", "_blank", "noopener,noreferrer"],
      ["https://example.com", "_blank", "width=400,noopener,noreferrer"],
    ]);
  });

  it("does not let the page put the original window.open back", () => {
    const { calls, fakeWindow } = run();
    const descriptor = Object.getOwnPropertyDescriptor(fakeWindow, "open");
    expect(descriptor?.writable).toBe(false);
    expect(descriptor?.configurable).toBe(false);
    expect(() => {
      fakeWindow.open = () => null;
    }).toThrow(TypeError);
    expect(() => Object.defineProperty(fakeWindow, "open", { value: () => null })).toThrow(TypeError);
    fakeWindow.open("https://example.com", "_blank");
    expect(calls).toEqual([["https://example.com", "_blank", "noopener,noreferrer"]]);
  });

  it("runs before the script it is joined to", () => {
    const joined = withFrameLinks("(() => { window.after = true; })();");
    expect(() => new Function(joined)).not.toThrow();
    expect(joined.indexOf("noopener,noreferrer")).toBeLessThan(joined.indexOf("window.after"));
  });
});
