import { describe, expect, it } from "vitest";
import { opensTheShell } from "./boot-queries.ts";

describe("opensTheShell", () => {
  it("starts the shell's data on app pages", () => {
    expect(opensTheShell("/")).toBe(true);
    expect(opensTheShell("/c/conv-1")).toBe(true);
    expect(opensTheShell("/files")).toBe(true);
    expect(opensTheShell("/quickly")).toBe(true);
  });

  it("leaves standalone windows alone", () => {
    expect(opensTheShell("/quick")).toBe(false);
    expect(opensTheShell("/unreachable")).toBe(false);
    expect(opensTheShell("/this-mac/start")).toBe(false);
    expect(opensTheShell("/this-computer/question")).toBe(false);
    expect(opensTheShell("/apps/app-1")).toBe(false);
  });
});
