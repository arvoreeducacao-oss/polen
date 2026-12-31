import { z } from "zod";

export const showLiveViewToolName = "show_live_view";

export const liveViewLimits = {
  htmlChars: 120_000,
  title: 120,
  source: 80,
  columns: 24,
  rows: 500,
  cellChars: 500,
  label: 160,
  stateChars: 4_000,
  askChars: 2_000,
  minHeight: 48,
  maxHeight: 1_600,
} as const;

export const liveViewReadyTimeoutMs = 10_000;

export const LiveViewCell = z.union([
  z.string().max(liveViewLimits.cellChars),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);
export type LiveViewCell = z.infer<typeof LiveViewCell>;

export const LiveViewTable = z
  .object({
    columns: z.array(z.string().trim().min(1).max(80)).min(1).max(liveViewLimits.columns),
    rows: z.array(z.array(LiveViewCell).max(liveViewLimits.columns)).max(liveViewLimits.rows),
  })
  .strict();
export type LiveViewTable = z.infer<typeof LiveViewTable>;

export const LiveViewStatus = z.enum(["building", "ready", "dropped"]);
export type LiveViewStatus = z.infer<typeof LiveViewStatus>;

export const LiveViewPart = z
  .object({
    type: z.literal("live_view"),
    id: z.string().min(1).max(100),
    status: LiveViewStatus,
    title: z.string().max(liveViewLimits.title),
    html: z.string().max(liveViewLimits.htmlChars),
    table: LiveViewTable.nullable(),
    source: z.string().max(liveViewLimits.source).nullable(),
    sheetArtifactId: z.string().max(100).nullish(),
    pageArtifactId: z.string().max(100).nullish(),
  })
  .strict();
export type LiveViewPart = z.infer<typeof LiveViewPart>;

export const ShowLiveViewInput = z.object({
  title: z.string().trim().min(1).max(liveViewLimits.title),
  html: z.string().trim().min(1).max(liveViewLimits.htmlChars),
  table: LiveViewTable.optional(),
  source: z.string().trim().min(1).max(liveViewLimits.source).optional(),
});
export type ShowLiveViewInput = z.infer<typeof ShowLiveViewInput>;

const fitsStateLimit = (value: unknown) => JSON.stringify(value ?? null).length <= liveViewLimits.stateChars;

export const LiveViewStateValue = z
  .record(z.string().max(80), z.unknown())
  .refine(fitsStateLimit, { message: "The state is too big." });

export const LiveViewState = z
  .object({
    messageId: z.string().min(1).max(100),
    viewId: z.string().min(1).max(100),
    label: z.string().trim().min(1).max(liveViewLimits.label),
    state: LiveViewStateValue.optional(),
  })
  .strict();
export type LiveViewState = z.infer<typeof LiveViewState>;

export const LiveViewStatePart = LiveViewState.extend({
  type: z.literal("live_view_state"),
  title: z.string().max(liveViewLimits.title),
}).strict();
export type LiveViewStatePart = z.infer<typeof LiveViewStatePart>;

const FrameHeight = z.number().finite().min(0).max(100_000);

export const LiveViewFrameEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("polen:live:loaded") }).strict(),
  z.object({ type: z.literal("polen:live:ready"), height: FrameHeight }).strict(),
  z.object({ type: z.literal("polen:live:size"), height: FrameHeight }).strict(),
  z
    .object({
      type: z.literal("polen:live:state"),
      label: z.string().trim().min(1).max(liveViewLimits.label),
      state: LiveViewStateValue.nullable(),
    })
    .strict(),
  z.object({ type: z.literal("polen:live:ask"), text: z.string().trim().min(1).max(liveViewLimits.askChars) }).strict(),
  z.object({ type: z.literal("polen:live:error"), message: z.string().max(2_000) }).strict(),
]);
export type LiveViewFrameEvent = z.infer<typeof LiveViewFrameEvent>;

export type LiveViewFrameFont = { family: string; weight: string; style: string; data: ArrayBuffer };

export type LiveViewRenderMessage = {
  type: "polen:live:render";
  html: string;
  table: LiveViewTable | null;
  theme: "light" | "dark";
  variables: Record<string, string>;
  fonts: LiveViewFrameFont[];
  locale: string;
};

export type LiveViewThemeMessage = {
  type: "polen:live:theme";
  theme: "light" | "dark";
  variables: Record<string, string>;
};

export const LiveViewArtifactShape = z.enum(["sheet", "page"]);
export type LiveViewArtifactShape = z.infer<typeof LiveViewArtifactShape>;

export const LiveViewArtifactBody = z.object({ shape: LiveViewArtifactShape }).strict();

export const LiveViewArtifactResult = z.object({ artifactId: z.string(), version: z.number().int().positive() });
export type LiveViewArtifactResult = z.infer<typeof LiveViewArtifactResult>;

export function liveViewTableText(table: LiveViewTable, maxRows = 40): string {
  const line = (cells: readonly LiveViewCell[]) =>
    cells.map((cell) => (cell === null ? "" : String(cell)).replaceAll("|", "/")).join(" | ");
  const shown = table.rows.slice(0, maxRows).map(line);
  const rest = table.rows.length - shown.length;
  return [line(table.columns), ...shown, ...(rest > 0 ? [`(${rest} more rows)`] : [])].join("\n");
}
