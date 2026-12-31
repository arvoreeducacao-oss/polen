import { describe, expect, it } from "vitest";
import { openDatabase } from "../../../db/client.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import { SecretVault, vaultKeyName } from "./vault.ts";

const value = "nw_live_7f3a9c21e5b84d06";

async function setup(times: string[] = []) {
  const { db, client } = await openDatabase({ memory: true });
  const keys = new MemoryKeyStore();
  let tick = 0;
  const now = () => times[Math.min(tick++, times.length - 1)] ?? "2026-12-07T12:00:00.000Z";
  const vault = await SecretVault.open({ db, keys, now });
  return { db, client, keys, vault, now };
}

describe("SecretVault", () => {
  it("keeps the value in the key store and only the name, label and dates in the database", async () => {
    const { client, keys, vault } = await setup();

    const saved = await vault.save({
      name: "NORTHWIND_CRM_KEY",
      value,
      label: "Northwind CRM API key",
      origin: "asked",
    });

    expect(saved).toEqual({
      name: "NORTHWIND_CRM_KEY",
      label: "Northwind CRM API key",
      origin: "asked",
      createdAt: "2026-12-07T12:00:00.000Z",
      updatedAt: "2026-12-07T12:00:00.000Z",
      lastUsedAt: null,
    });
    expect(keys.get(vaultKeyName("NORTHWIND_CRM_KEY"))).toBe(value);
    const rows = await client.execute("SELECT * FROM vault_secrets");
    expect(JSON.stringify(rows.rows)).not.toContain(value);
    expect(JSON.stringify(vault.list())).not.toContain(value);
  });

  it("reads what was saved after the engine starts again", async () => {
    const { db, keys, vault } = await setup();
    await vault.save({ name: "GITHUB_TOKEN", value, label: "GitHub token", origin: "asked" });

    const again = await SecretVault.open({ db, keys });

    expect(again.names()).toEqual(["GITHUB_TOKEN"]);
    expect(again.value("GITHUB_TOKEN")).toBe(value);
  });

  it("replaces only a key it holds and keeps its label and origin", async () => {
    const { vault } = await setup(["2026-12-06T10:00:00.000Z", "2026-12-07T09:00:00.000Z"]);
    await vault.save({ name: "OPENAI_API_KEY", value, label: "OpenAI key", origin: "pasted" });

    const replaced = await vault.replace("OPENAI_API_KEY", "sk-new-value-0001");

    expect(replaced).toMatchObject({
      label: "OpenAI key",
      origin: "pasted",
      createdAt: "2026-12-06T10:00:00.000Z",
      updatedAt: "2026-12-07T09:00:00.000Z",
    });
    expect(vault.value("OPENAI_API_KEY")).toBe("sk-new-value-0001");
    expect(await vault.replace("MISSING_KEY", "anything")).toBeNull();
  });

  it("deletes the value and the row", async () => {
    const { keys, vault } = await setup();
    await vault.save({ name: "NORTHWIND_CRM_KEY", value, label: "Northwind CRM API key", origin: "asked" });

    expect(await vault.remove("NORTHWIND_CRM_KEY")).toBe(true);

    expect(vault.list()).toEqual([]);
    expect(keys.get(vaultKeyName("NORTHWIND_CRM_KEY"))).toBeNull();
    expect(await vault.remove("NORTHWIND_CRM_KEY")).toBe(false);
  });

  it("refuses a name that is not an environment variable name", async () => {
    const { vault } = await setup();
    await expect(vault.save({ name: "bad name", value, label: "Bad", origin: "asked" })).rejects.toThrow();
  });

  it("gives commands every key by name and marks as used the ones the command names", async () => {
    const { vault } = await setup(["2026-12-07T12:00:00.000Z", "2026-12-07T12:00:00.000Z", "2026-12-07T12:05:00.000Z"]);
    await vault.save({ name: "NORTHWIND_CRM_KEY", value, label: "Northwind CRM API key", origin: "asked" });
    await vault.save({ name: "GITHUB_TOKEN", value: "ghp_example_0000000000", label: "GitHub token", origin: "asked" });

    const env = vault.environment('curl -H "Authorization: Bearer $NORTHWIND_CRM_KEY" https://crm.northwind.test');
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(env).toEqual({ NORTHWIND_CRM_KEY: value, GITHUB_TOKEN: "ghp_example_0000000000" });
    const listed = Object.fromEntries(vault.list().map((secret) => [secret.name, secret.lastUsedAt]));
    expect(listed).toEqual({ NORTHWIND_CRM_KEY: "2026-12-07T12:05:00.000Z", GITHUB_TOKEN: null });
  });

  it("fills a connector setting written as a reference to a key", async () => {
    const { vault } = await setup();
    await vault.save({ name: "NORTHWIND_CRM_KEY", value, label: "Northwind CRM API key", origin: "asked" });

    expect(vault.resolveReference("${NORTHWIND_CRM_KEY}")).toBe(value);
    expect(vault.resolveReference("${UNKNOWN_KEY}")).toBe("${UNKNOWN_KEY}");
    expect(vault.resolveReference("plain-value")).toBe("plain-value");
  });

  it("hides every key value in a text, also when it is URL encoded, and counts them", async () => {
    const { vault } = await setup();
    await vault.save({ name: "NORTHWIND_CRM_KEY", value, label: "Northwind CRM API key", origin: "asked" });
    await vault.save({ name: "DB_PASSWORD", value: "p@ss/word 42", label: "Database password", origin: "asked" });

    const hidden = vault.hide(
      `token=${value}\nurl=postgres://app:${encodeURIComponent("p@ss/word 42")}@db.northwind.test/crm\nagain ${value}`,
    );

    expect(hidden).toEqual({
      text: "token=[hidden secret NORTHWIND_CRM_KEY]\nurl=postgres://app:[hidden secret DB_PASSWORD]@db.northwind.test/crm\nagain [hidden secret NORTHWIND_CRM_KEY]",
      hidden: 3,
    });
  });

  it("leaves very short values alone so ordinary words are not hidden", async () => {
    const { vault } = await setup();
    await vault.save({ name: "SHORT_PIN", value: "1234", label: "PIN", origin: "asked" });

    expect(vault.hide("order 1234 shipped")).toEqual({ text: "order 1234 shipped", hidden: 0 });
  });
});
