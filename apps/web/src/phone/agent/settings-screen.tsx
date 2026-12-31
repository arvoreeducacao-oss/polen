import { useState } from "react";
import { useSearchParams } from "react-router";
import type { AgentCallChoices, AgentSchedule } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { agentConnectors, agentHourChoices, connectorNeed } from "../../screens/agents/personal/agent-connectors.ts";
import { useUpdateAgent } from "../../screens/agents/personal/api.ts";
import { useConnectors } from "../../screens/personalize/api.ts";
import { useAppCalls } from "../call/use-call.ts";
import { ChoiceSheet } from "../choice-sheet.tsx";
import { PhoneRoom } from "../room.tsx";
import { GoRow, OpenRow, SwitchRow } from "../rows.tsx";
import { TimeRow } from "../time-row.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { settingsPath } from "./paths.ts";
import { PostPlacesSheet } from "./post-places-sheet.tsx";
import { SettingsConnectors } from "./settings-connectors.tsx";
import { PhoneSettingsLoading } from "./settings-loading.tsx";
import { hourOptions, spendText } from "./settings-text.ts";
import { SpendSheet } from "./spend-sheet.tsx";
import { StoppedCard } from "./stopped-card.tsx";
import { LeadPart } from "./subject-parts.tsx";
import { WithAgent, type ReadyAgent } from "./with-agent.tsx";
import "../asks/asks.css";
import "./agent.css";

const showParam = "show";
const connectorsView = "connectors";

function SaveFailed() {
  const { t } = useI18n();
  return (
    <p className="ph-error" role="alert">
      {t("personalAgent.settings.saveFailed")}
    </p>
  );
}

function Working({ agent, offline }: { agent: ReadyAgent; offline: boolean }) {
  const { t } = useI18n();
  const update = useUpdateAgent();
  const status = (update.isPending ? update.variables.status : undefined) ?? agent.status;
  const on = status === "on";
  return (
    <>
      <div className="ph-group" data-el="agent-on">
        <SwitchRow
          label={t("personalAgent.status.on")}
          line={on ? null : t("personalAgent.paused.lead")}
          on={on}
          disabled={offline || update.isPending}
          onChange={() => update.mutate({ status: on ? "paused" : "on" }, { onError: () => feel("wrong") })}
        />
      </div>
      {update.isError ? <SaveFailed /> : null}
    </>
  );
}

