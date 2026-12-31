import { z } from "zod";

export const makeWidgetToolName = "make_widget";

export const widgetLimits = {
  title: 40,
  template: 160,
  path: 120,
  conditions: 6,
  words: 24,
  pieces: 6,
  rows: 8,
  bars: 7,
  slices: 5,
  inputChars: 4_000,
  text: 120,
  link: 2_000,
} as const;

const Template = z.string().trim().min(1).max(widgetLimits.template);
const Path = z.string().trim().min(1).max(widgetLimits.path);

export const WidgetSize = z.enum(["small", "medium", "large"]);
export type WidgetSize = z.infer<typeof WidgetSize>;
export const widgetSizes = WidgetSize.options;

const ConditionValue = z.union([z.string().max(widgetLimits.template), z.number().finite(), z.boolean()]);

export const WidgetCondition = z
  .object({
    field: Path,
    is: z.enum(["equal", "not_equal", "before", "after", "at_least", "at_most", "contains", "empty", "filled"]),
    value: z.union([ConditionValue, z.array(ConditionValue).min(1).max(20)]).optional(),
  })
  .strict();
export type WidgetCondition = z.infer<typeof WidgetCondition>;

export const WidgetReading = z
  .object({
    tool: z.string().trim().min(1).max(200),
    input: z
      .record(z.string().max(80), z.unknown())
      .refine((input) => JSON.stringify(input).length <= widgetLimits.inputChars, {
        message: "The tool input is too long.",
      })
      .default({}),
    items: Path.optional(),
    where: z.array(WidgetCondition).max(widgetLimits.conditions).default([]),
    sort: z
      .object({ by: Path, order: z.enum(["asc", "desc"]).default("asc") })
      .strict()
      .optional(),
  })
  .strict();
export type WidgetReading = z.infer<typeof WidgetReading>;

const LinkButton = z.object({ label: Template, link: Template }).strict();

export const WidgetPieceRecipe = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("text"),
      text: Template,
      tone: z.enum(["strong", "plain", "muted"]).default("plain"),
    })
    .strict(),
  z.object({ type: z.literal("number"), value: Template, label: Template.optional() }).strict(),
  z.object({ type: z.literal("progress"), value: Template, total: Template }).strict(),
  z.object({ type: z.literal("ring"), value: Template, total: Template, label: Template.optional() }).strict(),
  z.object({ type: z.literal("split"), by: Path, sum: Path.optional(), rest: Template }).strict(),
  z
    .object({
      type: z.literal("bars"),
      label: Template,
      value: Template,
      mark: z.enum(["first", "last", "highest", "none"]).default("none"),
    })
    .strict(),
  z
    .object({
      type: z.literal("bars_by_date"),
      date: Path,
      unit: z.enum(["day", "week", "month"]).default("day"),
      last: z.number().int().min(2).max(widgetLimits.bars).default(5),
      sum: Path.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("next"),
      lead: Template.optional(),
      title: Template,
      detail: Template.optional(),
      button: LinkButton.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("list"),
      lead: Template.optional(),
      title: Template,
      detail: Template.optional(),
      link: Template.optional(),
    })
    .strict(),
  z.object({ type: z.literal("button"), label: Template, link: Template }).strict(),
]);
export type WidgetPieceRecipe = z.infer<typeof WidgetPieceRecipe>;

const Face = z.array(WidgetPieceRecipe).min(1).max(widgetLimits.pieces);

export const WidgetRecipe = z
  .object({
    schemaVersion: z.literal(1),
    title: z.string().trim().min(1).max(widgetLimits.title),
    note: Template.optional(),
    link: Template.optional(),
    reading: WidgetReading,
    words: z
      .record(z.string().max(80), z.string().max(80))
      .refine((words) => Object.keys(words).length <= widgetLimits.words, { message: "Too many words." })
      .default({}),
    faces: z.object({ small: Face, medium: Face, large: Face }).strict(),
    whenEmpty: z.object({ title: Template, detail: Template.optional() }).strict().optional(),
  })
  .strict();
export type WidgetRecipe = z.infer<typeof WidgetRecipe>;
