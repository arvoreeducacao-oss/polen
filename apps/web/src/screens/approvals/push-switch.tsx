import { CircleNotchIcon } from "@phosphor-icons/react";
import { BellIcon, BellSlashIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api.ts";
import { insideApp } from "../../lib/give-file.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { keys } from "../../lib/queries.ts";

export type PushState = "hidden" | "checking" | "install" | "off" | "on" | "blocked" | "working" | "failed";

export function applicationServerKey(base64: string): Uint8Array<ArrayBuffer> {
  const padded = `${base64}${"=".repeat((4 - (base64.length % 4)) % 4)}`.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function needsHomeScreen(userAgent: string, standalone: boolean): boolean {
  return /iPad|iPhone|iPod/.test(userAgent) && !standalone;
}

export function runningInstalled(): boolean {
  return (
    insideApp() ||
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!pushSupported()) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

export async function closeAnsweredNotifications(pendingIds: string[]): Promise<void> {
  const worker = await registration().catch(() => null);
  if (!worker) return;
  for (const notification of await worker.getNotifications()) {
    if (notification.tag.startsWith("apr_") && !pendingIds.includes(notification.tag)) {
      notification.close();
    }
  }
}

const pushOffKey = "polen-push-off";
const pushAskedKey = "polen-push-asked";

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean): void {
  try {
    if (on) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    return;
  }
}

export type DefaultPushStep = "subscribe" | "ask" | null;

export function defaultPushStep(input: {
  state: PushState;
  permission: NotificationPermission | null;
  turnedOff: boolean;
  asked: boolean;
}): DefaultPushStep {
  if (input.state !== "off" || input.turnedOff) return null;
  if (input.permission === "granted") return "subscribe";
  if (input.permission === "default" && !input.asked) return "ask";
  return null;
}

export function usePushNotifications() {
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const server = me.data?.mode === "server";
  const key = useQuery({ queryKey: ["push-key"], queryFn: api.pushKey, enabled: server, retry: false });
  const [state, setState] = useState<PushState>("checking");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const set = (next: PushState) => {
        if (!cancelled) setState(next);
      };
      if (!server || key.isError || !pushSupported()) return set("hidden");
      if (!key.data) return set("checking");
      if (needsHomeScreen(navigator.userAgent, runningInstalled())) return set("install");
      const worker = await registration();
      if (!worker) return set("hidden");
      if (Notification.permission === "denied") return set("blocked");
      set((await worker.pushManager.getSubscription()) ? "on" : "off");
    })();
    return () => {
      cancelled = true;
    };
  }, [server, key.data, key.isError]);

  const publicKey = key.data?.publicKey;

  const turnOn = useCallback(async () => {
    setState("working");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return setState(permission === "denied" ? "blocked" : "off");
      writeFlag(pushOffKey, false);
      const worker = await registration();
      if (!worker || !publicKey) return setState("failed");
      const subscription = await worker.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationServerKey(publicKey),
      });
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return setState("failed");
      await api.subscribePush({ endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } });
      setState("on");
    } catch {
      setState("failed");
    }
  }, [publicKey]);

  const turnOff = useCallback(async () => {
    setState("working");
    try {
      const subscription = await (await registration())?.pushManager.getSubscription();
      if (subscription) {
        await api.unsubscribePush(subscription.endpoint).catch(() => undefined);
        await subscription.unsubscribe();
      }
      writeFlag(pushOffKey, true);
      setState("off");
    } catch {
      setState("failed");
    }
  }, []);

  return { state, turnOn, turnOff };
}

export function useNotificationsOnByDefault(enabled: boolean): void {
  const { state, turnOn } = usePushNotifications();

  useEffect(() => {
    if (!enabled) return;
    const step = defaultPushStep({
      state,
      permission: typeof Notification === "undefined" ? null : Notification.permission,
      turnedOff: readFlag(pushOffKey),
      asked: readFlag(pushAskedKey),
    });
    if (step === "subscribe") {
      void turnOn();
      return;
    }
    if (step !== "ask") return;
    const ask = () => {
      stop();
      writeFlag(pushAskedKey, true);
      void turnOn();
    };
    const stop = () => {
      window.removeEventListener("pointerdown", ask, true);
      window.removeEventListener("keydown", ask, true);
    };
    window.addEventListener("pointerdown", ask, true);
    window.addEventListener("keydown", ask, true);
    return stop;
  }, [enabled, state, turnOn]);
}

export function PushSwitch() {
  const { t } = useI18n();
  const { state, turnOn, turnOff } = usePushNotifications();

  if (state === "hidden" || state === "checking") return null;

  return (
    <div className="card push-switch" role="status">
      {state === "on" ? <BellIcon size={18} className="accent" /> : null}
      {state === "off" || state === "working" ? <BellIcon size={18} className="faint" /> : null}
      {state === "blocked" || state === "install" ? <BellSlashIcon size={18} className="faint" /> : null}
      {state === "failed" ? <WarningCircleIcon size={18} className="faint" /> : null}
      <span className="push-switch-text">
        {state === "on" ? t("approvals.push.on") : null}
        {state === "off" || state === "working" ? t("approvals.push.offHelp") : null}
        {state === "blocked" ? t("approvals.push.blocked") : null}
        {state === "install" ? t("approvals.push.install") : null}
        {state === "failed" ? t("approvals.push.failed") : null}
      </span>
      {state === "off" || state === "failed" || state === "working" ? (
        <button className="btn sm p" disabled={state === "working"} onClick={() => void turnOn()}>
          {state === "working" ? <CircleNotchIcon size={14} className="spin" /> : null}
          {t("approvals.push.turnOn")}
        </button>
      ) : null}
      {state === "on" ? (
        <button className="btn sm g" onClick={() => void turnOff()}>
          {t("approvals.push.turnOff")}
        </button>
      ) : null}
    </div>
  );
}
