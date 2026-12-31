import { z } from "zod";
import type { htmlDeckTransitions } from "./deck.ts";
import { htmlDeckHeight, htmlDeckLimits, htmlDeckWidth } from "./deck.ts";
import { designComponentIdPattern, designComponentSlotPattern } from "../design/components.ts";

export const htmlDeckFrameModes = ["slide", "present"] as const;
export type HtmlDeckFrameMode = (typeof htmlDeckFrameModes)[number];

export type HtmlDeckFrameFont = { family: string; weight: string; style: string; data: ArrayBuffer };

export const htmlDeckFrameSizeLimits = { min: 120, max: 8000 } as const;

export const HtmlDeckFrameSize = z.object({
  width: z.number().int().min(htmlDeckFrameSizeLimits.min).max(htmlDeckFrameSizeLimits.max),
  height: z.number().int().min(htmlDeckFrameSizeLimits.min).max(htmlDeckFrameSizeLimits.max),
});
export type HtmlDeckFrameSize = z.infer<typeof HtmlDeckFrameSize>;

export const htmlDeckFrameSlideSize: HtmlDeckFrameSize = { width: htmlDeckWidth, height: htmlDeckHeight };

export const htmlDeckLinkPattern = /^[A-Za-z0-9_-]{1,64}$/;

export const htmlDeckLayerLimit = 400;

export const htmlDeckStripLimit = 32;

export const htmlDeckInspectLimits = { tokens: 100, styles: 40, html: 20_000 } as const;

export const HtmlDeckFrameInspect = z.object({
  styles: z
    .record(z.string().max(40), z.string().max(300))
    .refine((styles) => Object.keys(styles).length <= htmlDeckInspectLimits.styles),
  tokens: z
    .array(z.object({ name: z.string().regex(/^--[A-Za-z0-9_-]{1,60}$/), color: z.string().max(80) }))
    .max(htmlDeckInspectLimits.tokens),
  html: z.string().max(htmlDeckInspectLimits.html),
});
export type HtmlDeckFrameInspect = z.infer<typeof HtmlDeckFrameInspect>;

export type HtmlDeckFramePlace = { draw: number; index: number; seconds: number; start: number };

export type HtmlDeckFrameDrawing = { source: string; places: readonly (HtmlDeckFramePlace | null)[] };

export type HtmlDeckFrameRender = {
  type: "polen:deck:render";
  css: string;
  slides: { html: string; height?: number }[];
  drawing?: HtmlDeckFrameDrawing;
  images: Record<string, Blob>;
  fonts: HtmlDeckFrameFont[];
  size?: HtmlDeckFrameSize;
};

export type HtmlDeckFrameTransition = {
  name: Exclude<(typeof htmlDeckTransitions)[number], "none">;
  direction: "forward" | "backward";
};

export type HtmlDeckFrameClock = { at: number; running: boolean; since: number };

export type HtmlDeckFrameShow = {
  type: "polen:deck:show";
  index: number;
  step: number;
  play: boolean;
  mode: HtmlDeckFrameMode;
  editable: boolean;
  badges: boolean;
  transition: HtmlDeckFrameTransition | null;
  layers?: boolean;
  under?: readonly number[];
  clock?: HtmlDeckFrameClock;
  strip?: readonly number[];
};

export type HtmlDeckFrameEdit = { type: "polen:deck:edit"; path: string };

export type HtmlDeckFrameClear = { type: "polen:deck:clear" };

export type HtmlDeckFrameReplay = { type: "polen:deck:replay" };

export type HtmlDeckFramePick = { type: "polen:deck:pick"; path: string };

export type HtmlDeckFrameLink = { type: "polen:deck:link"; path: string; target: string | null };

export type HtmlDeckFrameProbe = { type: "polen:deck:probe"; x: number; y: number };

export type HtmlDeckFrameCommand =
  | HtmlDeckFrameRender
  | HtmlDeckFrameShow
  | HtmlDeckFrameEdit
  | HtmlDeckFrameClear
  | HtmlDeckFrameReplay
  | HtmlDeckFramePick
  | HtmlDeckFrameLink
  | HtmlDeckFrameProbe;

const Rect = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });

const Link = z.string().regex(htmlDeckLinkPattern).nullable();

export const HtmlDeckFrameLayer = z.object({
  path: z.string().max(200),
  depth: z.number().int().min(0).max(50),
  tag: z.string().max(40),
  label: z.string().max(120),
  link: Link,
});
export type HtmlDeckFrameLayer = z.infer<typeof HtmlDeckFrameLayer>;

export const HtmlDeckFrameCopy = z.object({
  component: z.string().regex(designComponentIdPattern),
  slot: z.string().regex(designComponentSlotPattern).nullable(),
});
export type HtmlDeckFrameCopy = z.infer<typeof HtmlDeckFrameCopy>;

export const htmlDeckProbeHtml = 4000;

export const HtmlDeckFramePiece = z.object({
  path: z.string().max(200),
  selector: z.string().max(80),
  label: z.string().max(120),
  html: z.string().max(htmlDeckProbeHtml),
});
export type HtmlDeckFramePiece = z.infer<typeof HtmlDeckFramePiece>;

export const HtmlDeckFrameEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("polen:deck:ready") }),
  z.object({ type: z.literal("polen:deck:shown"), index: z.number().int().min(0) }),
  z.object({ type: z.literal("polen:deck:painted"), index: z.number().int().min(0) }),
  z.object({
    type: z.literal("polen:deck:select"),
    index: z.number().int().min(0),
    path: z.string().max(200),
    label: z.string().max(200),
    tag: z.string().max(40),
    selector: z.string().max(80),
    text: z.boolean(),
    rect: Rect,
    link: Link.default(null),
    inspect: HtmlDeckFrameInspect.optional(),
    copy: HtmlDeckFrameCopy.nullable().default(null),
  }),
  z.object({ type: z.literal("polen:deck:deselect") }),
  z.object({ type: z.literal("polen:deck:hover"), index: z.number().int().min(0), rect: Rect.nullable() }),
  z.object({
    type: z.literal("polen:deck:probed"),
    index: z.number().int().min(0),
    rect: Rect.nullable(),
    piece: HtmlDeckFramePiece.nullable().default(null),
  }),
  z.object({
    type: z.literal("polen:deck:text"),
    index: z.number().int().min(0),
    html: z.string().max(htmlDeckLimits.slideHtml),
  }),
  z.object({ type: z.literal("polen:deck:click"), link: Link.default(null) }),
  z.object({ type: z.literal("polen:deck:close") }),
  z.object({
    type: z.literal("polen:deck:wheel"),
    deltaX: z.number().finite(),
    deltaY: z.number().finite(),
    zoom: z.boolean(),
    pinch: z.boolean().default(false),
    x: z.number().finite(),
    y: z.number().finite(),
  }),
  z.object({
    type: z.literal("polen:deck:layers"),
    index: z.number().int().min(0),
    layers: z.array(HtmlDeckFrameLayer).max(htmlDeckLayerLimit),
  }),
  z.object({
    type: z.literal("polen:deck:key"),
    key: z.string().max(40),
    shift: z.boolean(),
    meta: z.boolean(),
  }),
]);
export type HtmlDeckFrameEvent = z.infer<typeof HtmlDeckFrameEvent>;
