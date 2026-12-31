import { chmodSync, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { IPty } from "node-pty";

export type PtyModule = { spawn: (file: string, args: string[], options: Record<string, unknown>) => IPty };

let loading: Promise<PtyModule | null> | null = null;

function makeHelperExecutable(): void {
  try {
    const require = createRequire(import.meta.url);
    const root = dirname(require.resolve("node-pty/package.json"));
    for (const candidate of [
      join(root, "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper"),
      join(root, "build", "Release", "spawn-helper"),
    ]) {
      if (!existsSync(candidate)) continue;
      const mode = statSync(candidate).mode;
      if ((mode & 0o111) === 0) chmodSync(candidate, mode | 0o755);
    }
  } catch {
    return;
  }
}

export function loadPty(): Promise<PtyModule | null> {
  loading ??= (async () => {
    try {
      const name = "node-pty";
      const loaded = (await import(name)) as Partial<PtyModule> & { default?: PtyModule };
      const module = typeof loaded.spawn === "function" ? (loaded as PtyModule) : (loaded.default ?? null);
      if (module) makeHelperExecutable();
      return module;
    } catch {
      return null;
    }
  })();
  return loading;
}
