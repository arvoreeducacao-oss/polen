import { ArtifactToolResult, bridgeToolName, type ToolPart } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

function parseResult(output: string | null): ArtifactToolResult | null {
  if (!output) return null;
  try {
    const parsed = ArtifactToolResult.safeParse(JSON.parse(output));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const verbs: Record<string, MessageKey> = {
  create_artifact: "work.tool.built",
  update_artifact: "work.tool.updated",
  read_artifact: "work.tool.read",
  create_image: "work.tool.drew",
  create_document: "work.tool.wroteDocument",
  edit_document: "work.tool.editedDocument",
  create_spreadsheet: "work.tool.madeSpreadsheet",
  edit_spreadsheet: "work.tool.editedSpreadsheet",
  read_spreadsheet: "work.tool.readSpreadsheet",
  import_spreadsheet: "work.tool.importedSpreadsheet",
  create_presentation: "work.tool.madePresentation",
  edit_presentation: "work.tool.editedPresentation",
  open_presentation: "work.tool.openedPresentation",
  create_deck: "work.tool.madePresentation",
  edit_deck: "work.tool.editedPresentation",
  create_board: "work.tool.drewBoard",
  edit_board: "work.tool.editedBoard",
  create_design: "work.tool.madeDesign",
  edit_design: "work.tool.editedDesign",
  create_video: "work.tool.madeVideo",
  edit_video: "work.tool.editedVideo",
  make_widget: "work.tool.madeWidget",
};

const videoSteps: Record<string, { running: MessageKey; done: MessageKey; error?: MessageKey }> = {
  video_guide: { running: "code.step.videoGuide", done: "code.step.videoGuide" },
  video_page_guide: { running: "code.step.videoGuide", done: "code.step.videoGuide" },
  look_at_video: { running: "code.step.videoPreviewing", done: "code.step.videoPreviewed" },
  preview_video: { running: "code.step.videoPreviewing", done: "code.step.videoPreviewed" },
  create_sound: { running: "work.tool.makingSound", done: "work.tool.madeSound", error: "work.tool.soundNotMade" },
  create_clip: { running: "work.tool.filming", done: "work.tool.filmed", error: "work.tool.notFilmed" },
  make_video: { running: "code.step.videoMaking", done: "code.step.videoMade", error: "code.step.videoNotMade" },
};

export function videoStepTitle(part: ToolPart, t: Translate): { verb: string; detail: string } | null {
  const step = videoSteps[bridgeToolName(part.name).toLowerCase()];
  if (!step) return null;
  const input = (part.input ?? {}) as Record<string, unknown>;
  const detail = typeof input.name === "string" ? input.name : "";
  if (part.status === "running" || part.status === "waiting_approval") return { verb: t(step.running), detail };
  const stopped = part.status === "error" || part.status === "denied";
  return { verb: t(stopped ? (step.error ?? step.done) : step.done), detail };
}

const readsOnly = new Set(["read_artifact", "read_spreadsheet"]);

export function workToolTitle(part: ToolPart, t: Translate): { verb: string; detail: string } | null {
  const name = bridgeToolName(part.name);
  const verb = verbs[name];
  if (!verb) return null;
  const input = (part.input ?? {}) as Record<string, unknown>;
  const result = parseResult(part.output);
  const title = result?.title ?? (typeof input.title === "string" ? input.title : "");
  const detail =
    result && !readsOnly.has(name) ? t("work.tool.artifactVersion", { title, version: result.version }) : title;
  return { verb: t(verb), detail };
}
