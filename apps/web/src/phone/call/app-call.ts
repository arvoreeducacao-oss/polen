import type { AgentCallAnswer } from "@polen/shared";

export type AppCallView = {
  id: string;
  title: string;
  subtitle: string;
  arrived: boolean;
  state: "arriving" | "connecting" | "ringing" | "answered" | "returning" | "ended";
  startedAt?: number;
  endedAt?: number;
  muted: boolean;
  speaker: boolean;
  weak: boolean;
  ended?: "hungUp" | "declined" | "noAnswer" | "taken" | "gone" | "microphone" | "failed";
  shown?: unknown;
};

export type AppCallOutcome = "placed" | "busy" | "microphone" | "failed";

export type AppCall = {
  view: AppCallView | null;
  place: (call: {
    id: string;
    title: string;
    subtitle: string;
    line: { kind: "socket"; url: string; token: string };
  }) => Promise<AppCallOutcome>;
  hangUp: () => void;
  mute: (on: boolean) => void;
  speaker: (on: boolean) => void;
  send: (message: AgentCallAnswer) => void;
  openSettings: () => void;
};

type AppCallBridge = Omit<AppCall, "send"> & Partial<Pick<AppCall, "send">>;

declare global {
  interface Window {
    toolsAppCall?: AppCallBridge;
  }
}

export const appCallReadyEvent = "toolsappcallready";
export const appCallEvent = "toolsappcall";

function reachesAgent(bridge: AppCallBridge): bridge is AppCall {
  return typeof bridge.send === "function";
}

function appBridge(): AppCallBridge | null {
  return typeof window === "undefined" ? null : (window.toolsAppCall ?? null);
}

export function appCall(): AppCall | null {
  const bridge = appBridge();
  return bridge && reachesAgent(bridge) ? bridge : null;
}

export function appLacksAgentCall(): boolean {
  const bridge = appBridge();
  return bridge !== null && !reachesAgent(bridge);
}

export function insideApp(): boolean {
  return typeof window !== "undefined" && window.ReactNativeWebView !== undefined;
}

export function onAppCall(listener: () => void): () => void {
  window.addEventListener(appCallReadyEvent, listener);
  window.addEventListener(appCallEvent, listener);
  return () => {
    window.removeEventListener(appCallReadyEvent, listener);
    window.removeEventListener(appCallEvent, listener);
  };
}
