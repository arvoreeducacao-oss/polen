import { z } from "zod";
import { OrgInstant } from "./org.ts";

export const workloadIdentityTokenSeconds = 900;
export const workloadIdentityDirectory = "/var/run/polen/identity";
export const workbenchRunDirectory = "/run/polen-workbench";
export const workbenchSocketPath = `${workbenchRunDirectory}/workbench.sock`;
export const workloadIdentityTokensPath = "/engine/identity-tokens";
export const maxWorkloadIdentityAudiences = 8;

export const WorkloadIdentityAudience = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
export type WorkloadIdentityAudience = z.infer<typeof WorkloadIdentityAudience>;

const WorkloadIdentityAudiences = z
  .array(WorkloadIdentityAudience)
  .max(maxWorkloadIdentityAudiences)
  .refine((audiences) => new Set(audiences).size === audiences.length, { message: "repeated_audience" });

export const networkProfileLabel = "polen.dev/network-profile";
export const maxAgentDiskGi = 2000;

export const ComputerChoiceKey = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/);
export type ComputerChoiceKey = z.infer<typeof ComputerChoiceKey>;

export const AgentDiskGi = z.number().int().min(1).max(maxAgentDiskGi);

export const AgentComputerSpec = z
  .object({
    imageKey: ComputerChoiceKey.nullable(),
    diskGi: AgentDiskGi.nullable(),
    networkProfile: ComputerChoiceKey.nullable(),
  })
  .strict();
export type AgentComputerSpec = z.infer<typeof AgentComputerSpec>;

export const defaultAgentComputerSpec: AgentComputerSpec = { imageKey: null, diskGi: null, networkProfile: null };

export function isDefaultComputerSpec(spec: AgentComputerSpec): boolean {
  return spec.imageKey === null && spec.diskGi === null && spec.networkProfile === null;
}

export const AgentComputer = AgentComputerSpec.extend({
  identityAudiences: WorkloadIdentityAudiences,
});
export type AgentComputer = z.infer<typeof AgentComputer>;

export const AgentComputerChoices = z.object({
  images: z.array(ComputerChoiceKey),
  networkProfiles: z.array(ComputerChoiceKey),
  defaultDiskGi: AgentDiskGi.nullable(),
  maxDiskGi: AgentDiskGi,
});
export type AgentComputerChoices = z.infer<typeof AgentComputerChoices>;

export const AgentComputerAnswer = z.object({ computer: AgentComputer, choices: AgentComputerChoices });
export type AgentComputerAnswer = z.infer<typeof AgentComputerAnswer>;

export const PutAgentComputerBody = z
  .object({
    imageKey: ComputerChoiceKey.nullable().default(null),
    diskGi: AgentDiskGi.nullable().default(null),
    networkProfile: ComputerChoiceKey.nullable().default(null),
    identityAudiences: WorkloadIdentityAudiences,
  })
  .strict();
export type PutAgentComputerBody = z.infer<typeof PutAgentComputerBody>;

export const WorkloadIdentityToken = z.object({
  audience: WorkloadIdentityAudience,
  token: z
    .string()
    .min(1)
    .max(8192)
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/),
  expiresAt: OrgInstant,
});
export type WorkloadIdentityToken = z.infer<typeof WorkloadIdentityToken>;

export const WorkloadIdentityTokens = z.object({
  tokens: z.array(WorkloadIdentityToken).max(maxWorkloadIdentityAudiences),
});
export type WorkloadIdentityTokens = z.infer<typeof WorkloadIdentityTokens>;
