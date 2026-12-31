import "../packages/shared/src/legacy-environment.ts";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const enginePort = process.env.POLEN_PORT ?? "4310";
const webPort = process.env.POLEN_WEB_PORT ?? "5173";
const webOrigin = `http://127.0.0.1:${webPort}`;

const engine = spawn(process.execPath, ["src/main.ts"], {
  cwd: join(root, "apps/engine"),
  env: { ...process.env, POLEN_PORT: enginePort, POLEN_DEV_ORIGINS: webOrigin },
  stdio: ["ignore", "pipe", "inherit"],
});

engine.stdout.on("data", (chunk) => {
  const text = chunk.toString("utf8").replaceAll(`http://127.0.0.1:${enginePort}`, webOrigin);
  process.stdout.write(text);
});

const web = spawn("pnpm", ["--filter", "@polen/web", "exec", "vite", "--logLevel", "warn"], {
  cwd: root,
  env: { ...process.env, POLEN_ENGINE_URL: `http://127.0.0.1:${enginePort}`, POLEN_WEB_PORT: webPort },
  stdio: "inherit",
  shell: process.platform === "win32",
});

const stop = () => {
  engine.kill("SIGTERM");
  web.kill("SIGTERM");
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
engine.on("exit", stop);
web.on("exit", stop);
