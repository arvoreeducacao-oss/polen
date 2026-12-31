import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BrowserDriver } from "./driver.ts";
import { startBrowserProxy } from "./proxy.ts";

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

async function argsGivenToChromium(): Promise<string[]> {
  const folder = mkdtempSync(join(tmpdir(), "polen-browser-args-"));
  folders.push(folder);
  const written = join(folder, "args.json");
  const executablePath = join(folder, "chromium");
  writeFileSync(
    executablePath,
    `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(written)}, JSON.stringify(process.argv.slice(2)));\n`,
  );
  chmodSync(executablePath, 0o755);
  const proxy = await startBrowserProxy({ allowPrivate: async () => false });
  const driver = new BrowserDriver({
    browsersPath: folder,
    executablePath,
    proxy,
    saveDownload: async (_conversationId, download) => download.name,
  });
  await driver.open("chat_1", "https://shop.example/").catch(() => undefined);
  await driver.shutdown();
  await proxy.close();
  return existsSync(written) ? (JSON.parse(readFileSync(written, "utf8")) as string[]) : [];
}

describe.skipIf(process.platform === "win32")("the switches the agent's browser starts with", () => {
  it("turns off the client hints frame, which hangs Google sites behind the proxy, and keeps what Playwright turns off", async () => {
    const prefix = "--disable-features=";
    const lists = (await argsGivenToChromium())
      .filter((argument) => argument.startsWith(prefix))
      .map((argument) => argument.slice(prefix.length).split(","));
    const [fromPlaywright, inEffect] = [lists[0], lists.at(-1)];
    expect(lists).toHaveLength(2);
    expect(inEffect).toContain("AcceptCHFrame");
    expect(inEffect).toEqual(expect.arrayContaining(fromPlaywright ?? []));
  });
});
