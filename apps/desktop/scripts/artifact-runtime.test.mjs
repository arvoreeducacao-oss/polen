import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { artifactRuntimeFiles, stageArtifactRuntime } from "./artifact-runtime.mjs";

const folders = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("artifact preview runtime in the desktop stage", () => {
  it("copies the files the preview reads into the app's own runtime folder", () => {
    const stage = realpathSync(mkdtempSync(join(tmpdir(), "polen-stage-")));
    folders.push(stage);
    const runtime = join(stage, "artifact-runtime");
    expect(stageArtifactRuntime(runtime)).toEqual(["react", "react-dom", "scheduler", "mermaid"]);
    for (const [name, files] of Object.entries(artifactRuntimeFiles)) {
      for (const file of files) expect(existsSync(join(runtime, name, file)), `${name}/${file}`).toBe(true);
    }
    expect(existsSync(join(stage, "node_modules"))).toBe(false);
  });
});
