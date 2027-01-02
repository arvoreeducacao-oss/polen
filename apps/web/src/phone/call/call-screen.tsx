import { type Icon } from "@phosphor-icons/react";
import {
  KeyboardIcon,
  MicrophoneSlashIcon,
  PhoneDisconnectIcon,
  PhoneIcon,
  SpeakerHighIcon,
  WifiSlashIcon,
} from "../../components/icons.tsx";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import type { AgentCallShown, PersonalAgentState } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { usePersonalAgent, useUpdateAgent } from "../../screens/agents/personal/api.ts";
import { hasPageBehind } from "../back-guard.tsx";
import { agentDestination } from "../destinations.ts";
import { feel } from "../touch.ts";
import { forgetCall, hangUp, justTalked, shownIn, type CallNow, type CallProblem } from "./agent-call.ts";
import { appCall, type AppCallView } from "./app-call.ts";
import { CallCard } from "./call-card.tsx";
import { CallClock } from "./call-clock.tsx";
import { keepOffered, offersToCall } from "./call-offer.ts";
import { CallStage } from "./call-stage.tsx";
import { useAppMayCall, useCallNow, usePlaceCall } from "./use-call.ts";

export function callLine(view: AppCallView, shown: AgentCallShown): MessageKey | null {
  if (view.state === "returning") return "phoneScreens.call.returning";
  if (view.muted) return "phoneScreens.call.muted";
  if (view.weak) return "phoneScreens.call.weak";
  if (shown.cards.at(-1)?.needsScreen) return "phoneScreens.call.needsTouch";
  if (shown.phase === "working") return "phoneScreens.call.working";
  return shown.phase === "listening" ? "phoneScreens.call.speakNow" : null;
}

export function isTalking(view: AppCallView): boolean {
  return view.state === "answered" || view.state === "returning";
}

function CallWords({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text]);
  return (
    <div ref={box} className="ph-call-words" data-el="call-words">
      <p>{text}</p>
    </div>
  );
}

function CallStatus({ view, shown }: { view: AppCallView; shown: AgentCallShown }) {
  const { t } = useI18n();
  const line = callLine(view, shown);
  const Shape = view.state === "returning" || view.weak ? WifiSlashIcon : view.muted ? MicrophoneSlashIcon : null;
  return (
    <p className="ph-call-status" data-strong={view.muted || undefined} role="status">
      {line && Shape ? <Shape size={18} weight="fill" aria-hidden="true" /> : null}
      {line ? t(line) : null}
    </p>
  );
}

function Key({
  icon: Shape,
  label,
  on,
  end,
  disabled,
  onPress,
}: {
  icon: Icon;
  label: string;
  on?: boolean;
  end?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      className={end ? "ph-call-key end" : "ph-call-key"}
      aria-pressed={on}
      disabled={disabled}
      onClick={onPress}
    >
      <span className="ph-call-round">
        <Shape size={28} weight="fill" aria-hidden="true" />
      </span>
      {label}
    </button>
  );
}

function CallKeys({ view, onType }: { view: AppCallView | null; onType: () => void }) {
  const { t } = useI18n();
  return (
    <div className="ph-call-keys">
      <Key
        icon={MicrophoneSlashIcon}
        label={t("phoneScreens.call.mute")}
        on={view?.muted ?? false}
        disabled={!view}
        onPress={() => {
          feel("pick");
          appCall()?.mute(!view?.muted);
        }}
      />
      <Key
        icon={SpeakerHighIcon}
        label={t("phoneScreens.call.speaker")}
        on={view?.speaker ?? false}
        disabled={!view}
        onPress={() => {
          feel("pick");
          appCall()?.speaker(!view?.speaker);
        }}
      />
      <Key icon={KeyboardIcon} label={t("phoneScreens.call.type")} onPress={onType} />
      <Key
        icon={PhoneDisconnectIcon}
        label={t("phoneScreens.call.hangUp")}
        end
        onPress={() => {
          feel("hold");
          hangUp();
        }}
      />
    </div>
  );
}

