import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stripAnsi, type PlanLogin, type PlanLoginProvider } from "@polen/shared";
import { loadPty } from "../areas/code/terminals.ts";
import { PlanLoginError, PlanLoginService, findLoginLink } from "./plan-login.ts";

const ptyReady = (await loadPty()) !== null;
const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const fakeClaude = `
const fs = require("node:fs");
const path = require("node:path");
process.stdout.write("Opening browser to sign in\\r\\nIf the browser didn't open, visit:\\r\\n");
process.stdout.write("https://evil.example.com/oauth/authorize?x=1\\r\\n");
process.stdout.write("https://claude.ai/oauth/authorize?code=true&client_id=northwind\\r\\nPaste code here if prompted > ");
process.stdin.setEncoding("utf8");
process.stdin.once("data", (line) => {
  if (line.trim() === "good#code") {
    fs.mkdirSync(path.join(process.env.HOME, ".claude"), { recursive: true });
    fs.writeFileSync(path.join(process.env.HOME, ".claude", ".credentials.json"), "{}");
    process.stdout.write("\\r\\nLogin successful.\\r\\n");
    setTimeout(() => process.exit(0), 100);
  } else {
    process.stdout.write("\\r\\nOAuth error: Invalid code\\r\\n");
    setTimeout(() => process.exit(1), 100);
  }
});
`;

const fakeCodex = `
const fs = require("node:fs");
const path = require("node:path");
process.stdout.write("1. Open this link in your browser and sign in to your account\\r\\n   https://auth.openai.com/codex/device\\r\\n");
setTimeout(() => {
  process.stdout.write("2. Enter this one-time code (expires in 15 minutes)\\r\\n   NWND-12345\\r\\n");
  setTimeout(() => {
    fs.mkdirSync(path.join(process.env.HOME, ".codex"), { recursive: true });
    fs.writeFileSync(path.join(process.env.HOME, ".codex", "auth.json"), "{}");
    process.exit(0);
  }, 300);
}, 200);
`;

const fakeGemini = `
const fs = require("node:fs");
const path = require("node:path");
if (process.env.NO_BROWSER !== "true") process.exit(3);
process.stdout.write("Please visit the following URL to authorize the application:\\r\\n\\r\\nhttps://accounts.google.com/o/oauth2/v2/auth?client_id=northwind\\r\\n\\r\\nEnter the authorization code: ");
process.stdin.setEncoding("utf8");
process.stdin.once("data", () => {
  fs.writeFileSync(path.join(process.env.HOME, ".gemini", "oauth_creds.json"), "{}");
  process.stdout.write("\\r\\nWelcome to Gemini\\r\\n");
  setInterval(() => undefined, 1000);
});
`;

const silent = `setInterval(() => undefined, 1000);`;

function setup(
  programs: Partial<Record<"claude" | "codex" | "gemini", string>>,
  options: { linkTimeoutMs?: number } = {},
) {
  const root = mkdtempSync(join(tmpdir(), "polen-login-"));
  const bin = join(root, "bin");
  const home = join(root, "home");
  mkdirSync(bin);
  mkdirSync(home);
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, source] of Object.entries(programs)) {
    const file = join(bin, name);
    writeFileSync(file, `#!${process.execPath}\n${source}`);
    chmodSync(file, 0o755);
  }
  const saved: Record<PlanLoginProvider, string> = {
    claude_code: join(home, ".claude", ".credentials.json"),
    codex: join(home, ".codex", "auth.json"),
    gemini_cli: join(home, ".gemini", "oauth_creds.json"),
  };
  const signedIn: PlanLoginProvider[] = [];
  const service = new PlanLoginService({
    env: () => ({ PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: home }),
    folder: join(root, "sign-in"),
    verify: async (provider) => ({
      signedIn: existsSync(saved[provider]),
      account: existsSync(saved[provider]) ? "ada@northwind.example.com" : null,
    }),
    onSignedIn: async (provider) => {
      signedIn.push(provider);
    },
    linkTimeoutMs: options.linkTimeoutMs ?? 10_000,
    settleMs: 50,
  });
  cleanups.push(() => service.close());
  return { service, home, signedIn };
}

async function until(read: () => PlanLogin, done: (login: PlanLogin) => boolean): Promise<PlanLogin> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const login = read();
    if (done(login)) return login;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`login stuck at ${read().status}`);
}

