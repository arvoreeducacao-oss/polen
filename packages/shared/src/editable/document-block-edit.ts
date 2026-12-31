import { z } from "zod";
import { documentAlignments, documentColors } from "./document-colors.ts";
import { maxDocumentDepth, type DocumentBlock, type DocumentBlockType, type DocumentProps } from "./document.ts";

export const textBlockTypes = [
  "paragraph",
  "heading",
  "quote",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
] as const satisfies readonly DocumentBlockType[];

const textBlockTypeSet: ReadonlySet<string> = new Set(textBlockTypes);

const blockTypeProps: Partial<Record<DocumentBlockType, readonly string[]>> = {
  heading: ["level", "isToggleable"],
  checkListItem: ["checked"],
  numberedListItem: ["start"],
};

export const SetBlockFields = {
  blockType: z
    .enum(textBlockTypes)
    .optional()
    .describe("Turn a text block into another kind, keeping its text and the blocks under it."),
  level: z.number().int().min(1).max(3).optional().describe("Heading level, 1 to 3."),
  toggle: z.boolean().optional().describe("A heading that folds the blocks under it."),
  checked: z.boolean().optional().describe("A checklist item's box."),
  textColor: z.enum(documentColors).optional(),
  backgroundColor: z.enum(documentColors).optional(),
  textAlignment: z.enum(documentAlignments).optional(),
};

export type SetBlockInput = {
  blockType?: (typeof textBlockTypes)[number] | undefined;
  level?: number | undefined;
  toggle?: boolean | undefined;
  checked?: boolean | undefined;
  textColor?: (typeof documentColors)[number] | undefined;
  backgroundColor?: (typeof documentColors)[number] | undefined;
  textAlignment?: (typeof documentAlignments)[number] | undefined;
};

type BlockResult = { ok: true; block: DocumentBlock } | { ok: false; message: string };

export function setBlock(block: DocumentBlock, input: SetBlockInput): BlockResult {
  const type = input.blockType ?? block.type;
  if (input.blockType && !textBlockTypeSet.has(block.type)) {
    return { ok: false, message: `a ${block.type} block cannot become another kind.` };
  }
  if ((input.level !== undefined || input.toggle !== undefined) && type !== "heading") {
    return { ok: false, message: "level and toggle are for a heading." };
  }
  if (input.checked !== undefined && type !== "checkListItem") {
    return { ok: false, message: "checked is for a checklist item." };
  }
  if (input.textAlignment !== undefined && (type === "quote" || type === "codeBlock" || type === "table")) {
    return { ok: false, message: `a ${type} has no alignment.` };
  }
  const typeProps = new Set(Object.values(blockTypeProps).flat());
  const kept: DocumentProps = Object.fromEntries(
    Object.entries(block.props ?? {}).filter(
      ([name]) => !typeProps.has(name) || (blockTypeProps[type] ?? []).includes(name),
    ),
  );
  const props: DocumentProps = {
    ...kept,
    ...(input.level !== undefined ? { level: input.level } : {}),
    ...(input.toggle !== undefined ? { isToggleable: input.toggle } : {}),
    ...(input.checked !== undefined ? { checked: input.checked } : {}),
    ...(input.textColor !== undefined ? { textColor: input.textColor } : {}),
    ...(input.backgroundColor !== undefined ? { backgroundColor: input.backgroundColor } : {}),
    ...(input.textAlignment !== undefined ? { textAlignment: input.textAlignment } : {}),
  };
  if (type === "heading" && props.level === undefined) props.level = 1;
  return { ok: true, block: { ...block, type, props } };
}

export function blockMeta(block: DocumentBlock): string {
  const props = block.props ?? {};
  const parts = [
    block.type === "toggleListItem" || (block.type === "heading" && props.isToggleable === true) ? "toggle" : "",
    typeof props.textColor === "string" && props.textColor !== "default" ? `color=${props.textColor}` : "",
    typeof props.backgroundColor === "string" && props.backgroundColor !== "default"
      ? `background=${props.backgroundColor}`
      : "",
    typeof props.textAlignment === "string" && props.textAlignment !== "left" ? `align=${props.textAlignment}` : "",
  ].filter(Boolean);
  return parts.length > 0 ? `{${parts.join(" ")}} ` : "";
}

type Place = { list: DocumentBlock[]; index: number };

function findPlace(blocks: DocumentBlock[], id: string): Place | null {
  const pending: DocumentBlock[][] = [blocks];
  for (let list = pending.pop(); list; list = pending.pop()) {
    for (const [index, block] of list.entries()) {
      if (block.id === id) return { list, index };
      if (block.children?.length) pending.push(block.children);
    }
  }
  return null;
}

function contains(block: DocumentBlock, id: string): boolean {
  return (block.children ?? []).some((child) => child.id === id || contains(child, id));
}

function depthOf(blocks: DocumentBlock[], id: string, depth = 1): number {
  for (const block of blocks) {
    if (block.id === id) return depth;
    const inner = depthOf(block.children ?? [], id, depth + 1);
    if (inner > 0) return inner;
  }
  return 0;
}

function heightOf(block: DocumentBlock): number {
  return 1 + Math.max(0, ...(block.children ?? []).map(heightOf));
}

export type MoveTarget = { after?: string | undefined; before?: string | undefined; into?: string | undefined };

export function moveBlock(blocks: DocumentBlock[], moving: DocumentBlock, target: MoveTarget): string | null {
  const targetId = target.after ?? target.before ?? target.into;
  if (!targetId) return "say where: after, before or into a block.";
  if (targetId === moving.id || contains(moving, targetId)) return "a block cannot move next to or into itself.";
  const from = findPlace(blocks, moving.id);
  if (!from) return `there is no block ${moving.id}.`;
  from.list.splice(from.index, 1);
  const to = findPlace(blocks, targetId);
  if (!to) {
    from.list.splice(from.index, 0, moving);
    return `there is no block ${targetId}.`;
  }
  const anchor = to.list[to.index];
  if (target.into && anchor) {
    if (!textBlockTypeSet.has(anchor.type)) {
      from.list.splice(from.index, 0, moving);
      return `a ${anchor.type} cannot hold blocks under it.`;
    }
    if (depthOf(blocks, anchor.id) + heightOf(moving) > maxDocumentDepth) {
      from.list.splice(from.index, 0, moving);
      return `blocks nest at most ${maxDocumentDepth} levels deep.`;
    }
    anchor.children = [...(anchor.children ?? []), moving];
    return null;
  }
  to.list.splice(target.after ? to.index + 1 : to.index, 0, moving);
  return null;
}
