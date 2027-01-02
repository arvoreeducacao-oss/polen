import { ArrowUpRightIcon } from "@phosphor-icons/react";
import { PaperPlaneTiltIcon } from "../../components/icons.tsx";
import { useId, type ReactNode } from "react";
import type { AgentMailExchange, AgentPerson, AgentSource } from "@polen/shared";
import { LinkedText } from "../../components/linked-text.tsx";
import type { channelLinks } from "../../components/text-links.ts";
import { formatMessageTime, useI18n } from "../../lib/i18n.tsx";
import { initials } from "../../screens/agents/personal/model.ts";
import { useExchangeRows } from "../../screens/agents/personal/subject-mail.tsx";
import { ConnectorLogo } from "../../screens/personalize/connectors/connector-logo.tsx";
import { feel } from "../touch.ts";

type Channels = ReturnType<typeof channelLinks>;

export function LeadPart({ title, end, children }: { title: string; end?: ReactNode; children?: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <div className="ph-section">
        <h2 id={id}>{title}</h2>
        {end}
      </div>
      {children}
    </section>
  );
}

export function LastMail({ exchange }: { exchange: AgentMailExchange | null }) {
  const { t, locale } = useI18n();
  const rows = useExchangeRows(exchange);
  if (rows.length === 0) return null;
  return (
    <LeadPart title={t("personalAgent.mail.title")}>
      <div className="ph-group ph-led" data-el="last-exchange">
        {rows.map((row) => (
          <div key={row.id} className="ph-item">
            <span className="ph-tile ph-initials" aria-hidden="true">
              {row.person === null ? <PaperPlaneTiltIcon size={20} weight="fill" /> : initials(row.person)}
            </span>
            <span className="ph-grow">
              <span className="ph-item-title">{row.text}</span>
              <span className="ph-item-line">
                {formatMessageTime(locale, row.at)}
                {row.open ? `, ${row.open}` : null}
              </span>
            </span>
          </div>
        ))}
      </div>
    </LeadPart>
  );
}

function SourceRow({ source, channels }: { source: AgentSource; channels: Channels }) {
  const where = source.detail ? `${source.app} · ${source.detail}` : source.app;
  const tile = (
    <span className="ph-tile" aria-hidden="true">
      <ConnectorLogo name={source.app} size={20} />
    </span>
  );
  if (source.url)
    return (
      <a
        className="ph-item"
        href={source.url}
        target="_blank"
        rel="noopener noreferrer"
        draggable={false}
        onClick={() => feel("tap")}
        data-el="subject-source"
      >
        {tile}
        <span className="ph-grow">
          <span className="ph-item-title ph-cut">{source.title}</span>
          <span className="ph-item-line ph-cut">{where}</span>
        </span>
        <ArrowUpRightIcon size={18} weight="bold" className="ph-faint" aria-hidden="true" />
      </a>
    );
  return (
    <div className="ph-item" data-el="subject-source">
      {tile}
      <span className="ph-grow">
        <span className="ph-item-title">
          <LinkedText text={source.title} channels={channels} />
        </span>
        <span className="ph-item-line">
          <LinkedText text={where} channels={channels} />
        </span>
      </span>
    </div>
  );
}

export function Sources({ sources, channels }: { sources: AgentSource[]; channels: Channels }) {
  const { t } = useI18n();
  if (sources.length === 0) return null;
  return (
    <LeadPart title={t("personalAgent.panel.sources")}>
      <div className="ph-led" data-el="subject-sources">
        {sources.map((source) => (
          <SourceRow key={`${source.app}-${source.title}`} source={source} channels={channels} />
        ))}
      </div>
    </LeadPart>
  );
}

export function People({ people, channels }: { people: AgentPerson[]; channels: Channels }) {
  const { t } = useI18n();
  if (people.length === 0) return null;
  return (
    <LeadPart title={t("personalAgent.panel.people")}>
      <div className="ph-led" data-el="subject-people">
        {people.map((person) => (
          <div key={person.name} className="ph-item">
            <span className="ph-tile ph-initials" aria-hidden="true">
              {initials(person.name)}
            </span>
            <span className="ph-grow">
              <span className="ph-item-title">{person.name}</span>
              {person.detail ? (
                <span className="ph-item-line">
                  <LinkedText text={person.detail} channels={channels} />
                </span>
              ) : null}
            </span>
          </div>
        ))}
      </div>
    </LeadPart>
  );
}
