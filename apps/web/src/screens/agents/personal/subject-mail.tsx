import { ArrowUpRightIcon } from "@phosphor-icons/react";
import { EnvelopeSimpleIcon, PaperPlaneTiltIcon } from "../../../components/icons.tsx";
import type { AgentMailExchange } from "@polen/shared";
import { formatMessageTime, useI18n } from "../../../lib/i18n.tsx";
import { initials } from "./model.ts";

export type ExchangeRow = { id: string; at: string; person: string | null; text: string; open: string | null };

export function useExchangeRows(exchange: AgentMailExchange | null): ExchangeRow[] {
  const { t } = useI18n();
  if (!exchange) return [];
  const { sent, received, waitsFor } = exchange;
  return [
    ...(sent
      ? [
          {
            id: "sent",
            at: sent.at,
            person: null,
            text: sent.name
              ? t("personalAgent.mail.youWroteTo", { name: sent.name })
              : t("personalAgent.mail.youWrote"),
            open: waitsFor === "others" ? t("personalAgent.mail.noAnswer") : null,
          },
        ]
      : []),
    ...(received
      ? [
          {
            id: "received",
            at: received.at,
            person: received.name,
            text: t(sent && received.at > sent.at ? "personalAgent.mail.answered" : "personalAgent.mail.wrote", {
              name: received.name,
            }),
            open: waitsFor === "person" ? t("personalAgent.mail.noAnswerFromYou") : null,
          },
        ]
      : []),
  ].sort((a, b) => a.at.localeCompare(b.at));
}

export function LastExchange({ exchange }: { exchange: AgentMailExchange }) {
  const { t, locale } = useI18n();
  const rows = useExchangeRows(exchange);
  if (rows.length === 0) return null;
  return (
    <>
      <div className="pa-label">{t("personalAgent.mail.title")}</div>
      <div className="pa-box" data-el="last-exchange">
        {rows.map((row) => (
          <div key={row.id} className="pa-box-row pa-mail">
            <span className="pa-avatar" aria-hidden="true">
              {row.person === null ? <PaperPlaneTiltIcon size={14} weight="bold" /> : initials(row.person)}
            </span>
            <span className="pa-source-text">
              {row.text}
              <span className="pa-next-sub">
                {formatMessageTime(locale, row.at)}
                {row.open ? (
                  <>
                    , <b className="pa-mail-open">{row.open}</b>
                  </>
                ) : null}
              </span>
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

export function MailRead({ exchange }: { exchange: AgentMailExchange }) {
  const { plural, locale, t } = useI18n();
  const content = (
    <>
      <EnvelopeSimpleIcon size={15} weight="bold" aria-hidden="true" />
      <span className="pa-read-title">{exchange.title || t("personalAgent.mail.untitled")}</span>
      <span className="pa-read-when">
        {plural("personalAgent.mail.read", exchange.messages, {
          time: formatMessageTime(locale, exchange.readAt),
        })}
      </span>
      {exchange.url ? <ArrowUpRightIcon size={13} weight="bold" aria-hidden="true" /> : null}
    </>
  );
  if (!exchange.url)
    return (
      <div className="pa-read" data-el="mail-read">
        {content}
      </div>
    );
  return (
    <a className="pa-read" href={exchange.url} target="_blank" rel="noopener noreferrer" data-el="mail-read">
      {content}
    </a>
  );
}
