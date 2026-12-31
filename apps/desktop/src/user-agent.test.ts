import { describe, expect, it } from "vitest";
import { asciiUserAgent } from "./user-agent.ts";

const electronUserAgent =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Pólen/0.1.0 Chrome/140.0.7339.41 Electron/45.3.0 Safari/537.36";

describe("the desktop user agent", () => {
  it("names the app by its slug, so every request header stays ASCII", () => {
    const userAgent = asciiUserAgent(electronUserAgent, "Pólen", "polen");
    expect(userAgent).toBe(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) polen/0.1.0 Chrome/140.0.7339.41 Electron/45.3.0 Safari/537.36",
    );
    expect(userAgent).toMatch(/^[\x20-\x7e]+$/);
  });

  it("matches the product token Electron writes without spaces, and drops any other non-ASCII", () => {
    expect(asciiUserAgent("Mozilla/5.0 NorthwindAssistente/1.0 Chrome/140", "Northwind Assistente", "northwind")).toBe(
      "Mozilla/5.0 northwind/1.0 Chrome/140",
    );
    expect(asciiUserAgent("Mozilla/5.0 (Ünknown) Chrome/140", "Pólen", "polen")).toBe(
      "Mozilla/5.0 (nknown) Chrome/140",
    );
  });
});
