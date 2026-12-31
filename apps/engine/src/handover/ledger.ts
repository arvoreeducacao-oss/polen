import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SlotLedger, type SlotName } from "@polen/shared/handover";

export class SlotLedgerFile {
  private readonly folder: string;
  private readonly path: string;

  constructor(dataDir: string) {
    this.folder = dataDir;
    this.path = join(dataDir, "slot.json");
  }

  owner(): SlotName {
    try {
      return SlotLedger.parse(JSON.parse(readFileSync(this.path, "utf8"))).owner;
    } catch {
      return "a";
    }
  }

  write(owner: SlotName): void {
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    const draft = `${this.path}.${process.pid}.tmp`;
    writeFileSync(draft, JSON.stringify({ owner }), { mode: 0o600 });
    renameSync(draft, this.path);
  }
}