export function LiveCall({
  view,
  onLeave,
  onType,
}: {
  view: AppCallView | null;
  onLeave: () => void;
  onType: () => void;
}) {
  const { t } = useI18n();
  const shown = shownIn(view);
  const talking = view !== null && isTalking(view);
  const card = talking ? shown.cards.at(-1) : undefined;
  return (
    <CallStage
      phase={talking ? shown.phase : "calling"}
      crowded={card !== undefined}
      under={
        talking && view.startedAt !== undefined ? <CallClock from={view.startedAt} /> : t("phoneScreens.call.calling")
      }
      onLeave={onLeave}
    >
      {talking ? <CallWords text={shown.words} /> : null}
      {talking ? <CallStatus view={view} shown={shown} /> : null}
      {card ? <CallCard key={card.id} card={card} count={shown.cards.length} /> : null}
      <CallKeys view={view} onType={onType} />
    </CallStage>
  );
}

const needsAnotherHand: ReadonlySet<CallProblem> = new Set(["agent_off", "auth", "no_connection", "not_allowed"]);

function problemText(problem: CallProblem): { title: MessageKey; help: MessageKey } {
  switch (problem) {
    case "dropped":
      return { title: "phoneScreens.call.dropped", help: "phoneScreens.call.droppedHelp" };
    case "microphone":
      return { title: "phoneScreens.call.microphone", help: "phoneScreens.call.microphoneHelp" };
    case "otherCall":
      return { title: "phoneScreens.call.otherCall", help: "phoneScreens.call.otherCallHelp" };
    case "offline":
      return { title: "phoneScreens.offline", help: "phoneScreens.call.offlineHelp" };
    case "failed":
      return { title: "phoneScreens.call.failed", help: "phoneScreens.call.failedHelp" };
    default:
      return { title: "phoneScreens.call.failed", help: `personalAgent.voice.error.${problem}` };
  }
}

export function BrokenCall({
  view,
  problem,
  onLeave,
  onAgain,
}: {
  view: AppCallView | null;
  problem: CallProblem;
  onLeave: () => void;
  onAgain: () => void;
}) {
  const { t } = useI18n();
  const { title, help } = problemText(problem);
  const talked = view?.startedAt !== undefined;
  return (
    <CallStage
      phase="still"
      under={talked && view.startedAt !== undefined ? <CallClock from={view.startedAt} until={view.endedAt} /> : null}
    >
      <div className="ph-call-note" role="alert">
        <h2>{t(title)}</h2>
        <p>{t(help)}</p>
      </div>
      <div className="ph-call-answers ph-call-last">
        <button
          type="button"
          className={needsAnotherHand.has(problem) ? "go wide" : undefined}
          onClick={() => {
            feel("tap");
            onLeave();
          }}
        >
          {t(talked ? "phoneScreens.call.read" : "phoneScreens.call.openAgent")}
        </button>
        {problem === "microphone" ? (
          <button
            type="button"
            className="go"
            onClick={() => {
              feel("tap");
              appCall()?.openSettings();
            }}
          >
            {t("phoneScreens.call.settings")}
          </button>
        ) : needsAnotherHand.has(problem) ? null : (
          <button
            type="button"
            className="go"
            onClick={() => {
              feel("hold");
              onAgain();
            }}
          >
            {t("phoneScreens.call.again")}
          </button>
        )}
      </div>
    </CallStage>
  );
}

function OfferToCall({ agent, onDone }: { agent: PersonalAgentState; onDone: () => void }) {
  const { t } = useI18n();
  const update = useUpdateAgent();
  const { from, until } = agent.calls;
  return (
    <CallStage phase="still">
      <div className="ph-call-note">
        <h2>{t("phoneScreens.call.offer")}</h2>
        <p>{t("phoneScreens.call.offerHelp", { from, until })}</p>
        {update.isError ? <p role="alert">{t("personalAgent.settings.saveFailed")}</p> : null}
      </div>
      <div className="ph-call-answers ph-call-last">
        <button
          type="button"
          onClick={() => {
            feel("tap");
            onDone();
          }}
        >
          {t("personalAgent.card.notNow")}
        </button>
        <button
          type="button"
          className="go"
          disabled={update.isPending}
          onClick={() =>
            update.mutate(
              { calls: { ...agent.calls, enabled: true } },
              {
                onSuccess: () => {
                  feel("done");
                  onDone();
                },
                onError: () => feel("wrong"),
              },
            )
          }
        >
          {t("phoneScreens.call.offerYes")}
        </button>
      </div>
    </CallStage>
  );
}

