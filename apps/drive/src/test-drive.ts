import { createHash, randomBytes } from "node:crypto";
import { deriveDriveKey, deriveServiceKey } from "@polen/identity";
import {
  deriveDesktopDriveKey,
  DeviceCallVerifier,
  deviceHeaders,
  type DeviceRef,
  signDeviceCall,
} from "@polen/identity/device";
import { createDriveApp } from "./app.ts";
import type { DriveAuthDeps } from "./auth.ts";
import type { ScreenRenderer } from "./screen-render.ts";
import { ScreenShots } from "./screen-shots.ts";
import { SlackPreviewImages, deriveSlackPreviewKey } from "./slack-preview-image.ts";
import { UploadTickets, deriveUploadTicketKey } from "./upload-tickets.ts";
import type { DriveBlobRef } from "@polen/shared";
import { MemoryBlobStore, type BlobStore } from "./blob-store.ts";
import { driveKeyResolver } from "./keys.ts";
import type { DriveNotifier } from "./notify.ts";
import type { RoomAgentClient } from "./room-agent.ts";
import { StaticComputerOwners, postgresNonceStore, type ComputerOwners, type Database } from "@polen/service";
import { openTestDatabase } from "./test-database.ts";

export type TestCall = { status: number; json: Record<string, unknown> };

export type TestDownload = { status: number; headers: Headers; bytes: Uint8Array };

export function blobRefOf(bytes: Uint8Array, name: string, mediaType: string): DriveBlobRef {
  return { sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.byteLength, mediaType, name };
}

export type TestDrive = {
  database: Database;
  blobs: BlobStore;
  call: (who: string, method: string, path: string, payload?: unknown) => Promise<TestCall>;
  callFromDesktop: (who: string, desktopId: string, method: string, path: string) => Promise<TestCall>;
  callAsDesktopWithComputerKey: (who: string, desktopId: string, method: string, path: string) => Promise<TestCall>;
  upload: (who: string, sha256: string, bytes: Uint8Array) => Promise<TestCall>;
  download: (who: string, itemId: string, sha256: string) => Promise<TestDownload>;
  rawAs: (who: string, method: string, path: string) => Promise<TestDownload>;
  personId: (who: string) => Promise<string>;
  raw: (path: string, init?: RequestInit) => Promise<Response>;
  fromGateway: (path: string, payload: unknown) => Promise<TestCall>;
  fromOrg: (path: string, payload: unknown, device?: DeviceRef) => Promise<TestCall>;
  fromMeetings: (path: string, payload: unknown) => Promise<TestCall>;
  signAs: (who: string, method: string, target: string, body?: string) => string;
  authDeps: () => DriveAuthDeps;
  close: () => Promise<void>;
};

export const testPublicUrl = "https://polen.northwind.example.com";

