import { describe, expect, it } from "vitest";
import { CommandGrantName } from "@polen/shared";
import { openDatabase } from "../../db/client.ts";
import { SettingsService } from "../../settings/service.ts";
import { commandGrants, grantNameFor } from "./command-grants.ts";

async function store() {
  const { db } = await openDatabase({ memory: true });
  return commandGrants({
    settings: new SettingsService(db),
    repository: { getConversation: async () => null },
  });
}

const multiline =
  "python3 scripts/report.py && python3 \nfrom docx import Document\nprint(len(Document('out.docx').paragraphs))";

describe("command grants", () => {
  it("keeps a plain scope as it is", () => {
    expect(grantNameFor("pip install")).toBe("pip install");
  });

  it("remembers always allow for a command that spans lines", async () => {
    const grants = await store();
    expect(await grants.has(multiline)).toBe(false);
    await grants.remember(multiline, multiline, "command", "conv_northwind");
    expect(await grants.has(multiline)).toBe(true);
    const [saved] = await grants.saved();
    expect(CommandGrantName.safeParse(saved?.grant).success).toBe(true);
  });

  it("remembers always allow for a command longer than the name limit", async () => {
    const grants = await store();
    const long = `python3 -c "${"x = 1; ".repeat(80)}"`;
    await grants.remember(long, long, "command", "conv_northwind");
    expect(await grants.has(long)).toBe(true);
  });

  it("does not let a different script reuse the grant", async () => {
    const grants = await store();
    await grants.remember(multiline, multiline, "command", "conv_northwind");
    expect(await grants.has(multiline.replace("paragraphs", "tables"))).toBe(false);
    expect(await grants.has(multiline.replace("\n", "\n  "))).toBe(false);
  });
});
