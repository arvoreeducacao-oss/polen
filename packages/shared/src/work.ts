import { z } from "zod";
import { mediaModelById } from "./media.ts";

export const editableArtifactKinds = [
  "document",
  "presentation",
  "spreadsheet",
  "board",
  "deck",
  "design",
  "video",
] as const;
export const artifactKinds = [
  "markdown",
  "html",
  "react",
  "svg",
  "mermaid",
  "code",
  "image",
  ...editableArtifactKinds,
] as const;
export const ArtifactKind = z.enum(artifactKinds);
export type ArtifactKind = z.infer<typeof ArtifactKind>;
export const EditableArtifactKind = z.enum(editableArtifactKinds);
export type EditableArtifactKind = z.infer<typeof EditableArtifactKind>;

export function isEditableArtifactKind(kind: string): kind is EditableArtifactKind {
  return EditableArtifactKind.safeParse(kind).success;
}

export const maxArtifactBytes = 1_000_000;
export const maxEditableArtifactBytes = 10 * 1024 * 1024;

export function maxBytesForArtifactKind(kind: ArtifactKind): number {
  return isEditableArtifactKind(kind) ? maxEditableArtifactBytes : maxArtifactBytes;
}

export const ArtifactAuthor = z.discriminatedUnion("type", [
  z.object({ type: z.literal("person") }).strict(),
  z.object({ type: z.literal("ai"), model: z.string().trim().min(1).max(120) }).strict(),
]);
export type ArtifactAuthor = z.infer<typeof ArtifactAuthor>;

export const ArtifactSelection = z
  .object({
    artifactId: z.string().min(1).max(64),
    version: z.number().int().positive(),
    targets: z.array(z.string().trim().min(1).max(120)).min(1).max(200),
    label: z.string().trim().min(1).max(200),
  })
  .strict();
export type ArtifactSelection = z.infer<typeof ArtifactSelection>;

