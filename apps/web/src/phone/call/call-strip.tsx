import { MicrophoneIcon, MicrophoneSlashIcon, PhoneDisconnectIcon } from "../../components/icons.tsx";
import { useLayoutEffect } from "react";
import { Link, useLocation } from "react-router";
import { agentVoicePath } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { RastroSeal } from "../../components/rastro.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { barAt } from "../destinations.ts";
import { feel } from "../touch.ts";
import { hangUp, shownIn, type CallNow } from "./agent-call.ts";
import { appCall, type AppCallView } from "./app-call.ts";
import { CallClock } from "./call-clock.tsx";
import { useCallGoesOn, useCallNow, type CallCameFrom } from "./use-call.ts";
import "./call-strip.css";

function stripLine(view: AppCallView): MessageKey | null {
  const shown = shownIn(view);
  if (view.state === "returning") return "phoneScreens.call.returning";
  if (shown.cards.length > 0) return "phoneScreens.needs.title";
  if (view.muted) return "phoneScreens.call.muted";
  return shown.phase === "working" ? "phoneScreens.call.working" : null;
}

export function CallStripView({ now }: { now: Extract<CallNow, { kind: "live" | "calling" }> }) {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const view = now.kind === "live" ? now.view : null;
  const line = view && stripLine(view);
  return (
    <div className="ph-call-strip ph-glass" role="group" aria-label={t("phone.agentCall.title")} data-el="call-strip">
      <Link
        to={agentVoicePath}
        state={{ cameFrom: pathname } satisfies CallCameFrom}
        aria-label={t("phoneScreens.call.back")}
        draggable={false}
        onClick={() => feel("tap")}
      >
        <RastroSeal size={40} radius={999} />
        <span className="ph-grow">
          <span className="ph-call-strip-name ph-cut">{t("phone.agentCall.title")}</span>
          <span className="ph-call-strip-line ph-cut">
            {view?.startedAt === undefined ? t("phoneScreens.call.calling") : <CallClock from={view.startedAt} />}
            {line ? `, ${t(line)}` : null}
          </span>
        </span>
      </Link>
      {view ? (
        <button
          type="button"
          aria-label={t("phoneScreens.call.mute")}
          aria-pressed={view.muted}
          onClick={() => {
            feel("pick");
            appCall()?.mute(!view.muted);
          }}
        >
          {view.muted ? (
            <MicrophoneSlashIcon size={22} weight="fill" aria-hidden="true" />
          ) : (
            <MicrophoneIcon size={22} weight="bold" aria-hidden="true" />
          )}
        </button>
      ) : null}
      <button
        type="button"
        className="end"
        aria-label={t("phoneScreens.call.hangUp")}
        onClick={() => {
          feel("hold");
          hangUp();
        }}
      >
        <PhoneDisconnectIcon size={22} weight="fill" aria-hidden="true" />
      </button>
    </div>
  );
}

let rooms = 0;

export function RoomCallStrip() {
  const now = useCallNow();
  useLayoutEffect(() => {
    rooms += 1;
    document.documentElement.dataset.callRoom = "";
    return () => {
      rooms -= 1;
      if (rooms === 0) delete document.documentElement.dataset.callRoom;
    };
  }, []);
  return now.kind === "live" || now.kind === "calling" ? <CallStripView now={now} /> : null;
}

export function FloatingCallStrip() {
  const now = useCallNow();
  const goesOn = useCallGoesOn();
  const bar = barAt(useLocation()) !== null;
  useLayoutEffect(() => {
    if (!goesOn) return;
    document.documentElement.dataset.call = "";
    return () => {
      delete document.documentElement.dataset.call;
    };
  }, [goesOn]);
  if (!goesOn || (now.kind !== "live" && now.kind !== "calling")) return null;
  return (
    <div className="ph-call-float" data-bar={bar}>
      <CallStripView now={now} />
    </div>
  );
}
