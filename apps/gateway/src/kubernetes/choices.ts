import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import { AgentDiskGi, ComputerChoiceKey } from "@polen/shared";
import type { ComputerChoices } from "./computers.ts";

const ImageReference = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,511}$/);

const ComputerOptionsFile = z
  .object({
    agentImages: z.record(ComputerChoiceKey, ImageReference).default({}),
    networkProfiles: z.array(ComputerChoiceKey).default([]),
    maxDiskGi: AgentDiskGi.default(500),
  })
  .strict();

export class ComputerOptionsError extends Error {}

export function parseComputerChoices(text: string): ComputerChoices {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ComputerOptionsError("computer_options_not_json");
  }
  const parsed = ComputerOptionsFile.safeParse(value);
  if (!parsed.success) throw new ComputerOptionsError("computer_options_invalid");
  return {
    agentImages: new Map(Object.entries(parsed.data.agentImages)),
    networkProfiles: new Set(parsed.data.networkProfiles),
    maxDiskGi: parsed.data.maxDiskGi,
  };
}

export function readComputerChoices(path: string): ComputerChoices | undefined {
  return existsSync(path) ? parseComputerChoices(readFileSync(path, "utf8")) : undefined;
}
