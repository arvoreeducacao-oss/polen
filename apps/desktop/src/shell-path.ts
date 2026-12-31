import { execFile } from "node:child_process";

const marker = "__POLEN_PATH__";

export function loginShellPath(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  if (process.platform === "win32") return Promise.resolve(null);
  const shell = env.SHELL || "/bin/zsh";
  return new Promise((resolve) => {
    execFile(
      shell,
      ["-ilc", `printf '${marker}%s${marker}' "$PATH"`],
      { timeout: 8000, env: { ...env, TERM: "dumb" } },
      (error, stdout) => {
        if (error) return resolve(null);
        const match = stdout.match(new RegExp(`${marker}(.*)${marker}`));
        resolve(match?.[1] ? match[1] : null);
      },
    );
  });
}

export function mergePaths(...lists: (string | null | undefined)[]): string {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const list of lists) {
    for (const entry of (list ?? "").split(process.platform === "win32" ? ";" : ":")) {
      if (entry && !seen.has(entry)) {
        seen.add(entry);
        result.push(entry);
      }
    }
  }
  return result.join(process.platform === "win32" ? ";" : ":");
}
