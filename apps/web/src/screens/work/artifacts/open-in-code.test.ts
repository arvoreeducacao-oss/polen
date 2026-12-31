import { describe, expect, it } from "vitest";
import { sessionProblemKey } from "./open-in-code.ts";

describe("sessionProblemKey", () => {
  it("uses the code area's message for a known error", () => {
    expect(sessionProblemKey("engine_unsupported")).toBe("code.error.engine_unsupported");
    expect(sessionProblemKey("local_only")).toBe("code.error.local_only");
  });

  it("falls back to a general message for anything else", () => {
    expect(sessionProblemKey("teapot")).toBe("work.artifact.sessionFailedHelp");
  });
});