function ReadyToCall({ onLeave, onPlace }: { onLeave: () => void; onPlace: () => void }) {
  const { t } = useI18n();
  return (
    <CallStage phase="still" onLeave={onLeave}>
      <div className="ph-call-answers ph-call-last">
        <button
          type="button"
          className="go wide"
          onClick={() => {
            feel("hold");
            onPlace();
          }}
        >
          <PhoneIcon size={22} weight="fill" aria-hidden="true" />
          {t("phoneScreens.call.place")}
        </button>
      </div>
    </CallStage>
  );
}

const sayParam = "say";

function useCallAsked(now: CallNow): boolean {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const place = usePlaceCall();
  const settling = useAppMayCall();
  const asked = params.get(sayParam);
  const { kind } = now;
  const taken = useRef(false);
  useEffect(() => {
    if (!asked || taken.current || (settling && kind === "none")) return;
    taken.current = true;
    if (kind === "none" && !justTalked(Date.now())) place(asked);
    setParams({}, { replace: true, state: state as unknown });
  }, [asked, settling, kind, place, setParams, state]);
  return asked !== null;
}

function useLeaveCall(): { leave: () => void; type: () => void } {
  const navigate = useNavigate();
  const { state } = useLocation();
  const cameFrom =
    typeof state === "object" && state !== null && "cameFrom" in state ? (state.cameFrom as unknown) : null;
  const left = useRef(false);
  const go = useCallback(
    (back: boolean) => {
      if (left.current) return;
      left.current = true;
      if (back && hasPageBehind(window.history.state)) void navigate(-1);
      else void navigate(agentDestination.path, { replace: true });
    },
    [navigate],
  );
  return {
    leave: useCallback(() => go(true), [go]),
    type: useCallback(() => go(cameFrom === agentDestination.path), [go, cameFrom]),
  };
}

export function AgentCallScreen() {
  const { t } = useI18n();
  const now = useCallNow();
  const asked = useCallAsked(now);
  const place = usePlaceCall();
  const { leave, type } = useLeaveCall();
  const agent = usePersonalAgent().data;
  const [after, setAfter] = useState<"leaving" | "offering" | null>(null);
  const endedWell = now.kind === "over" && now.problem === null;
  const talked = now.kind === "over" && now.view?.startedAt !== undefined;
  useEffect(() => {
    if (!endedWell) return;
    if (talked && offersToCall(agent)) {
      keepOffered();
      setAfter("offering");
    } else {
      setAfter("leaving");
      leave();
    }
    forgetCall();
  }, [endedWell, talked, agent, leave]);
  if (now.kind === "live" || now.kind === "calling")
    return (
      <LiveCall
        view={now.kind === "live" ? now.view : null}
        onLeave={() => {
          feel("tap");
          leave();
        }}
        onType={() => {
          feel("tap");
          type();
        }}
      />
    );
  if (now.kind === "over" && now.problem)
    return (
      <BrokenCall
        view={now.view}
        problem={now.problem}
        onLeave={() => {
          forgetCall();
          type();
        }}
        onAgain={() => {
          forgetCall();
          place();
        }}
      />
    );
  if (asked) return <CallStage phase="calling" under={t("phoneScreens.call.calling")} />;
  if (after === "offering" && agent) return <OfferToCall agent={agent} onDone={leave} />;
  if (now.kind === "over" || after) return <CallStage phase="still" />;
  return (
    <ReadyToCall
      onLeave={() => {
        feel("tap");
        leave();
      }}
      onPlace={() => place()}
    />
  );
}
