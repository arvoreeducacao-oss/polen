import { designComponentUsage, designLimits, type Design, type DesignComponent, type DesignFrame } from "@polen/shared";

export type ComponentRow = { component: DesignComponent; frames: string[]; copies: number };
export type DesignToken = { name: string; value: string };

const tokenPattern = /(--[A-Za-z0-9_-]{1,60})\s*:\s*([^;}]+)/g;
const maxTokens = 100;
const previewMinWidth = 240;
const previewPadding = 24;
const previewHeight = 360;
export const componentPreviewPath = "0.0";

export function componentRows(design: Pick<Design, "components" | "frames">): ComponentRow[] {
  const usage = designComponentUsage(design.frames);
  return (design.components ?? []).map((component) => ({
    component,
    frames: usage.get(component.id)?.frames ?? [],
    copies: usage.get(component.id)?.copies ?? 0,
  }));
}

export function designTokens(css: string): DesignToken[] {
  const tokens: DesignToken[] = [];
  const seen = new Set<string>();
  for (const match of css.matchAll(tokenPattern)) {
    const name = match[1] as string;
    if (seen.has(name)) continue;
    seen.add(name);
    tokens.push({ name, value: (match[2] as string).trim() });
    if (tokens.length >= maxTokens) break;
  }
  return tokens;
}

export type PreviewFit = { width: number; height: number };

export function componentPreviewFrame(
  component: DesignComponent,
  frames: readonly Pick<DesignFrame, "id" | "width">[],
  usedIn: readonly string[],
  fit?: PreviewFit,
): DesignFrame {
  const home = frames.find((frame) => usedIn.includes(frame.id));
  const homeWidth = Math.max(previewMinWidth, home?.width ?? previewMinWidth);
  return {
    id: "f_preview",
    name: component.name,
    device: "custom",
    x: 0,
    y: 0,
    width: fit ? Math.min(homeWidth, fit.width) : homeWidth,
    height: fit?.height ?? previewHeight,
    html: `<div style="display:flex;align-items:center;justify-content:center;min-height:100%;padding:${previewPadding}px;box-sizing:border-box">${component.html}</div>`,
  };
}

export function fittedPreview(piece: { w: number; h: number }): PreviewFit {
  return {
    width: Math.min(designLimits.maxSize, Math.max(previewMinWidth, Math.ceil(piece.w) + previewPadding * 2)),
    height: Math.min(2000, Math.max(120, Math.ceil(piece.h) + previewPadding * 2)),
  };
}

export function componentHighlightCss(componentId: string | null): string {
  if (!componentId) return "";
  return `\n[data-component="${componentId}"]{outline:2px solid #6c55e0!important;outline-offset:2px}`;
}
