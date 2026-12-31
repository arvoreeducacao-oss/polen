import type { Database } from "../../../db/client.ts";
import { ArtifactRepository } from "./repository.ts";
import { brand } from "@polen/shared/brand";

export const previewCheckText = "polen preview ready";

export async function createPreviewCheck(db: Database): Promise<{ id: string; remove: () => Promise<void> }> {
  const artifacts = new ArtifactRepository(db);
  const created = await artifacts.create({
    conversationId: null,
    projectId: null,
    title: `${brand.name} preview check`,
    kind: "react",
    language: "tsx",
    content: `export default function App() {\n  return <p id="polen-ready">${previewCheckText}</p>;\n}\n`,
  });
  return { id: created.id, remove: () => artifacts.remove(created.id) };
}