export const ArtifactSummary = z.object({
  id: z.string(),
  title: z.string(),
  kind: ArtifactKind,
  language: z.string().nullable(),
  conversationId: z.string().nullable(),
  conversationTitle: z.string().nullable(),
  projectId: z.string().nullable(),
  latestVersion: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ArtifactSummary = z.infer<typeof ArtifactSummary>;

export const ArtifactVersionInfo = z.object({
  version: z.number().int(),
  size: z.number().int(),
  author: ArtifactAuthor.nullable(),
  createdAt: z.string(),
});
export type ArtifactVersionInfo = z.infer<typeof ArtifactVersionInfo>;

export const ArtifactVersion = z.object({
  artifactId: z.string(),
  version: z.number().int(),
  content: z.string(),
  fileId: z.string().nullable(),
  author: ArtifactAuthor.nullable(),
  createdAt: z.string(),
});
export type ArtifactVersion = z.infer<typeof ArtifactVersion>;

export const ArtifactDraft = z.object({
  baseVersion: z.number().int().positive(),
  content: z.string(),
  updatedAt: z.string(),
});
export type ArtifactDraft = z.infer<typeof ArtifactDraft>;

export const SaveArtifactDraftBody = z
  .object({
    baseVersion: z.number().int().positive(),
    content: z.string().min(1).max(maxEditableArtifactBytes),
  })
  .strict();
export type SaveArtifactDraftBody = z.infer<typeof SaveArtifactDraftBody>;

export const ArtifactListQuery = z.object({
  conversationId: z.string().optional(),
  projectId: z.string().optional(),
  kind: ArtifactKind.optional(),
  search: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type ArtifactListQuery = z.infer<typeof ArtifactListQuery>;

export const UpdateArtifactBody = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    projectId: z.string().min(1).max(64).nullable().optional(),
  })
  .refine((body) => body.title !== undefined || body.projectId !== undefined, { message: "nothing_to_update" });

export const ArtifactPreviewTheme = z.enum(["light", "dark"]);
export type ArtifactPreviewTheme = z.infer<typeof ArtifactPreviewTheme>;

export const ArtifactDataKey = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
export const maxArtifactDataValueBytes = 64 * 1024;
export const maxArtifactDataBytes = 5 * 1024 * 1024;

export const ArtifactDataValue = z.json();
export type ArtifactDataValue = z.infer<typeof ArtifactDataValue>;
export const ArtifactDataEntry = z.object({ value: ArtifactDataValue });
export type ArtifactDataEntry = z.infer<typeof ArtifactDataEntry>;

export const OpenInCodeResult = z.object({
  folder: z.string(),
  files: z.array(z.string()),
  git: z.boolean(),
});
export type OpenInCodeResult = z.infer<typeof OpenInCodeResult>;

export const ArtifactToolResult = z.object({
  artifactId: z.string(),
  version: z.number().int(),
  title: z.string(),
  kind: ArtifactKind,
});
export type ArtifactToolResult = z.infer<typeof ArtifactToolResult>;

export const importSpreadsheetToolName = "import_spreadsheet";

const codeExtensions: Record<string, string> = {
  python: "py",
  py: "py",
  javascript: "js",
  js: "js",
  typescript: "ts",
  ts: "ts",
  tsx: "tsx",
  jsx: "jsx",
  sql: "sql",
  bash: "sh",
  shell: "sh",
  sh: "sh",
  go: "go",
  rust: "rs",
  ruby: "rb",
  java: "java",
  kotlin: "kt",
  swift: "swift",
  c: "c",
  cpp: "cpp",
  csharp: "cs",
  php: "php",
  css: "css",
  json: "json",
  yaml: "yml",
  toml: "toml",
  html: "html",
  markdown: "md",
  r: "r",
};

export function artifactExtension(kind: ArtifactKind, language: string | null): string {
  switch (kind) {
    case "markdown":
      return "md";
    case "html":
      return "html";
    case "react":
      return language === "tsx" ? "tsx" : "jsx";
    case "svg":
      return "svg";
    case "mermaid":
      return "mmd";
    case "image":
      return "png";
    case "code":
      return codeExtensions[(language ?? "").toLowerCase()] ?? "txt";
    case "document":
    case "presentation":
    case "spreadsheet":
    case "board":
    case "deck":
    case "design":
    case "video":
      return "json";
  }
}

export function artifactFileName(title: string, kind: ArtifactKind, language: string | null): string {
  const base =
    title
      .normalize("NFKD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "artifact";
  return `${base}.${artifactExtension(kind, language)}`;
}

export const ProjectModel = z.object({ connectionId: z.string(), modelId: z.string() });

export const Project = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  instructions: z.string(),
  model: ProjectModel.nullable(),
  fallback: ProjectModel.nullable(),
  pinned: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Project = z.infer<typeof Project>;

export const ProjectSummary = Project.extend({
  chatCount: z.number().int(),
  fileCount: z.number().int(),
  lastActivityAt: z.string(),
});
export type ProjectSummary = z.infer<typeof ProjectSummary>;

export const projectToolNames = {
  list: "list_projects",
  find: "find_chats",
  move: "move_chats_to_project",
} as const;

export const projectToolLabels: Record<string, string> = {
  list_projects: "work.tool.listedProjects",
  find_chats: "work.tool.foundChats",
  move_chats_to_project: "work.tool.movedChats",
};

export const ProjectFileStatus = z.enum(["ready", "unreadable"]);
export type ProjectFileStatus = z.infer<typeof ProjectFileStatus>;

export const ProjectFile = z.object({
  fileId: z.string(),
  name: z.string(),
  mime: z.string(),
  size: z.number().int(),
  tokens: z.number().int(),
  pages: z.number().int().nullable(),
  status: ProjectFileStatus,
  addedAt: z.string(),
});
export type ProjectFile = z.infer<typeof ProjectFile>;

export const ProjectContext = z.object({
  tokens: z.number().int(),
  windowTokens: z.number().int(),
  inPrompt: z.boolean(),
});
export type ProjectContext = z.infer<typeof ProjectContext>;

export const ProjectChat = z.object({
  id: z.string(),
  title: z.string(),
  kind: z.enum(["chat", "code"]),
  incognito: z.boolean(),
  snippet: z.string(),
  pinned: z.boolean(),
  updatedAt: z.string(),
});
export type ProjectChat = z.infer<typeof ProjectChat>;

export const CreateProjectBody = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(""),
  instructions: z.string().max(20_000).default(""),
});

export const UpdateProjectBody = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(300).optional(),
  instructions: z.string().max(20_000).optional(),
  model: ProjectModel.nullable().optional(),
  fallback: ProjectModel.nullable().optional(),
  pinned: z.boolean().optional(),
});
export type UpdateProjectBody = z.infer<typeof UpdateProjectBody>;

