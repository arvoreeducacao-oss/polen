import { ArrowLeftIcon, CaretRightIcon, PauseIcon, PlayIcon, XIcon } from "@phosphor-icons/react";
import { LockSimpleIcon, SearchIcon } from "../../../components/icons.tsx";
import { useState } from "react";
import { Link } from "react-router";
import {
  samePlace,
  type AgentPostPlace,
  type AgentSchedule,
  type CatalogConnector,
  type Connector,
  type PersonalAgentState,
} from "@polen/shared";
import { EmptyState, ErrorState, Loading } from "../../../components/states.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { ConnectorLogo } from "../../personalize/connectors/connector-logo.tsx";
import { useConnectFromCatalog, useConnectors } from "../../personalize/api.ts";
import { agentConnectors, agentHourChoices, connectorNeed } from "./agent-connectors.ts";
import { usePersonalAgent, useUpdateAgent } from "./api.ts";
import { ConnectorAbilities } from "./connector-abilities.tsx";
import "./personal-agent.css";

function ConnectedRow({ connector, everyHours }: { connector: Connector; everyHours: number }) {
  const { t } = useI18n();
  const need = connectorNeed(connector);
  const badge =
    need === "off"
      ? { text: t("personalAgent.settings.connectorOff"), tone: "" }
      : need === "signIn"
        ? { text: t("personalAgent.settings.signIn"), tone: "warn" }
        : { text: t("personalAgent.settings.every", { hours: everyHours }), tone: "" };
  return (
    <Link
      to={`/settings/connectors?selected=${encodeURIComponent(connector.id)}`}
      className="pa-cn"
      data-el={`connector-${connector.id}`}
    >
      <span className="pa-cn-tile">
        <ConnectorLogo name={connector.name} catalogId={connector.catalogId} url={connector.url} size={18} />
      </span>
      <span className="pa-cn-text">
        <span className="pa-cn-name">{connector.name}</span>
        <span className="pa-cn-line">
          <ConnectorAbilities connector={connector} />
        </span>
      </span>
      <span className={`pa-cn-badge ${badge.tone}`}>{badge.text}</span>
      <CaretRightIcon size={14} weight="bold" aria-hidden="true" />
    </Link>
  );
}

function AvailableRow({ entry }: { entry: CatalogConnector }) {
  const { t } = useI18n();
  const connect = useConnectFromCatalog();
  return (
    <div className="pa-cn available" data-el={`available-${entry.id}`}>
      <span className="pa-cn-tile">
        <ConnectorLogo name={entry.name} catalogId={entry.id} url={entry.url} size={18} />
      </span>
      <span className="pa-cn-text">
        <span className="pa-cn-name">{entry.name}</span>
        {connect.isError ? (
          <span className="pa-cn-line err" role="alert">
            {t("personalAgent.settings.connectFailed")}
          </span>
        ) : null}
      </span>
      <button
        type="button"
        className="pa-cn-connect"
        disabled={connect.isPending}
        onClick={() => connect.mutate(entry)}
      >
        {t("personalAgent.settings.connect")}
      </button>
    </div>
  );
}

