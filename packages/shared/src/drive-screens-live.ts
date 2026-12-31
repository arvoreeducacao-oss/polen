import { z } from "zod";
import { PersonPicture } from "./org.ts";

export const screensLiveWaitMs = 8_000;
export const screensLiveHeartbeatMs = 15_000;
export const screensLiveStaleMs = 45_000;
export const screensAgentForgetMs = 30 * 60 * 1000;
export const maxScreensLiveAgents = 50;
export const screensToolsSessionPattern = /^[\w-]{4,40}$/;

const Finite = z.number();
const rounded = (places: number) => Finite.transform((value) => Math.round(value * places) / places);
const Word = (max: number) => z.string().regex(new RegExp(`^[\\w-]{1,${max}}$`));

export const ScreensLiveClient = z.string().regex(/^[\w-]{6,40}$/);
export type ScreensLiveClient = z.infer<typeof ScreensLiveClient>;

export const ScreensLiveCursor = z.object({
  screen: Word(80).optional().catch(undefined),
  version: z.number().int().positive().optional().catch(undefined),
  rx: rounded(1000).optional().catch(undefined),
  ry: rounded(1000).optional().catch(undefined),
  x: rounded(1000).optional().catch(undefined),
  y: rounded(1000).optional().catch(undefined),
  looking: z.literal(true).optional().catch(undefined),
  hand: z.literal(true).optional().catch(undefined),
  five: ScreensLiveClient.optional().catch(undefined),
  page: Word(120).optional().catch(undefined),
});
export type ScreensLiveCursor = z.infer<typeof ScreensLiveCursor>;

export const ScreensLiveView = z
  .object({ cx: rounded(10), cy: rounded(10), w: rounded(10), h: rounded(10) })
  .refine((view) => view.w > 0 && view.h > 0);
export type ScreensLiveView = z.infer<typeof ScreensLiveView>;

export const ScreensLiveState = z.object({
  client: ScreensLiveClient,
  cursor: ScreensLiveCursor.nullable().optional().catch(null),
  view: ScreensLiveView.nullable().optional().catch(null),
  following: ScreensLiveClient.nullable().optional().catch(null),
});
export type ScreensLiveState = z.infer<typeof ScreensLiveState>;

export const ScreensLiveLeave = z.object({ client: ScreensLiveClient });

export const ScreensAgentAction = z.enum([
  "looking",
  "reading",
  "drawing",
  "checking",
  "linking",
  "arranging",
  "replying",
  "annotating",
  "inspecting",
  "searching",
  "learning",
  "asking",
  "approving",
  "archiving",
  "drew",
]);
export type ScreensAgentAction = z.infer<typeof ScreensAgentAction>;

export const ScreensAgentHandle = z.string().regex(/^[a-z][\w-]{0,39}$/);

export const ScreensAgentActivity = z.object({
  handle: ScreensAgentHandle,
  session: z.string().regex(screensToolsSessionPattern),
  action: ScreensAgentAction,
  screen: Word(120).optional(),
  proposal: Word(120).optional(),
  version: z.number().int().positive().optional(),
  name: z.string().max(120).optional(),
  el: z.string().min(1).max(120).optional(),
  section: Word(120).optional(),
  page: Word(120).optional(),
  boardX: z.number().int().optional(),
  boardY: z.number().int().optional(),
  variantOf: Word(120).optional(),
  after: Word(120).optional(),
  via: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,38}$/)
    .optional(),
  at: z.string(),
});
export type ScreensAgentActivity = z.infer<typeof ScreensAgentActivity>;

export const ScreensLivePerson = z.object({
  client: ScreensLiveClient,
  personId: z.string(),
  name: z.string(),
  login: z.string().optional(),
  picture: PersonPicture.optional(),
  cursor: ScreensLiveCursor.nullable(),
  view: ScreensLiveView.nullable(),
  following: ScreensLiveClient.nullable(),
  gone: z.boolean(),
});
export type ScreensLivePerson = z.infer<typeof ScreensLivePerson>;

export const ScreensLiveRead = z.object({
  seq: z.number().int().nonnegative(),
  people: z.array(ScreensLivePerson),
  present: z.array(ScreensLiveClient),
  agents: z.array(ScreensAgentActivity).nullable(),
});
export type ScreensLiveRead = z.infer<typeof ScreensLiveRead>;

export const ScreensLiveQuery = z.object({
  after: z.coerce.number().int().nonnegative().default(0),
  wait: z.enum(["0", "1"]).default("0"),
});
