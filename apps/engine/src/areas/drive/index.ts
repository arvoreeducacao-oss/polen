import { drivePreviewPath } from "@polen/shared/frames";
import type { AreaContext, AreaModule } from "../context.ts";
import { PreviewSigner } from "../work/artifacts/preview-token.ts";
import { ArtifactDataStore } from "../work/artifacts/data.ts";
import { ArtifactRepository } from "../work/artifacts/repository.ts";
import { driveAnswers } from "./answers.ts";
import { DriveAutoSave } from "./auto-save.ts";
import type { DriveClient } from "./client.ts";
import { DriveImporter } from "./continue.ts";
import { DriveEditor } from "./edit.ts";
import { DriveItemData } from "./item-data.ts";
import { DriveLinks } from "./links.ts";
import { DriveShortcuts } from "./shortcuts.ts";
import { OfflineCopies } from "./offline.ts";
import { drivePreviewLifetimeMs, drivePreviewRoutes } from "./preview.ts";
import { driveRoutes } from "./routes.ts";
import { DocumentRoomSockets, documentRoomRoutes, type DocumentRoomClient } from "./document-rooms.ts";
import { DriveSaver } from "./save.ts";
import { ScreensAi, screensAiRoutes } from "./screens-ai.ts";
import { screensChatContributor } from "./screens-chat.ts";
import { screensLiveRoutes } from "./screens-live.ts";
import { screensViewPath } from "./screens-view.ts";
import { DriveSync } from "./sync.ts";

const offlinePurgeMs = 60 * 60 * 1000;

function allowedOrigins(context: AreaContext): string[] {
  const base = context.baseUrl();
  const publicOrigin = context.config.server?.publicOrigin;
  return [
    base,
    base.replace("127.0.0.1", "localhost"),
    ...context.config.devOrigins,
    ...(publicOrigin ? [publicOrigin] : []),
  ];
}

export function registerDrive(
  context: AreaContext,
  client: DriveClient | null,
  rooms: DocumentRoomClient | null = null,
): AreaModule {
  const roomSockets = rooms ? new DocumentRoomSockets(rooms, () => allowedOrigins(context)) : null;
  const links = new DriveLinks(context.db);
  const artifacts = new ArtifactRepository(context.db);
  const saver = client
    ? new DriveSaver({ client, links, chats: context.repository, artifacts, files: context.files })
    : null;
  const autoSave =
    client && saver ? new DriveAutoSave({ db: context.db, client, saver, links, files: context.files }) : null;
  const importer = client
    ? new DriveImporter({
        client,
        chats: context.repository,
        files: context.files,
        copiedFromDrive: async (fileId) => autoSave?.skip("file", fileId, "from_drive"),
      })
    : null;
  const previews = new PreviewSigner({ lifetimeMs: drivePreviewLifetimeMs });
  const itemData = new DriveItemData({ data: new ArtifactDataStore(context.db), links, artifacts });
  const offline = client ? new OfflineCopies({ db: context.db, client }) : null;
  const shortcuts = client ? new DriveShortcuts({ db: context.db, client }) : null;
  const tidy = () => {
    void offline?.purgeExpired().catch(() => 0);
    void shortcuts?.carryOver();
  };
  const purge = client ? setInterval(tidy, offlinePurgeMs) : null;
  purge?.unref();
  void shortcuts?.carryOver();
  const sync = saver ? new DriveSync({ hub: context.hub, saver, links, artifacts, autoSave }) : null;
  sync?.start();
  void autoSave?.start().catch(() => undefined);
  const editor = client
    ? new DriveEditor({
        client,
        links,
        chats: context.repository,
        artifacts,
        files: context.files,
        saver,
        nudge: (artifactId) => sync?.artifactChanged(artifactId),
      })
    : null;
  const screensAiDeps = {
    drive: () => client,
    chat: context.chat,
    repository: context.repository,
    runner: context.runner,
    hub: context.hub,
    approvals: context.approvals,
    connections: context.connections,
    settings: context.settings,
  };
  const screensAi = client ? new ScreensAi(screensAiDeps) : null;
  return {
    routes: [
      ...(client ? [{ path: `/drive${screensViewPath}`, app: screensLiveRoutes(() => client) }] : []),
      ...(screensAi ? [{ path: `/drive${screensViewPath}`, app: screensAiRoutes(screensAi, screensAiDeps) }] : []),
      {
        path: "/drive",
        app: driveRoutes(client, {
          links,
          saver,
          importer,
          editor,
          previews,
          offline,
          itemData,
          files: context.files,
          shortcuts,
        }),
      },
      { path: drivePreviewPath, app: drivePreviewRoutes({ client, signer: previews, offline }), public: true },
      ...(rooms && roomSockets ? [{ path: "/drive", app: documentRoomRoutes(rooms, roomSockets) }] : []),
    ],
    upgrade: (request, socket, head) => roomSockets?.handleUpgrade(request, socket, head) ?? false,
    contributors: [
      driveAnswers(client),
      ...(screensAi
        ? [
            screensAi.contributor(),
            screensChatContributor({
              drive: () => client,
              approvals: context.approvals,
              repository: context.repository,
              isCanvasChat: async (conversationId) => (await screensAi.chats.fileOf(conversationId)) !== null,
            }),
          ]
        : []),
    ],
    busyWith: () => (sync?.pending() || autoSave?.pending() ? "saving" : null),
    close: () => {
      roomSockets?.close();
      sync?.stop();
      autoSave?.stop();
      if (purge) clearInterval(purge);
    },
  };
}
