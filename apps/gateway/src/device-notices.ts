import { deriveServiceKey } from "@polen/identity";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import {
  maxNoticeAboutChars,
  notificationsPath,
  type ComputerNoticeEvent,
  type LinkedDeviceKind,
  type ServiceNotification,
} from "@polen/shared";
import type { PushMessage } from "./push/sender.ts";
import type { WebSession } from "./sessions.ts";

export type DeviceNotice = { email: string; device: { id: string; kind: LinkedDeviceKind; name: string }; at: Date };

export type DeviceNotifier = (notice: DeviceNotice) => void;

export type ComputerNotifier = (computer: string, message: PushMessage) => void;

export const noDeviceNotices: DeviceNotifier = () => undefined;

type OrgNotifierOptions = {
  orgUrl: string;
  orgMasterKey: Buffer;
  fetch?: typeof fetch;
  timeoutMs?: number;
  log?: (line: string) => void;
};

function orgNotifier(options: OrgNotifierOptions, what: string): (event: ServiceNotification) => void {
  const origin = new URL(options.orgUrl).origin;
  const key = deriveServiceKey(options.orgMasterKey, "gateway");
  const fetchImpl = options.fetch ?? fetch;
  const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const post = async (event: ServiceNotification) => {
    const body = JSON.stringify(event);
    try {
      const response = await fetchImpl(`${origin}${notificationsPath}`, {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          ...deviceHeaders(
            signDeviceCall({
              key,
              device: { kind: "service", name: "gateway" },
              method: "POST",
              target: notificationsPath,
              body,
            }),
          ),
        },
        redirect: "error",
        signal: AbortSignal.timeout(options.timeoutMs ?? 5000),
      });
      if (!response.ok) log(`polen-gateway: the organization service refused a ${what} notice (${response.status})`);
    } catch {
      log(`polen-gateway: the organization service did not take a ${what} notice`);
    }
  };
  return (event) => {
    void post(event);
  };
}

export function orgDeviceNotifier(options: OrgNotifierOptions): DeviceNotifier {
  const send = orgNotifier(options, "device");
  return (notice) =>
    send({
      kind: "device_linked",
      email: notice.email,
      device: { id: notice.device.id, kind: notice.device.kind, name: notice.device.name.slice(0, 120) },
      at: notice.at.toISOString(),
    });
}

function computerEventOf(message: PushMessage): ComputerNoticeEvent | null {
  if (message.type === "approval") return "approval_waiting";
  if (message.type === "agent") return message.callBack ? "agent_called" : null;
  if (message.type !== "task") return null;
  if (message.outcome === "done") return "task_finished";
  return message.outcome === "error" ? "task_failed" : null;
}

export function orgComputerNotifier(options: OrgNotifierOptions): ComputerNotifier {
  const send = orgNotifier(options, "computer");
  return (computer, message) => {
    const event = computerEventOf(message);
    if (!event) return;
    send({
      kind: "computer_notice",
      computer,
      event,
      reference: message.tag,
      path: message.url,
      ...(message.callBack ? { about: message.body.slice(0, maxNoticeAboutChars), callBack: message.callBack } : {}),
    });
  };
}

export function isNewDevice(earlier: readonly WebSession[], session: WebSession): boolean {
  if (earlier.length === 0) return false;
  return !earlier.some(
    (item) =>
      item.id !== session.id &&
      item.agent === session.agent &&
      item.os === session.os &&
      item.mobile === session.mobile,
  );
}
