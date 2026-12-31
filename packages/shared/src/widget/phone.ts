import { z } from "zod";
import { WidgetRecipe, widgetLimits } from "./recipe.ts";
import { WidgetView } from "./view.ts";

export const myPhoneWidgetsPath = "/me/widgets";
export const maxPhoneWidgets = 12;
export const phoneWidgetReadMinutes = 15;

export const WidgetId = z.string().regex(/^[A-Za-z0-9_-]{4,100}$/);

const PhoneWidgetState = z.enum(["active", "stopped"]);
const PhoneWidgetProblem = z.enum(["no_access", "unavailable", "changed"]);
export type PhoneWidgetProblem = z.infer<typeof PhoneWidgetProblem>;

export const KeepPhoneWidgetBody = z
  .object({
    family: WidgetId,
    revision: WidgetId,
    connectorId: z.string().min(1).max(64),
    tool: z.string().min(1).max(200),
    recipe: WidgetRecipe,
    timeZone: z.string().min(1).max(64),
    locale: z.string().min(2).max(35),
  })
  .strict();
export type KeepPhoneWidgetBody = z.infer<typeof KeepPhoneWidgetBody>;

export const PhoneWidget = z.object({
  id: z.string(),
  family: z.string(),
  revision: z.string(),
  title: z.string(),
  state: PhoneWidgetState,
  problem: PhoneWidgetProblem.nullable(),
  readAt: z.iso.datetime().nullable(),
});
export type PhoneWidget = z.infer<typeof PhoneWidget>;

export const PhonePlatform = z.enum(["ios", "android"]);
export type PhonePlatform = z.infer<typeof PhonePlatform>;

export const MyPhoneWidgets = z.object({
  widgets: z.array(PhoneWidget),
  phones: z.array(PhonePlatform).nullable(),
  app: z.string().nullable(),
});
export type MyPhoneWidgets = z.infer<typeof MyPhoneWidgets>;

export const noPhoneWidgets: MyPhoneWidgets = { widgets: [], phones: null, app: null };

export const phoneWidgetsPath = "/api/widgets";

export const PutWidgetOnPhoneBody = z
  .object({ conversationId: WidgetId, messageId: WidgetId, widgetId: WidgetId })
  .strict();
export type PutWidgetOnPhoneBody = z.infer<typeof PutWidgetOnPhoneBody>;

export const WidgetBoxContent = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string(),
    title: z.string().max(widgetLimits.title),
    state: PhoneWidgetState,
    problem: PhoneWidgetProblem.nullable(),
    view: WidgetView.nullable(),
  })
  .strict();
export type WidgetBoxContent = z.infer<typeof WidgetBoxContent>;
