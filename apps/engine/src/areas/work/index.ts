import type { LiveDocuments } from "./editable/document/live-document.ts";
import { join } from "node:path";
import { CompanyMedia } from "../../company/media.ts";
import type { AreaContext, AreaModule } from "../context.ts";
import { ArtifactDataStore } from "./artifacts/data.ts";
import { ArtifactRepository } from "./artifacts/repository.ts";
import { useArtifactRuntimeFolder } from "./artifacts/preview.ts";
import { PreviewSigner } from "./artifacts/preview-token.ts";
import {
  artifactPreviewRoutes,
  artifactRoutes,
  artifactRuntimeRoutes,
  defaultWorkspaceRoot,
} from "./artifacts/routes.ts";
import { deckFrameRoutes } from "./deck-frame/frame-page.ts";
import { liveViewFrameRoutes } from "./live-views/frame-page.ts";
import { liveViewRoutes } from "./live-views/routes.ts";
import { liveViewInstructions, showLiveViewTool } from "./live-views/tool.ts";
import { Preferences } from "../../settings/service.ts";
import { artifactCatalog, artifactInstructions, artifactTools } from "./artifacts/tools.ts";
import { editableKinds, gatedEditableTools } from "./editable/registry.ts";
import { contextUsage, projectInstructions, projectTools, windowTokensFor } from "./projects/context.ts";
import { organizeInstructions, organizeTools } from "./projects/organize.ts";
import { ProjectRepository } from "./projects/repository.ts";
import { projectRoutes } from "./projects/routes.ts";
import { defaultImageGeneratorFactory, imageProviders, type ImageGeneratorFactory } from "./images/providers.ts";
import { imageRoutes } from "./images/routes.ts";
import { ImageService } from "./images/service.ts";
import { imageTool } from "./images/tool.ts";
import { createClipInstructions, createClipTool } from "./clips/tool.ts";
import { createSoundInstructions, createSoundTool } from "./sound/tool.ts";
import { ResearchRepository } from "./research/repository.ts";
import { LocalModelStore } from "./voice/local-model.ts";
import { defaultRealtimeClientFactory, type RealtimeClientFactory } from "./voice/realtime.ts";
import { voiceRoutes } from "./voice/routes.ts";
import { modelDictation } from "./voice/model-dictation.ts";
import { VoiceService } from "./voice/service.ts";
import { researchRoutes } from "./research/routes.ts";
import { researchInstructions, researchTools, searchingProviders } from "./research/tools.ts";

