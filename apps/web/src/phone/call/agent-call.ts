import {
  agentCallPassPath,
  AgentCallPass,
  AgentCallShown,
  type AgentCallPassBody,
  type AgentVoiceErrorCode,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { ApiError, request } from "../../lib/api.ts";
import { appCall, onAppCall, type AppCallView } from "./app-call.ts";

export type CallProblem = AgentVoiceErrorCode | "dropped" | "failed" | "microphone" | "offline" | "otherCall";

export type CallNow =
  | { kind: "none" }
  | { kind: "calling" }
  | { kind: "live"; view: AppCallView }
  | { kind: "over"; view: AppCallView | null; problem: CallProblem | null };

type Kept = { asking: boolean; id: string | null; problem: CallProblem | null };

const nothing: Kept = { asking: false, id: null, problem: null };
const noCall: CallNow = { kind: "none" };
const calling: CallNow = { kind: "calling" };
const slowestViewMs = 12_000;
const recentCallMs = 10 * 60_000;

const nothingShown: AgentCallShown = { phase: "calling", words: "", said: "", cards: [] };

export function shownIn(view: AppCallView | null): AgentCallShown {
  const shown = AgentCallShown.safeParse(view?.shown);
  return shown.success ? shown.data : nothingShown;
}

function isLive({ state }: AppCallView): boolean {
  return state !== "ended" && state !== "arriving";
}

function problemOf(view: AppCallView): CallProblem | null {
  const { error } = shownIn(view);
  if (error) return error;
  if (view.ended === "microphone") return "microphone";
  if (view.ended === "failed") return view.startedAt === undefined ? "failed" : "dropped";
  return view.ended === "noAnswer" && !view.arrived ? "failed" : null;
}

function lookAt(view: AppCallView | null, { asking, id, problem }: Kept): CallNow {
  if (view && isLive(view)) return { kind: "live", view };
  if (problem) return { kind: "over", view: null, problem };
  if (view?.state === "ended" && view.id === id) return { kind: "over", view, problem: problemOf(view) };
  return asking ? calling : noCall;
}

let kept = nothing;
let seen: AppCallView | null = null;
let now: CallNow = noCall;
let attempt = 0;
let stopWatching: (() => void) | null = null;
const listeners = new Set<() => void>();

function read(): void {
  seen = appCall()?.view ?? null;
  if (seen && isLive(seen)) kept = { ...nothing, id: seen.id };
  else if (kept.asking && seen?.state === "ended" && seen.id === kept.id) kept = { ...kept, asking: false };
  now = lookAt(seen, kept);
}

function look(): void {
  read();
  for (const listener of listeners) listener();
}

function keep(next: Kept): void {
  kept = next;
  look();
}

export function callNow(): CallNow {
  if ((appCall()?.view ?? null) !== seen) read();
  return now;
}

export function noCallNow(): CallNow {
  return noCall;
}

export function onCall(listener: () => void): () => void {
  listeners.add(listener);
  stopWatching ??= onAppCall(look);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stopWatching?.();
    stopWatching = null;
  };
}

export function justTalked(at: number): boolean {
  const view = appCall()?.view;
  return view?.state === "ended" && view.startedAt !== undefined && at - (view.endedAt ?? 0) < recentCallMs;
}

export function forgetCall(): void {
  attempt += 1;
  keep(nothing);
}

export function hangUp(): void {
  if (callNow().kind === "calling") forgetCall();
  appCall()?.hangUp();
}

export async function placeCall({ title, ...wanted }: AgentCallPassBody & { title: string }): Promise<void> {
  const app = appCall();
  const { kind } = callNow();
  if (!app || kind === "live" || kind === "calling") return;
  attempt += 1;
  const mine = attempt;
  const refuse = (problem: CallProblem) => {
    if (mine === attempt) keep({ ...nothing, problem });
  };
  keep({ ...nothing, asking: true });
  let pass: AgentCallPass;
  try {
    pass = AgentCallPass.parse(
      await request<unknown>(agentCallPassPath, { method: "POST", body: JSON.stringify(wanted) }),
    );
  } catch (error) {
    refuse(error instanceof ApiError && error.status === 0 ? "offline" : "failed");
    return;
  }
  if (mine !== attempt) return;
  keep({ asking: true, id: pass.id, problem: null });
  const { id, url, token } = pass;
  const outcome = await app.place({ id, title, subtitle: brand.name, line: { kind: "socket", url, token } });
  if (mine !== attempt) {
    if (outcome === "placed") app.hangUp();
    return;
  }
  if (outcome !== "placed") {
    refuse(outcome === "busy" ? "otherCall" : outcome);
    return;
  }
  setTimeout(() => {
    if (kept.asking) refuse("failed");
  }, slowestViewMs);
}
