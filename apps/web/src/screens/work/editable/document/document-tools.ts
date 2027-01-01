import { createContext, type ComponentType, type RefObject } from "react";
import type { BlockComments } from "./block-comments.tsx";
import type { documentSchema } from "./document-schema.ts";

export type DocumentBlockEditor = typeof documentSchema.BlockNoteEditor;

export type DocumentToolsProps = {
  artifactId: string;
  editor: DocumentBlockEditor;
  host: RefObject<HTMLDivElement | null>;
  locked: boolean;
  comments: BlockComments | null;
  onAsk: (() => void) | null;
  problem: string | null;
  onProblemSeen: () => void;
};

export const DocumentToolsContext = createContext<ComponentType<DocumentToolsProps> | null>(null);