export function registerWork(
  context: AreaContext,
  options: {
    realtimeClients?: RealtimeClientFactory;
    imageGenerators?: ImageGeneratorFactory;
    findPerson?: (name: string) => Promise<{ personId: string; name: string } | null>;
    liveDocuments?: LiveDocuments;
  } = {},
): AreaModule {
  if (context.config.artifactRuntimeDir) useArtifactRuntimeFolder(context.config.artifactRuntimeDir);
  const artifacts = new ArtifactRepository(context.db);
  context.chat.useAutoHooks({ artifactKind: async (id) => (await artifacts.get(id))?.kind ?? null });
  const signer = new PreviewSigner();
  const tools = [
    ...artifactTools({ artifacts, chats: context.repository, files: context.files }),
    ...editableKinds
      .flatMap((entry) =>
        entry.tools({
          artifacts,
          chats: context.repository,
          files: context.files,
          ...(options.findPerson ? { findPerson: options.findPerson } : {}),
          ...(options.liveDocuments ? { liveDocuments: options.liveDocuments } : {}),
        }),
      )
      .map((tool) => (gatedEditableTools.has(tool.definition.name) ? { ...tool, gated: true } : tool)),
  ];
  const liveView = showLiveViewTool();
  const kindInstructions = [artifactInstructions(editableKinds), ...editableKinds.map((entry) => entry.instructions)];
  const projects = new ProjectRepository(context.db);
  const projectFileTools = projectTools(projects);
  const organizeToolset = organizeTools({ projects, approvals: context.approvals });
  const research = new ResearchRepository(context.db);
  const researchToolset = researchTools({ research, chats: context.repository });
  const voice = new VoiceService({
    connections: context.connections,
    keys: context.keys,
    factory: options.realtimeClients ?? defaultRealtimeClientFactory,
    chats: context.repository,
    hub: context.hub,
    dictation: modelDictation({ connections: context.connections, recorder: context.usage }),
  });
  const models = new LocalModelStore({ dir: join(context.config.dataDir, "models") });
  const media = new CompanyMedia({
    client: context.company,
    isIncognito: async (id) => (await context.repository.getConversation(id))?.incognito === true,
  });
  const images = new ImageService({
    connections: context.connections,
    keys: context.keys,
    factory: options.imageGenerators ?? defaultImageGeneratorFactory,
    files: context.files,
    artifacts,
    chats: context.repository,
    hub: context.hub,
    usage: context.usage,
    media,
  });
  const createImage = imageTool({ images, approvals: context.approvals, artifacts, chats: context.repository });
  const createClip = createClipTool({
    media,
    approvals: context.approvals,
    files: context.files,
    usage: context.usage,
  });
  const createSound = createSoundTool({ media, files: context.files, usage: context.usage });

  return {
    routes: [
      {
        path: "/artifacts",
        app: artifactRoutes({
          artifacts,
          data: new ArtifactDataStore(context.db),
          projects,
          chats: context.repository,
          files: context.files,
          signer,
          workspaceRoot: defaultWorkspaceRoot(context.config.dataDir),
        }),
      },
      {
        path: "/api/artifact-preview",
        app: artifactPreviewRoutes({ artifacts, files: context.files, signer }),
        public: true,
      },
      { path: "/api/artifact-runtime", app: artifactRuntimeRoutes(), public: true },
      { path: "/api/deck-frame", app: deckFrameRoutes(), public: true },
      { path: "/api/live-view-frame", app: liveViewFrameRoutes(), public: true },
      {
        path: "/live-views",
        app: liveViewRoutes({
          chats: context.repository,
          artifacts,
          hub: context.hub,
          locale: async () => {
            const chosen = (await context.settings.read("preferences", Preferences)).locale;
            return chosen === "auto" ? "en" : chosen;
          },
        }),
      },
      {
        path: "/projects",
        app: projectRoutes({ projects, files: context.files, connections: context.connections }),
      },
      { path: "/research", app: researchRoutes(research) },
      { path: "/voice", app: voiceRoutes(voice, context.settings, models) },
      { path: "/images", app: imageRoutes(images) },
    ],
    contributors: [
      async (conversationId) => {
        await artifacts.commitDrafts(conversationId);
        const existing = await artifacts.list({ conversationId, limit: 50 });
        const catalog = artifactCatalog(existing);
        const offered = new Set((await media.open()).map(({ model }) => model.kind));
        const draws = (await context.connections.list()).some(
          (connection) => imageProviders.has(connection.provider) && connection.hasKey && connection.status !== "error",
        );
        const hears = offered.has("speech") || offered.has("music") || offered.has("effect");
        return {
          instructions: [
            ...kindInstructions,
            ...(hears ? [createSoundInstructions] : []),
            ...(offered.has("clip") ? [createClipInstructions] : []),
            ...(catalog ? [catalog] : []),
          ],
          tools: [
            ...tools,
            ...(draws || offered.has("image") ? [createImage] : []),
            ...(hears ? [createSound] : []),
            ...(offered.has("clip") ? [createClip] : []),
          ],
        };
      },
      async (conversationId) => {
        const conversation = await context.repository.getConversation(conversationId);
        if (conversation?.kind !== "chat") return { instructions: [], tools: [] };
        return { instructions: [liveViewInstructions], tools: [liveView] };
      },
      async (conversationId) => {
        const conversation = await context.repository.getConversation(conversationId);
        if (conversation?.kind !== "chat" || conversation.incognito) return { instructions: [], tools: [] };
        return { instructions: [organizeInstructions], tools: organizeToolset };
      },
      async (conversationId) => {
        const project = await projects.forConversation(conversationId);
        if (!project) return { instructions: [], tools: [] };
        const texts = await projects.fileTexts(project.id);
        const usage = contextUsage(texts, await windowTokensFor(project, context.connections));
        return {
          instructions: [projectInstructions(project, texts, usage)],
          tools: texts.length > 0 ? projectFileTools : [],
          fallbacks: project.fallback ? [project.fallback] : [],
        };
      },
      async (conversationId, request) => {
        if (!request.research) return { instructions: [], tools: [] };
        const conversation = await context.repository.getConversation(conversationId);
        const connection = conversation?.model ? await context.connections.get(conversation.model.connectionId) : null;
        const canSearch = connection ? searchingProviders.has(connection.provider) : false;
        return { instructions: [researchInstructions(canSearch)], tools: researchToolset };
      },
    ],
  };
}
