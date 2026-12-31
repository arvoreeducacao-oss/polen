import { z } from "zod";
import { ComputerName } from "@polen/identity";
import { AgentComputerSpec } from "@polen/shared";
import { JsonFolder } from "../json-folder.ts";

export const ComputerRecord = z.object({
  name: ComputerName,
  owner: z.object({
    email: z.string().min(3).max(320),
    sub: z.string().min(1).max(255).nullable(),
    name: z.string().max(200).nullable(),
  }),
  masterKey: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  lastActiveAt: z.string().nullable(),
  nextTaskAt: z.string().nullable(),
  spec: AgentComputerSpec.nullable().default(null),
});
export type ComputerRecord = z.infer<typeof ComputerRecord>;

export interface ComputerRecords {
  read(name: string): Promise<ComputerRecord | null>;
  write(record: ComputerRecord): Promise<void>;
  list(): Promise<ComputerRecord[]>;
}

export class FileComputerRecords implements ComputerRecords {
  private readonly files: JsonFolder;

  constructor(folder: string) {
    this.files = new JsonFolder(folder);
  }

  async read(name: string): Promise<ComputerRecord | null> {
    if (!ComputerName.safeParse(name).success) return null;
    const parsed = ComputerRecord.safeParse(await this.files.read(name));
    return parsed.success && parsed.data.name === name ? parsed.data : null;
  }

  async write(record: ComputerRecord): Promise<void> {
    const checked = ComputerRecord.parse(record);
    await this.files.serialize(checked.name, () => this.files.write(checked.name, checked));
  }

  async list(): Promise<ComputerRecord[]> {
    const records: ComputerRecord[] = [];
    for (const name of await this.files.names()) {
      const record = await this.read(name);
      if (record) records.push(record);
    }
    return records;
  }
}

export class MemoryComputerRecords implements ComputerRecords {
  private readonly records = new Map<string, ComputerRecord>();

  async read(name: string): Promise<ComputerRecord | null> {
    const record = this.records.get(name);
    return record ? structuredClone(record) : null;
  }

  async write(record: ComputerRecord): Promise<void> {
    const checked = ComputerRecord.parse(record);
    this.records.set(checked.name, structuredClone(checked));
  }

  async list(): Promise<ComputerRecord[]> {
    return [...this.records.values()].map((record) => structuredClone(record));
  }
}