function ScheduleBox({ agent }: { agent: PersonalAgentState }) {
  const { t } = useI18n();
  const update = useUpdateAgent();
  const save = (patch: Partial<AgentSchedule>) => update.mutate({ schedule: { ...agent.schedule, ...patch } });
  return (
    <div className="pa-sb" data-el="schedule">
      <div className="pa-sb-title">{t("personalAgent.settings.when")}</div>
      <label className="pa-sb-row">
        {t("personalAgent.settings.brief")}
        <input
          type="time"
          className="pa-sb-input"
          value={agent.schedule.briefTime}
          disabled={update.isPending}
          onChange={(event) => {
            if (/^\d{2}:\d{2}$/.test(event.target.value)) save({ briefTime: event.target.value });
          }}
        />
      </label>
      <label className="pa-sb-row">
        {t("personalAgent.settings.checks")}
        <select
          className="pa-sb-input"
          value={agent.schedule.everyHours}
          disabled={update.isPending}
          onChange={(event) => save({ everyHours: Number(event.target.value) })}
        >
          {agentHourChoices.map((hours) => (
            <option key={hours} value={hours}>
              {t("personalAgent.settings.everyOption", { hours })}
            </option>
          ))}
        </select>
      </label>
      <label className="pa-sb-row">
        {t("personalAgent.settings.last")}
        <input
          type="time"
          className="pa-sb-input"
          value={agent.schedule.lastTime}
          disabled={update.isPending}
          onChange={(event) => {
            if (/^\d{2}:\d{2}$/.test(event.target.value)) save({ lastTime: event.target.value });
          }}
        />
      </label>
      <label className="pa-sb-row">
        {t("personalAgent.settings.weekend")}
        <select
          className="pa-sb-input"
          value={agent.schedule.weekend}
          disabled={update.isPending}
          onChange={(event) => save({ weekend: event.target.value === "same" ? "same" : "rest" })}
        >
          <option value="rest">{t("personalAgent.settings.weekendRest")}</option>
          <option value="same">{t("personalAgent.settings.weekendSame")}</option>
        </select>
      </label>
      {update.isError ? (
        <p className="help err" role="alert">
          {t("personalAgent.settings.saveFailed")}
        </p>
      ) : null}
    </div>
  );
}