export const AddProjectFileBody = z.object({ fileId: z.string().min(1) });

export const ResearchStepStatus = z.enum(["pending", "running", "done"]);
export type ResearchStepStatus = z.infer<typeof ResearchStepStatus>;

export const ResearchStep = z.object({ title: z.string(), status: ResearchStepStatus });
export type ResearchStep = z.infer<typeof ResearchStep>;

export const ResearchSource = z.object({
  number: z.number().int(),
  url: z.string(),
  title: z.string(),
  domain: z.string(),
});
export type ResearchSource = z.infer<typeof ResearchSource>;

export const ResearchRunStatus = z.enum(["researching", "writing", "done", "stopped"]);
export type ResearchRunStatus = z.infer<typeof ResearchRunStatus>;

export const ResearchRun = z.object({
  id: z.string(),
  conversationId: z.string(),
  messageId: z.string(),
  steps: z.array(ResearchStep),
  sources: z.array(ResearchSource),
  status: ResearchRunStatus,
  wrapUpRequested: z.boolean(),
  startedAt: z.string(),
  updatedAt: z.string(),
});
export type ResearchRun = z.infer<typeof ResearchRun>;

export const realtimeVoices = [
  "cedar",
  "marin",
  "alloy",
  "ash",
  "ballad",
  "coral",
  "echo",
  "sage",
  "shimmer",
  "verse",
] as const;
export const RealtimeVoice = z.enum(realtimeVoices);
export type RealtimeVoice = z.infer<typeof RealtimeVoice>;

export const VoiceConnection = z.object({
  connectionId: z.string(),
  label: z.string(),
  models: z.array(z.string()),
  defaultModel: z.string(),
});
export type VoiceConnection = z.infer<typeof VoiceConnection>;

export const StartVoiceBody = z.object({
  connectionId: z.string().min(1),
  model: z.string().trim().min(1).max(100).optional(),
  voice: RealtimeVoice.default("cedar"),
  sdp: z.string().min(10).max(100_000),
  locale: z.enum(["en", "pt-BR"]).default("en"),
});
export type StartVoiceBody = z.infer<typeof StartVoiceBody>;

export const VoiceTranscriptItem = z.object({
  role: z.enum(["user", "assistant"]),
  text: z.string().trim().min(1).max(20_000),
});
export type VoiceTranscriptItem = z.infer<typeof VoiceTranscriptItem>;

export const SaveVoiceTranscriptBody = z.object({
  connectionId: z.string().min(1),
  model: z.string().min(1).max(100),
  items: z.array(VoiceTranscriptItem).min(1).max(500),
});
export type SaveVoiceTranscriptBody = z.infer<typeof SaveVoiceTranscriptBody>;

export const dictationAudioTypes = ["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav"] as const;
export const DictationAudioType = z.enum(dictationAudioTypes);
export type DictationAudioType = z.infer<typeof DictationAudioType>;
export const maxDictationBytes = 10 * 1024 * 1024;
export const maxDictationSeconds = 300;

export const DictationErrorCode = z.enum(["no_connection", "bad_audio", "too_large", "auth", "unavailable", "unknown"]);
export type DictationErrorCode = z.infer<typeof DictationErrorCode>;

export const DictationTranscriber = z.enum(["model", "openai", "device"]);
export type DictationTranscriber = z.infer<typeof DictationTranscriber>;

export const DictationStatus = z.object({ transcriber: DictationTranscriber });
export type DictationStatus = z.infer<typeof DictationStatus>;

export const LocalDictationDevice = z.enum(["webgpu", "wasm"]);
export type LocalDictationDevice = z.infer<typeof LocalDictationDevice>;

export type LocalDictationModelFile = {
  path: string;
  bytes: number;
  sha256: string;
  devices: readonly LocalDictationDevice[];
};

const everyDevice = ["webgpu", "wasm"] as const;

