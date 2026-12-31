import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate } from "react-router";
import { agentVoicePath } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useAgentVoice } from "../../screens/agents/voice/api.ts";
import { agentDestination, barAt } from "../destinations.ts";
import { feel } from "../touch.ts";
import { callNow, noCallNow, onCall, placeCall, type CallNow } from "./agent-call.ts";
import { appCall, appLacksAgentCall, insideApp, onAppCall } from "./app-call.ts";

const appArrivesMs = 2_500;

export function useCallNow(): CallNow {
  return useSyncExternalStore(onCall, callNow, noCallNow);
}

const appReachesAgent = () => appCall() !== null;

export function useAppCalls(): boolean {
  return useSyncExternalStore(onAppCall, appReachesAgent, appReachesAgent);
}

function useAppLacksAgentCall(): boolean {
  return useSyncExternalStore(onAppCall, appLacksAgentCall, appLacksAgentCall);
}

export function useAppMayCall(): boolean {
  const lacks = useAppLacksAgentCall();
  const [waits, setWaits] = useState(insideApp);
  useEffect(() => {
    if (!waits) return;
    const timer = window.setTimeout(() => setWaits(false), appArrivesMs);
    return () => window.clearTimeout(timer);
  }, [waits]);
  return waits && !lacks;
}

export function useCanCall(): boolean {
  const calls = useAppCalls();
  const talksOnPage = useAppLacksAgentCall();
  const voice = useAgentVoice().data?.voice;
  return (calls || talksOnPage) && voice?.available === true && voice.agentOn;
}

export function usePlaceCall(): (messageId?: string) => void {
  const { t, locale } = useI18n();
  return useCallback(
    (messageId) => void placeCall({ title: t("phone.agentCall.title"), locale, ...(messageId ? { messageId } : {}) }),
    [t, locale],
  );
}

export type CallCameFrom = { cameFrom: string };

export function useCameToCall(): boolean {
  const { state } = useLocation();
  return typeof state === "object" && state !== null && "cameFrom" in state;
}

export function useOpenCall(): () => void {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const place = usePlaceCall();
  return useCallback(() => {
    if (!appCall() || callNow().kind === "live") feel("tap");
    else {
      feel("hold");
      place();
    }
    void navigate(agentVoicePath, { state: { cameFrom: pathname } satisfies CallCameFrom });
  }, [navigate, pathname, place]);
}

export function useCallGoesOn(): boolean {
  const { kind } = useCallNow();
  const { pathname } = useLocation();
  return (kind === "live" || kind === "calling") && pathname !== agentVoicePath;
}

export function useRoomHoldsCall(): boolean {
  const goesOn = useCallGoesOn();
  const location = useLocation();
  const bar = barAt(location);
  return goesOn && (bar === null || bar.id === agentDestination.id);
}
