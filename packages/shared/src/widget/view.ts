import { z } from "zod";
import { WidgetRecipe, widgetLimits } from "./recipe.ts";

const Text = z.string().max(widgetLimits.text);
const HttpsLink = z.url({ protocol: /^https$/ }).max(widgetLimits.link);
const Share = z.number().min(0).max(1);

export const WidgetViewRow = z
  .object({ lead: Text.nullable(), title: Text, detail: Text.nullable(), link: HttpsLink.nullable() })
  .strict();
export type WidgetViewRow = z.infer<typeof WidgetViewRow>;

export const WidgetViewButton = z.object({ label: Text, link: HttpsLink }).strict();
export type WidgetViewButton = z.infer<typeof WidgetViewButton>;

export const WidgetViewBar = z.object({ label: Text, value: Text, share: Share, marked: z.boolean() }).strict();
export type WidgetViewBar = z.infer<typeof WidgetViewBar>;

export const WidgetViewSlice = z.object({ label: Text, value: Text, share: Share }).strict();
export type WidgetViewSlice = z.infer<typeof WidgetViewSlice>;

export const WidgetViewPiece = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: Text, tone: z.enum(["strong", "plain", "muted"]) }).strict(),
  z.object({ type: z.literal("number"), value: Text, label: Text.nullable() }).strict(),
  z.object({ type: z.literal("progress"), share: Share }).strict(),
  z.object({ type: z.literal("ring"), share: Share, center: Text, label: Text.nullable() }).strict(),
  z.object({ type: z.literal("split"), slices: z.array(WidgetViewSlice).min(1).max(widgetLimits.slices) }).strict(),
  z.object({ type: z.literal("bars"), bars: z.array(WidgetViewBar).min(1).max(widgetLimits.bars) }).strict(),
  z
    .object({
      type: z.literal("next"),
      lead: Text.nullable(),
      title: Text,
      detail: Text.nullable(),
      button: WidgetViewButton.nullable(),
    })
    .strict(),
  z.object({ type: z.literal("list"), rows: z.array(WidgetViewRow).max(widgetLimits.rows) }).strict(),
  z.object({ type: z.literal("button"), label: Text, link: HttpsLink }).strict(),
]);
export type WidgetViewPiece = z.infer<typeof WidgetViewPiece>;

const Pieces = z.array(WidgetViewPiece).max(widgetLimits.pieces);

export const WidgetView = z
  .object({
    schemaVersion: z.literal(1),
    title: z.string().max(widgetLimits.title),
    note: Text.nullable(),
    link: HttpsLink.nullable(),
    readAt: z.iso.datetime(),
    faces: z.object({ small: Pieces, medium: Pieces, large: Pieces }).strict(),
  })
  .strict();
export type WidgetView = z.infer<typeof WidgetView>;

export const WidgetPart = z
  .object({
    type: z.literal("widget"),
    id: z.string().min(1).max(100),
    status: z.enum(["building", "ready", "dropped"]),
    title: z.string().max(widgetLimits.title),
    recipe: WidgetRecipe.nullable(),
    view: WidgetView.nullable(),
    source: z.string().max(80).nullable(),
    family: z.string().min(1).max(100).nullish(),
    forPhone: z.boolean().nullish(),
  })
  .strict();
export type WidgetPart = z.infer<typeof WidgetPart>;
