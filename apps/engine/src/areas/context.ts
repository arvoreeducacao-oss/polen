import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { Hono } from "hono";
import type { ApprovalService } from "../approvals/service.ts";
import type { ChatService, PromptContributor, QueueKeeper, TurnGuard, TurnHolder } from "../chat/chat-service.ts";
import type { ChatRepository } from "../chat/repository.ts";
import type { CompanyClient } from "../company/client.ts";
import type { StreamHub } from "../chat/stream-hub.ts";
import type { TurnRunner } from "../chat/turn-runner.ts";
import type { EngineConfig } from "../config.ts";
import type { ConnectionService } from "../connections/service.ts";
import type { Database } from "../db/client.ts";
import type { FileService } from "../files/service.ts";
import type { KeyStore } from "../keystore/key-store.ts";
import type { SettingsService } from "../settings/service.ts";
import type { UsageRecorder } from "../usage/recorder.ts";
import type { ExecutorHub } from "../executor/hub.ts";
import type { SharedBrowser } from "../executor/mac-browser.ts";
import type { WorkspaceHost } from "../workspace-host/index.ts";

export type AreaContext = {
  config: EngineConfig;
  db: Database;
  keys: KeyStore;
  connections: ConnectionService;
  chat: ChatService;
  repository: ChatRepository;
  runner: TurnRunner;
  hub: StreamHub;
  files: FileService;
  settings: SettingsService;
  usage: UsageRecorder;
  approvals: ApprovalService;
  company: CompanyClient;
  workspace: WorkspaceHost;
  executor: ExecutorHub | null;
  shareBrowser?: (browser: SharedBrowser) => void;
  baseUrl: () => string;
  cliEnv: () => NodeJS.ProcessEnv;
};

export type AreaRoute = { path: string; app: Hono; public?: boolean };

export type AreaModule = {
  routes: AreaRoute[];
  contributors: PromptContributor[];
  turnGuards?: TurnGuard[];
  turnHolders?: TurnHolder[];
  queueKeepers?: QueueKeeper[];
  upgrade?: (request: IncomingMessage, socket: Duplex, head: Buffer) => boolean;
  busyWith?: () => string | null;
  close?: () => void;
};
