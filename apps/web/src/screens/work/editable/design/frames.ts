import {
  designFrameGap,
  designFrameSize,
  designLimits,
  designSchemaVersion,
  maxEditableArtifactBytes,
  nextDesignFrameNumber,
  nextSectionFramePlace,
  serializeEditableContent,
  type Design,
  type DesignDevice,
  type DesignFrame,
  type DesignSize,
  type HtmlDeck,
} from "@polen/shared";

function clampCoordinate(value: number): number {
  return Math.max(-designLimits.coordinate, Math.min(designLimits.coordinate, Math.round(value)));
}

export function withFrame(design: Design, id: string, change: Partial<Omit<DesignFrame, "id">>): Design {
  return { ...design, frames: design.frames.map((frame) => (frame.id === id ? { ...frame, ...change } : frame)) };
}

export function moveFrame(design: Design, id: string, x: number, y: number): Design {
  const frame = design.frames.find((item) => item.id === id);
  if (!frame) return design;
  const next = { x: clampCoordinate(x), y: clampCoordinate(y) };
  if (next.x === frame.x && next.y === frame.y) return design;
  return withFrame(design, id, next);
}

export function renameFrame(design: Design, id: string, name: string): Design {
  const trimmed = name.trim().slice(0, designLimits.name);
  const frame = design.frames.find((item) => item.id === id);
  if (!frame || !trimmed || trimmed === frame.name) return design;
  return withFrame(design, id, { name: trimmed });
}

export type FrameRoom = "fits" | "count" | "size";

const escapedNameBytes = 6 * designLimits.name;
const newFrameFieldsBytes = escapedNameBytes + 200;

export function frameRoom(design: Design, copyOf?: DesignFrame): FrameRoom {
  if (design.frames.length >= designLimits.frames) return "count";
  const withCopy = copyOf ? { ...design, frames: [...design.frames, copyOf] } : design;
  const bytes = new TextEncoder().encode(serializeEditableContent(withCopy)).byteLength + newFrameFieldsBytes;
  return bytes > maxEditableArtifactBytes ? "size" : "fits";
}

export function canAddFrame(design: Design, copyOf?: DesignFrame): boolean {
  return frameRoom(design, copyOf) === "fits";
}

export function addFrame(
  design: Design,
  input: { device: DesignDevice; size?: Partial<DesignSize>; name: string; section?: string | null },
  id: string,
): Design {
  if (!canAddFrame(design)) return design;
  const section = input.section ?? null;
  const frame: DesignFrame = {
    id,
    name: input.name.slice(0, designLimits.name),
    device: input.device,
    ...designFrameSize(input.device, input.size),
    ...nextSectionFramePlace(design.frames, section),
    html: "",
    number: nextDesignFrameNumber(design),
    section,
  };
  return { ...design, schemaVersion: designSchemaVersion, frames: [...design.frames, frame] };
}

export function besidePlace(design: Design, frame: DesignFrame): { x: number; y: number } {
  const row = design.frames.filter((item) => item.y < frame.y + frame.height && item.y + item.height > frame.y);
  const right = Math.max(...row.map((item) => item.x + item.width));
  return { x: clampCoordinate(right + designFrameGap), y: frame.y };
}

export function duplicateFrame(design: Design, id: string, copyId: string, name: string): Design {
  const frame = design.frames.find((item) => item.id === id);
  if (!frame || !canAddFrame(design, frame)) return design;
  const copy: DesignFrame = {
    ...frame,
    id: copyId,
    name: name.slice(0, designLimits.name),
    ...besidePlace(design, frame),
    number: nextDesignFrameNumber(design),
  };
  const at = design.frames.indexOf(frame) + 1;
  return {
    ...design,
    schemaVersion: designSchemaVersion,
    frames: [...design.frames.slice(0, at), copy, ...design.frames.slice(at)],
  };
}

export function deleteFrame(design: Design, id: string): Design {
  if (design.frames.length <= 1 || !design.frames.some((frame) => frame.id === id)) return design;
  const frames = design.frames.filter((frame) => frame.id !== id);
  return { ...design, frames, start: design.start === id ? (frames[0]?.id ?? null) : design.start };
}

export function setStart(design: Design, id: string): Design {
  if (design.start === id || !design.frames.some((frame) => frame.id === id)) return design;
  return { ...design, start: id };
}

export function frameDeck(css: string, frame: Pick<DesignFrame, "html">): HtmlDeck {
  return { schemaVersion: 1, css, slides: [{ id: "s_frame", html: frame.html, notes: "", transition: "none" }] };
}

export function designDeck(design: Design): HtmlDeck {
  return {
    schemaVersion: 1,
    css: design.css,
    slides: design.frames.map((frame) => ({ id: "s_frame", html: frame.html, notes: "", transition: "none" })),
  };
}

export function frameIsEmpty(frame: Pick<DesignFrame, "html">): boolean {
  return frame.html.replace(/<!--[\s\S]*?-->/g, "").trim() === "";
}
