import { describe, expect, it } from "vitest";
import { liveViewFramePage, liveViewFramePolicy, liveViewFrameRuntime, liveViewPageHtml } from "./frame-page.ts";

describe("live view frame", () => {
  it("runs in a sandbox with no network, no same origin and no outside resources", () => {
    const policy = liveViewFramePolicy();
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).toContain("frame-src 'none'");
    expect(policy).toContain("form-action 'none'");
    expect(policy).toContain("img-src data: blob:");
    expect(policy).toContain("frame-ancestors 'self'");
    expect(policy).toMatch(/sandbox allow-scripts$/);
    expect(policy).not.toContain("allow-same-origin");
    expect(policy).not.toContain("'self' 'unsafe");
    expect(policy).not.toContain("https:");
  });

  it("serves a page that cannot be cached or sniffed", async () => {
    const response = liveViewFramePage();
    expect(response.headers.get("content-security-policy")).toBe(liveViewFramePolicy());
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await response.text();
    expect(html).toContain('<div id="polen-live"></div>');
    expect(html.match(/<script/g)).toHaveLength(1);
  });

  it("has a runtime that parses, renders once and talks only to its parent", () => {
    expect(() => new Function(liveViewFrameRuntime)).not.toThrow();
    expect(liveViewFrameRuntime).toContain("if (event.source !== parent) return;");
    expect(liveViewFrameRuntime).toContain('data.type !== "polen:live:render" || phase !== "waiting"');
    expect(liveViewFrameRuntime).toContain("writable: false, configurable: false");
    expect(liveViewFrameRuntime).toContain("navigator.userActivation && !navigator.userActivation.isActive");
  });

  it("builds a standalone page whose calls to the chat bridge do nothing", () => {
    const html = liveViewPageHtml({
      title: "Northwind <sales>",
      html: "<script>window.polen.setState('a'); polen?.ask('b'); const t = polen['table'];</script>",
      table: { columns: ["Region"], rows: [["</script><script>alert(1)</script>"]] },
      locale: "en",
    });
    expect(html).toContain("<title>Northwind &lt;sales&gt;</title>");
    expect(html).toContain("__polenLiveView.setState('a')");
    expect(html).toContain("__polenLiveView?.ask('b')");
    expect(html).toContain("__polenLiveView['table']");
    expect(html).not.toContain("</script><script>alert(1)");
  });
});