function ChannelsBox({ agent }: { agent: PersonalAgentState }) {
  const { t } = useI18n();
  const update = useUpdateAgent();
  const remove = (place: AgentPostPlace) =>
    update.mutate({ postsAlone: agent.postsAlone.filter((kept) => !samePlace(kept, place)) });
  return (
    <div className="pa-sb" data-el="posts-alone">
      <div className="pa-sb-title">{t("personalAgent.settings.channels")}</div>
      {agent.postsAlone.length === 0 ? (
        <p className="pa-quiet">
          {t("personalAgent.settings.channelsEmpty", { label: t("personalAgent.card.alwaysChannel") })}
        </p>
      ) : (
        <>
          <p className="pa-quiet">{t("personalAgent.settings.channelsHint")}</p>
          <ul className="pa-ch-list">
            {agent.postsAlone.map((place) => {
              const channel = place.name ? `#${place.name}` : place.channelId;
              return (
                <li key={`${place.connector}\u0000${place.channelId}`} className="pa-ch">
                  <span className="pa-ch-text">
                    <b>{channel}</b>
                    {place.app}
                  </span>
                  <button
                    type="button"
                    className="pa-ch-remove"
                    disabled={update.isPending}
                    aria-label={t("personalAgent.settings.channelRemove", { channel })}
                    title={t("personalAgent.settings.channelRemove", { channel })}
                    onClick={() => remove(place)}
                  >
                    <XIcon size={14} weight="bold" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {update.isError ? (
        <p className="help err" role="alert">
          {t("personalAgent.settings.saveFailed")}
        </p>
      ) : null}
    </div>
  );
}

function SpendBox({ agent }: { agent: PersonalAgentState }) {
  const { t, locale } = useI18n();
  const update = useUpdateAgent();
  const [cap, setCap] = useState(String(Math.round(agent.capMicros / 1_000_000)));
  const money = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const share = agent.capMicros > 0 ? Math.min(100, Math.round((agent.spentMicros / agent.capMicros) * 100)) : 0;
  const capValue = Number(cap);
  const valid = Number.isInteger(capValue) && capValue >= 1 && capValue <= 1000;
  return (
    <div className="pa-sb" data-el="spend">
      <div className="pa-sb-title">{t("personalAgent.settings.spend")}</div>
      <div className="pa-meter" aria-hidden="true">
        <b style={{ width: `${share}%` }} />
      </div>
      <div className="pa-sb-row plain">
        {t("personalAgent.settings.spendOf", {
          spent: money.format(agent.spentMicros / 1_000_000),
          cap: money.format(agent.capMicros / 1_000_000),
        })}
        <b>{t("personalAgent.settings.pausesAtCap")}</b>
      </div>
      <form
        className="pa-cap"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) update.mutate({ capMicros: capValue * 1_000_000 });
        }}
      >
        <label className="pa-cap-label">
          {t("personalAgent.settings.cap")}
          <input
            className="field"
            type="number"
            inputMode="numeric"
            min={1}
            max={1000}
            step={1}
            value={cap}
            onChange={(event) => setCap(event.target.value)}
          />
        </label>
        <button className="btn sm" type="submit" disabled={!valid || update.isPending}>
          {t("personalAgent.settings.capSave")}
        </button>
      </form>
      {update.isError ? (
        <p className="help err" role="alert">
          {t("personalAgent.settings.saveFailed")}
        </p>
      ) : null}
    </div>
  );
}

export function AgentSettingsScreen() {
  const { t } = useI18n();
  const agent = usePersonalAgent();
  const connectors = useConnectors();
  const update = useUpdateAgent();
  const [query, setQuery] = useState("");

  if (agent.isLoading || connectors.isLoading)
    return (
      <main className="main">
        <Loading />
      </main>
    );
  if (agent.error || !agent.data)
    return (
      <main className="main">
        <ErrorState error={agent.error} onRetry={() => void agent.refetch()} />
      </main>
    );
  const state = agent.data;
  const { all: list, connected, available } = agentConnectors(connectors.data, query);
  const paused = state.status !== "on";

  return (
    <main className="main pa-settings">
      <div className="top b pa-settings-top">
        <Link to="/agents" className="pa-back" aria-label={t("personalAgent.settings.back")}>
          <ArrowLeftIcon size={18} weight="bold" aria-hidden="true" />
        </Link>
        <h1 className="pa-settings-title">{t("personalAgent.settings.title")}</h1>
        <span className="sp" />
        {state.status === "off" ? null : (
          <button
            type="button"
            className="btn sm"
            disabled={update.isPending}
            onClick={() => update.mutate({ status: paused ? "on" : "paused" })}
            data-el="pause-all"
          >
            {paused ? (
              <PlayIcon size={15} weight="bold" aria-hidden="true" />
            ) : (
              <PauseIcon size={15} weight="bold" aria-hidden="true" />
            )}
            {paused ? t("personalAgent.paused.resume") : t("personalAgent.settings.pauseAll")}
          </button>
        )}
      </div>
      <div className="pa-settings-grid">
        <div className="pa-settings-main">
          <label className="pa-search">
            <SearchIcon size={17} weight="bold" aria-hidden="true" />
            <input
              type="search"
              value={query}
              placeholder={t("personalAgent.settings.search")}
              aria-label={t("personalAgent.settings.search")}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {connectors.error ? (
            <ErrorState error={connectors.error} onRetry={() => void connectors.refetch()} />
          ) : (
            <>
              <div className="pa-label">{t("personalAgent.settings.connected", { count: connected.length })}</div>
              {list.length === 0 ? (
                <EmptyState title={t("personalAgent.settings.noConnected")} />
              ) : connected.length === 0 ? (
                <p className="pa-quiet">{t("personalAgent.settings.noMatch")}</p>
              ) : (
                <div className="pa-box" data-el="connected">
                  {connected.map((connector) => (
                    <ConnectedRow key={connector.id} connector={connector} everyHours={state.schedule.everyHours} />
                  ))}
                </div>
              )}
              {available.length > 0 ? (
                <>
                  <div className="pa-label">{t("personalAgent.settings.available")}</div>
                  <div className="pa-box" data-el="available">
                    {available.map((entry) => (
                      <AvailableRow key={entry.id} entry={entry} />
                    ))}
                  </div>
                </>
              ) : null}
            </>
          )}
        </div>
        <aside className="pa-settings-side">
          <ScheduleBox agent={state} />
          <ChannelsBox agent={state} />
          <div className="pa-sb" data-el="locked">
            <div className="pa-lock">
              <LockSimpleIcon size={18} weight="bold" aria-hidden="true" />
              <div>
                <b>{t("personalAgent.settings.lockedTitle")}</b>
                {t("personalAgent.settings.lockedBody")}
              </div>
            </div>
          </div>
          <SpendBox agent={state} />
        </aside>
      </div>
    </main>
  );
}
