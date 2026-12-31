import { describe, expect, it } from "vitest";
import { bridgeToolName, bridgeToolPrefix, isBridgeTool } from "./bridge-tools.ts";

describe("bridge tool names", () => {
  it("uses the Pólen server name for new tools", () => {
    expect(bridgeToolPrefix).toBe("mcp__polen__");
  });

  it("strips either prefix and leaves other tools alone", () => {
    expect(bridgeToolName("mcp__polen__edit_document")).toBe("edit_document");
    expect(bridgeToolName("mcp__moss__edit_document")).toBe("edit_document");
    expect(bridgeToolName("Bash")).toBe("Bash");
  });

  it("recognises bridge tools under either prefix", () => {
    expect(isBridgeTool("mcp__polen__bash")).toBe(true);
    expect(isBridgeTool("mcp__moss__bash")).toBe(true);
    expect(isBridgeTool("mcp__other__bash")).toBe(false);
  });
});