export const localDictationModel = {
  repo: "onnx-community/whisper-base",
  revision: "1846881b6b3a3024392c1eea3ad983695bc23925",
  files: [
    {
      path: "config.json",
      bytes: 2243,
      sha256: "f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b",
      devices: everyDevice,
    },
    {
      path: "generation_config.json",
      bytes: 3832,
      sha256: "61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0",
      devices: everyDevice,
    },
    {
      path: "preprocessor_config.json",
      bytes: 339,
      sha256: "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
      devices: everyDevice,
    },
    {
      path: "tokenizer.json",
      bytes: 2480466,
      sha256: "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
      devices: everyDevice,
    },
    {
      path: "tokenizer_config.json",
      bytes: 282682,
      sha256: "2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573",
      devices: everyDevice,
    },
    {
      path: "onnx/encoder_model_fp16.onnx",
      bytes: 41332612,
      sha256: "ffba51b20185377c1b89362b1128148d0132de936a32b200af973da2a11a5369",
      devices: ["webgpu"],
    },
    {
      path: "onnx/encoder_model_quantized.onnx",
      bytes: 23201314,
      sha256: "5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46",
      devices: ["wasm"],
    },
    {
      path: "onnx/decoder_model_merged_quantized.onnx",
      bytes: 53693315,
      sha256: "fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b",
      devices: everyDevice,
    },
  ] satisfies LocalDictationModelFile[],
} as const;

export function localDictationFiles(device: LocalDictationDevice): LocalDictationModelFile[] {
  return localDictationModel.files.filter((file) => (file.devices as readonly LocalDictationDevice[]).includes(device));
}

export function localDictationBytes(device: LocalDictationDevice): number {
  return localDictationFiles(device).reduce((total, file) => total + file.bytes, 0);
}

export const SpokenLanguage = z.enum(["en", "pt"]);
export type SpokenLanguage = z.infer<typeof SpokenLanguage>;

export const LocalDictationRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("prepare"), device: LocalDictationDevice }),
  z.object({
    type: z.literal("transcribe"),
    id: z.number().int().positive(),
    audio: z.instanceof(Float32Array),
    fallback: SpokenLanguage,
  }),
]);
export type LocalDictationRequest = z.infer<typeof LocalDictationRequest>;

export const LocalDictationReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("progress"), file: z.string(), loaded: z.number().nonnegative() }),
  z.object({ type: z.literal("ready"), device: LocalDictationDevice }),
  z.object({ type: z.literal("unavailable") }),
  z.object({ type: z.literal("transcribed"), id: z.number(), text: z.string(), language: SpokenLanguage }),
  z.object({ type: z.literal("failed"), id: z.number() }),
]);
export type LocalDictationReply = z.infer<typeof LocalDictationReply>;

export const VoiceErrorCode = z.enum(["no_connection", "auth", "unavailable", "unknown"]);
export type VoiceErrorCode = z.infer<typeof VoiceErrorCode>;

export const imageSizes = ["square", "portrait", "landscape"] as const;
export const ImageSize = z.enum(imageSizes);
export type ImageSize = z.infer<typeof ImageSize>;

export function estimateImageCostUsd(model: string, size: ImageSize): number {
  const listed = mediaModelById(model);
  if (listed) return listed.price.micros / 1_000_000;
  const large = size !== "square";
  if (/mini/.test(model)) return large ? 0.015 : 0.011;
  if (/^dall-e-3/.test(model)) return large ? 0.08 : 0.04;
  if (/^imagen-.*fast/.test(model)) return 0.02;
  if (/^imagen-.*ultra/.test(model)) return 0.06;
  if (/^imagen-/.test(model)) return 0.04;
  if (/^gemini-/.test(model)) return 0.039;
  return large ? 0.063 : 0.042;
}

export const ImageConnection = z.object({
  connectionId: z.string(),
  provider: z.string(),
  label: z.string(),
  models: z.array(z.string()),
  defaultModel: z.string(),
});
export type ImageConnection = z.infer<typeof ImageConnection>;

export const CreateImageBody = z.object({
  prompt: z.string().trim().min(1).max(4000),
  connectionId: z.string().min(1),
  model: z.string().trim().min(1).max(100).optional(),
  size: ImageSize.default("square"),
  conversationId: z.string().optional(),
});
export type CreateImageBody = z.infer<typeof CreateImageBody>;

export const ImageErrorCode = z.enum(["no_connection", "auth", "refused", "unavailable", "unknown"]);
export type ImageErrorCode = z.infer<typeof ImageErrorCode>;
