import { z } from "zod";

export const engineSocketVariable = "POLEN_ENGINE_SOCKET";

const Reasons = z.array(z.string().max(64)).max(20);

export const DoorMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("open"), resumed: z.boolean() }),
  z.object({ type: z.literal("busy") }),
  z.object({ type: z.literal("close_when_idle") }),
]);
export type DoorMessage = z.infer<typeof DoorMessage>;

export const EngineMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("loaded"), workbench: z.boolean() }),
  z.object({ type: z.literal("opened") }),
  z.object({ type: z.literal("open_failed") }),
  z.object({ type: z.literal("busy"), reasons: Reasons }),
  z.object({ type: z.literal("closing"), reasons: Reasons }),
]);
export type EngineMessage = z.infer<typeof EngineMessage>;
