import type { Design } from "@polen/shared";
import { designPngZip } from "./design-export.ts";

export default function exportDesignPngs(content: Design): Promise<Blob> {
  return designPngZip(content);
}
