import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

export function mentionText(mention: ProseMirrorNode): string {
  const { name, variant } = mention.attrs as { name?: unknown; variant?: unknown };
  if (typeof name !== "string" || !name) return "";
  return variant === "person" ? name : `@${name}`;
}