describe("signing in to a plan from the browser", () => {
  it("finds only links on the provider's own hosts", () => {
    const screen = "go to https://claude.ai.evil.example.com/x or https://claude.ai/oauth/authorize?code=true).";
    expect(findLoginLink(screen, ["claude.ai"])).toBe("https://claude.ai/oauth/authorize?code=true");
    expect(findLoginLink("https://evil.example.com/claude.ai", ["claude.ai"])).toBeNull();
  });

  it("reads the link out of a terminal hyperlink without its escape codes", () => {
    const escape = String.fromCharCode(27);
    const bell = String.fromCharCode(7);
    const link = "https://claude.com/cai/oauth/authorize?code=true&scope=org%3Acreate_api_key+user%3Aprofile&state=abc";
    const screen = `Browser didn't open? Use the url below to sign in:\r\n\r\n${escape}]8;;${link}${bell}${link}${escape}]8;;${bell}\r\n\r\nPaste code here if prompted > `;
    expect(stripAnsi(screen)).not.toContain(escape);
    expect(findLoginLink(stripAnsi(screen), ["claude.com"])).toBe(link);
    expect(findLoginLink(screen, ["claude.com"])).toBe(link);
  });

  it.skipIf(!ptyReady)("shows the Claude link, takes the pasted code and checks the login", async () => {
    const { service, signedIn } = setup({ claude: fakeClaude });
    await service.start("claude_code");
    const waiting = await until(
      () => service.state("claude_code"),
      (login) => login.status === "waiting",
    );
    expect(waiting).toEqual({
      provider: "claude_code",
      status: "waiting",
      url: "https://claude.ai/oauth/authorize?code=true&client_id=northwind",
      code: null,
      needsCode: true,
      expiresAt: expect.any(String),
    });
    expect(JSON.stringify(waiting)).not.toContain("Paste code");
    expect(service.signingIn()).toBe(true);
    service.submitCode("claude_code", "good#code");
    const done = await until(
      () => service.state("claude_code"),
      (login) => login.status === "done",
    );
    expect(done).toEqual({ provider: "claude_code", status: "done", account: "ada@northwind.example.com" });
    expect(signedIn).toEqual(["claude_code"]);
  });

  it.skipIf(!ptyReady)("reports a code Claude refuses", async () => {
    const { service } = setup({ claude: fakeClaude });
    await service.start("claude_code");
    await until(
      () => service.state("claude_code"),
      (login) => login.status === "waiting",
    );
    service.submitCode("claude_code", "wrong");
    expect(
      await until(
        () => service.state("claude_code"),
        (login) => login.status === "failed",
      ),
    ).toEqual({ provider: "claude_code", status: "failed", reason: "rejected" });
  });

  it.skipIf(!ptyReady)("shows the Codex device link and code and finishes on its own", async () => {
    const { service } = setup({ codex: fakeCodex });
    await service.start("codex");
    const waiting = await until(
      () => service.state("codex"),
      (login) => login.status === "waiting",
    );
    expect(waiting).toMatchObject({
      url: "https://auth.openai.com/codex/device",
      code: "NWND-12345",
      needsCode: false,
    });
    expect(() => service.submitCode("codex", "anything")).toThrow(PlanLoginError);
    expect(
      await until(
        () => service.state("codex"),
        (login) => login.status === "done",
      ),
    ).toMatchObject({ status: "done" });
  });

  it.skipIf(!ptyReady)("chooses Google sign-in for Gemini and stops once the login is saved", async () => {
    const { service, home } = setup({ gemini: fakeGemini });
    await service.start("gemini_cli");
    const settings = JSON.parse(readFileSync(join(home, ".gemini", "settings.json"), "utf8")) as unknown;
    expect(settings).toEqual({ security: { auth: { selectedType: "oauth-personal" } } });
    await until(
      () => service.state("gemini_cli"),
      (login) => login.status === "waiting",
    );
    service.submitCode("gemini_cli", "4/northwind-code");
    expect(
      await until(
        () => service.state("gemini_cli"),
        (login) => login.status === "done",
      ),
    ).toMatchObject({ status: "done" });
  });

  it.skipIf(!ptyReady)("gives up when no link shows up", async () => {
    const { service } = setup({ claude: silent }, { linkTimeoutMs: 300 });
    await service.start("claude_code");
    expect(
      await until(
        () => service.state("claude_code"),
        (login) => login.status === "failed",
      ),
    ).toEqual({ provider: "claude_code", status: "failed", reason: "no_link" });
  });

  it("says when the CLI is not installed and can be cancelled", async () => {
    const { service } = setup({});
    expect(await service.start("codex")).toEqual({ provider: "codex", status: "failed", reason: "cli_missing" });
    expect(service.cancel("codex")).toEqual({ provider: "codex", status: "idle" });
    expect(service.list().map((login) => login.status)).toEqual(["idle", "idle", "idle"]);
  });
});