export function Calls({ agent, offline }: { agent: ReadyAgent; offline: boolean }) {
  const { t } = useI18n();
  const update = useUpdateAgent();
  const [choosing, setChoosing] = useState(false);
  const [refused, setRefused] = useState(0);
  const calls = (update.isPending ? update.variables.calls : undefined) ?? agent.calls;
  const save = (patch: Partial<AgentCallChoices>) => {
    const next = { ...calls, ...patch };
    if (next.from >= next.until) {
      feel("wrong");
      showToast({ text: t("phoneScreens.call.settings.order") });
      setRefused((times) => times + 1);
      return;
    }
    update.mutate({ calls: next }, { onError: () => feel("wrong") });
  };
  const reasons = {
    pressing: t("phoneScreens.call.settings.pressing"),
    all: t("phoneScreens.call.settings.all"),
  };
  const reason = calls.onlyPressing ? "pressing" : "all";
  return (
    <LeadPart title={t("phoneScreens.call.settings.title")}>
      <div className="ph-group" data-el="agent-calls">
        <SwitchRow
          label={t("phoneScreens.call.settings.may")}
          on={calls.enabled}
          disabled={offline || update.isPending}
          onChange={() => save({ enabled: !calls.enabled })}
        />
        {calls.enabled ? (
          <>
            <TimeRow
              key={`from-${refused}`}
              label={t("phoneScreens.call.settings.from")}
              value={calls.from}
              disabled={offline}
              onSave={(from) => save({ from })}
            />
            <TimeRow
              key={`until-${refused}`}
              label={t("phoneScreens.call.settings.until")}
              value={calls.until}
              disabled={offline}
              onSave={(until) => save({ until })}
            />
            <OpenRow
              label={t("phoneScreens.call.settings.reason")}
              value={reasons[reason]}
              disabled={offline}
              onOpen={() => setChoosing(true)}
            />
          </>
        ) : null}
      </div>
      {update.isError ? <SaveFailed /> : null}
      {choosing ? (
        <ChoiceSheet
          title={t("phoneScreens.call.settings.reason")}
          options={[
            { value: "pressing", label: reasons.pressing },
            { value: "all", label: reasons.all },
          ]}
          value={reason}
          onPick={(picked) => save({ onlyPressing: picked === "pressing" })}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </LeadPart>
  );
}

function Schedule({ agent, offline }: { agent: ReadyAgent; offline: boolean }) {
  const { t } = useI18n();
  const update = useUpdateAgent();
  const [open, setOpen] = useState<"checks" | "weekend" | null>(null);
  const schedule = (update.isPending ? update.variables.schedule : undefined) ?? agent.schedule;
  const save = (patch: Partial<AgentSchedule>) =>
    update.mutate({ schedule: { ...schedule, ...patch } }, { onError: () => feel("wrong") });
  const every = (hours: number) => t("personalAgent.settings.everyOption", { hours });
  const weekend = {
    rest: t("personalAgent.settings.weekendRest"),
    same: t("personalAgent.settings.weekendSame"),
  };
  const close = () => setOpen(null);
  return (
    <LeadPart title={t("personalAgent.settings.when")}>
      <div className="ph-group" data-el="schedule">
        <TimeRow
          label={t("personalAgent.settings.brief")}
          value={schedule.briefTime}
          disabled={offline}
          onSave={(briefTime) => save({ briefTime })}
        />
        <OpenRow
          label={t("personalAgent.settings.checks")}
          value={every(schedule.everyHours)}
          disabled={offline}
          onOpen={() => setOpen("checks")}
        />
        <TimeRow
          label={t("personalAgent.settings.last")}
          value={schedule.lastTime}
          disabled={offline}
          onSave={(lastTime) => save({ lastTime })}
        />
        <OpenRow
          label={t("personalAgent.settings.weekend")}
          value={weekend[schedule.weekend]}
          disabled={offline}
          onOpen={() => setOpen("weekend")}
        />
      </div>
      {update.isError ? <SaveFailed /> : null}
      {open === "checks" ? (
        <ChoiceSheet
          title={t("personalAgent.settings.checks")}
          options={hourOptions(agentHourChoices, schedule.everyHours).map((hours) => ({
            value: hours,
            label: every(hours),
          }))}
          value={schedule.everyHours}
          onPick={(everyHours) => save({ everyHours })}
          onClose={close}
        />
      ) : null}
      {open === "weekend" ? (
        <ChoiceSheet
          title={t("personalAgent.settings.weekend")}
          options={[
            { value: "rest", label: weekend.rest },
            { value: "same", label: weekend.same },
          ]}
          value={schedule.weekend}
          onPick={(picked) => save({ weekend: picked })}
          onClose={close}
        />
      ) : null}
    </LeadPart>
  );
}

function Reach({ agent, onOpen }: { agent: ReadyAgent; onOpen: (sheet: "places" | "spend") => void }) {
  const { t, plural, locale } = useI18n();
  const connectors = useConnectors();
  const { all } = agentConnectors(connectors.data);
  const outside = all.filter((connector) => connectorNeed(connector) === "signIn").map((connector) => connector.name);
  const places = agent.postsAlone.length;
  return (
    <LeadPart title={t("phoneScreens.agent.settings.reach")}>
      <div className="ph-group" data-el="reach">
        <GoRow
          label={t("settings.connectors")}
          line={outside.length > 0 ? `${t("personalAgent.settings.signIn")}: ${outside.join(", ")}` : null}
          value={connectors.data ? String(all.length) : null}
          to={`${settingsPath}?${showParam}=${connectorsView}`}
        />
        <OpenRow
          label={t("personalAgent.settings.channels")}
          value={
            places === 0
              ? t("phoneScreens.agent.settings.noChannel")
              : plural("phoneScreens.agent.settings.channels", places)
          }
          onOpen={() => onOpen("places")}
        />
        <OpenRow
          label={t("personalAgent.settings.spend")}
          value={t("personalAgent.settings.spendOf", spendText(agent, locale))}
          onOpen={() => onOpen("spend")}
        />
      </div>
      <p className="ph-help ph-locked" data-el="locked">
        <b>{t("personalAgent.settings.lockedTitle")}</b> {t("personalAgent.settings.lockedBody")}
      </p>
    </LeadPart>
  );
}

function Settings({ agent, offline }: { agent: ReadyAgent; offline: boolean }) {
  const { t } = useI18n();
  const appCalls = useAppCalls();
  const [open, setOpen] = useState<"places" | "spend" | null>(null);
  const close = () => setOpen(null);
  return (
    <PhoneRoom key="settings" parent="/agents" className="ph-settings">
      <h1 className="ph-room-name">{t("personalAgent.home")}</h1>
      {agent.status === "on" && agent.overCap ? (
        <div className="ph-asks">
          <StoppedCard agent={agent} onChangeLimit={() => setOpen("spend")} />
        </div>
      ) : null}
      <Working agent={agent} offline={offline} />
      {appCalls ? <Calls agent={agent} offline={offline} /> : null}
      <Schedule agent={agent} offline={offline} />
      <Reach agent={agent} onOpen={setOpen} />
      {open === "places" ? <PostPlacesSheet agent={agent} offline={offline} onClose={close} /> : null}
      {open === "spend" ? <SpendSheet agent={agent} offline={offline} onClose={close} /> : null}
    </PhoneRoom>
  );
}

export function PhoneSettingsScreen() {
  const [params] = useSearchParams();
  const connectors = params.get(showParam) === connectorsView;
  return (
    <WithAgent parent="/agents" loading={<PhoneSettingsLoading />}>
      {(agent, offline) =>
        connectors ? <SettingsConnectors offline={offline} /> : <Settings agent={agent} offline={offline} />
      }
    </WithAgent>
  );
}
