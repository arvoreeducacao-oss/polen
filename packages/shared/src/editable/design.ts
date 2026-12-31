import type { EditableKindSpec } from "../editable.ts";
import { Design, blankDesign, designFileIds, designSearchText, renameDesignFiles } from "../design/design.ts";

const frameIdAlphabet = "0123456789abcdefghijkmnpqrstuvwxyz";

function randomDesignIdBody(): string {
  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  let body = "";
  for (const byte of bytes) body += frameIdAlphabet[byte % frameIdAlphabet.length];
  return body;
}

export function newDesignFrameId(): string {
  return `f_${randomDesignIdBody()}`;
}

export function newDesignSectionId(): string {
  return `s_${randomDesignIdBody()}`;
}

export function newDesignComponentId(): string {
  return `c_${randomDesignIdBody()}`;
}

export const designSpec: EditableKindSpec<Design> = {
  kind: "design",
  content: Design,
  empty: () => blankDesign(newDesignFrameId()),
  searchText: designSearchText,
  changes: {
    unit: "screen",
    entries: (design) => design.frames.map((frame) => [frame.id, JSON.stringify(frame)] as const),
  },
  files: {
    ids: (design) => designFileIds(design),
    rename: (design, renamed) => renameDesignFiles(design, renamed),
  },
};