export async function openTestDrive(
  people: readonly string[],
  options: {
    now?: () => Date;
    notifier?: DriveNotifier;
    owners?: ComputerOwners;
    agentsDomain?: string;
    renderer?: ScreenRenderer;
    rooms?: RoomAgentClient;
  } = {},
): Promise<TestDrive> {
  const master = randomBytes(32);
  const gatewayKey = deriveServiceKey(master, "gateway");
  const orgKey = deriveServiceKey(master, "drive");
  const meetingsKey = deriveServiceKey(master, "meetings");
  const database = await openTestDatabase();
  const blobs = new MemoryBlobStore();
  const authDeps = (): DriveAuthDeps => ({
    sql: database,
    verifier: new DeviceCallVerifier({ keyFor: driveKeyResolver(master), firstUse: postgresNonceStore(database) }),
    owners:
      options.owners ??
      new StaticComputerOwners(new Map(people.map((who) => [`moss-${who}`, `${who}@northwind.example.com`]))),
    allowedDomains: ["northwind.example.com"],
    ...(options.agentsDomain ? { agentsDomain: options.agentsDomain } : {}),
  });
  const app = createDriveApp({
    ...authDeps(),
    blobs,
    ...(options.renderer
      ? {
          shots: new ScreenShots(database, blobs, options.renderer),
          slackPreviewImages: new SlackPreviewImages({
            sql: database,
            blobs,
            renderer: options.renderer,
            key: deriveSlackPreviewKey(master),
            publicUrl: testPublicUrl,
          }),
        }
      : {}),
    ...(options.notifier ? { notifier: options.notifier } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.rooms ? { rooms: options.rooms } : {}),
    apps: {
      publicUrl: testPublicUrl,
      gatewayCalls: new DeviceCallVerifier({
        keyFor: (device) => (device.kind === "service" && device.name === "gateway" ? gatewayKey : null),
        firstUse: postgresNonceStore(database),
      }),
      uploadTickets: new UploadTickets({ key: deriveUploadTicketKey(master) }),
    },
    meetingCalls: new DeviceCallVerifier({
      keyFor: (device) => (device.kind === "service" && device.name === "meetings" ? meetingsKey : null),
      firstUse: postgresNonceStore(database),
    }),
    orgCalls: new DeviceCallVerifier({
      keyFor: (device) => (device.kind === "service" && device.name === "org" ? orgKey : null),
      firstUse: postgresNonceStore(database),
    }),
  });

  const send = (
    who: string,
    method: string,
    path: string,
    body: string | Uint8Array,
    contentType: string,
    desktopId?: string,
    withComputerKey = false,
  ) => {
    const target = `/drive/api${path}`;
    const computer = `moss-${who}`;
    const device: DeviceRef = desktopId
      ? { kind: "desktop", computer, id: desktopId }
      : { kind: "computer", name: computer };
    return app.request(`http://drive.test${target}`, {
      method,
      ...(body.length === 0 ? {} : { body }),
      headers: {
        "content-type": contentType,
        ...deviceHeaders(
          signDeviceCall({
            key:
              device.kind === "desktop" && !withComputerKey
                ? deriveDesktopDriveKey(master, device)
                : deriveDriveKey(master, computer),
            device,
            method,
            target,
            body,
          }),
        ),
      },
    });
  };

  const call: TestDrive["call"] = async (who, method, path, payload) => {
    const body = payload === undefined ? "" : JSON.stringify(payload);
    const response = await send(who, method, path, body, "application/json");
    return { status: response.status, json: (await response.json()) as Record<string, unknown> };
  };

  const callFromDesktop: TestDrive["callFromDesktop"] = async (who, desktopId, method, path) => {
    const response = await send(who, method, path, "", "application/json", desktopId);
    return { status: response.status, json: (await response.json()) as Record<string, unknown> };
  };

  const callAsDesktopWithComputerKey: TestDrive["callAsDesktopWithComputerKey"] = async (
    who,
    desktopId,
    method,
    path,
  ) => {
    const response = await send(who, method, path, "", "application/json", desktopId, true);
    return { status: response.status, json: (await response.json()) as Record<string, unknown> };
  };

  const upload: TestDrive["upload"] = async (who, sha256, bytes) => {
    const response = await send(who, "PUT", `/blobs/${sha256}`, bytes, "application/octet-stream");
    return { status: response.status, json: (await response.json()) as Record<string, unknown> };
  };

  const download: TestDrive["download"] = async (who, itemId, sha256) => {
    const response = await send(who, "GET", `/items/${itemId}/blobs/${sha256}`, "", "application/json");
    return { status: response.status, headers: response.headers, bytes: new Uint8Array(await response.arrayBuffer()) };
  };

  const rawAs: TestDrive["rawAs"] = async (who, method, path) => {
    const response = await send(who, method, path, "", "application/json");
    return { status: response.status, headers: response.headers, bytes: new Uint8Array(await response.arrayBuffer()) };
  };

  const personId: TestDrive["personId"] = async (who) => {
    await call(who, "GET", "/me");
    const result = await database.query<{ id: string }>("SELECT id FROM people WHERE email = $1", [
      `${who}@northwind.example.com`,
    ]);
    const id = result.rows[0]?.id;
    if (!id) throw new Error(`no person for ${who}`);
    return id;
  };

  const raw: TestDrive["raw"] = (path, init) => Promise.resolve(app.request(`http://drive.test${path}`, init));

  const fromGateway: TestDrive["fromGateway"] = async (path, payload) => {
    const body = JSON.stringify(payload);
    const response = await app.request(`http://drive.test${path}`, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        ...deviceHeaders(
          signDeviceCall({
            key: gatewayKey,
            device: { kind: "service", name: "gateway" },
            method: "POST",
            target: path,
            body,
          }),
        ),
      },
    });
    return { status: response.status, json: (await response.json()) as Record<string, unknown> };
  };

  const fromOrg: TestDrive["fromOrg"] = async (path, payload, device = { kind: "service", name: "org" }) => {
    const body = JSON.stringify(payload);
    const response = await app.request(`http://drive.test${path}`, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        ...deviceHeaders(signDeviceCall({ key: orgKey, device, method: "POST", target: path, body })),
      },
    });
    return { status: response.status, json: (await response.json()) as Record<string, unknown> };
  };

  const fromMeetings: TestDrive["fromMeetings"] = async (path, payload) => {
    const body = JSON.stringify(payload);
    const response = await app.request(`http://drive.test${path}`, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        ...deviceHeaders(
          signDeviceCall({
            key: meetingsKey,
            device: { kind: "service", name: "meetings" },
            method: "POST",
            target: path,
            body,
          }),
        ),
      },
    });
    return { status: response.status, json: (await response.json()) as Record<string, unknown> };
  };

  const signAs: TestDrive["signAs"] = (who, method, target, body = "") => {
    const computer = `moss-${who}`;
    return signDeviceCall({
      key: deriveDriveKey(master, computer),
      device: { kind: "computer", name: computer },
      method,
      target,
      body,
    });
  };

  return {
    database,
    blobs,
    raw,
    fromGateway,
    fromOrg,
    fromMeetings,
    signAs,
    authDeps,
    call,
    callFromDesktop,
    callAsDesktopWithComputerKey,
    upload,
    download,
    rawAs,
    personId,
    close: () => database.close(),
  };
}
