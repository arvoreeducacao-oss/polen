import { z } from "zod";

export const slotPathPrefix = "/slot/";
export const slotStatePath = "/slot/state";
export const slotTakeOverPath = "/slot/take-over";
export const slotYieldPath = "/slot/yield";
export const slotSettledPath = "/slot/settled";
export const slotResumePath = "/slot/resume";

export const workbenchOutdated = "workbench_outdated";

export const SlotName = z.enum(["a", "b"]);
export type SlotName = z.infer<typeof SlotName>;

export const SlotPhase = z.enum(["starting", "relaying", "waiting", "taking", "active", "yielding", "yielded"]);
export type SlotPhase = z.infer<typeof SlotPhase>;

export const SlotState = z.object({
  slot: SlotName,
  phase: SlotPhase,
  owner: SlotName,
  waitingFor: z.array(z.string().max(64)).max(20),
  failure: z.string().max(200).nullable(),
  startedAt: z.iso.datetime(),
  since: z.iso.datetime(),
});
export type SlotState = z.infer<typeof SlotState>;

export const SlotYield = z.object({ yielded: z.boolean(), busy: z.array(z.string().max(64)).max(20) });
export type SlotYield = z.infer<typeof SlotYield>;

export const SlotLedger = z.object({ owner: SlotName });
export type SlotLedger = z.infer<typeof SlotLedger>;

export function otherSlot(slot: SlotName): SlotName {
  return slot === "a" ? "b" : "a";
}
