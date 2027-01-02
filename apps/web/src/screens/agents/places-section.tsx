import { CaretDownIcon, PlusIcon, SlackLogoIcon, WhatsappLogoIcon } from "@phosphor-icons/react";
import { ChatCircleDotsIcon } from "../../components/icons.tsx";
import { useState, type ReactNode } from "react";
import type { AgentSlackChannel, AgentSlackChannelMode } from "@polen/shared";
import { SelectMenu } from "../../components/select-menu.tsx";
import { RastroSeal } from "../../components/rastro.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { sinceText } from "./model.ts";
import { RowMenu } from "../company/ui.tsx";
import { usePutWhatsapp, useRemoveWhatsapp, useUnlinkChannel, useUpdateChannel, useWhatsapp } from "./api.ts";
import { channelLabel, type AgentView } from "./model.ts";
import { LineSkeleton, SaveFailed, SectionHead, Switch } from "./parts.tsx";
import { channelModeLabels, channelModes, LinkChannelDialog, WhatsappDialog } from "./places-dialogs.tsx";

function PlaceLine({
  icon,
  title,
  sub,
  trailing,
}: {
  icon: ReactNode;
  title: string;
  sub: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <div className="ag-line ag-line-place">
      <span className="ag-line-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="ag-line-text">
        <span className="ag-line-title">{title}</span>
        <span className="ag-line-sub">{sub}</span>
      </span>
      <span className="ag-line-trailing">{trailing}</span>
    </div>
  );
}

function SoonLine({ icon, title, sub }: { icon: ReactNode; title: string; sub: string }) {
  const { t } = useI18n();
  return (
    <PlaceLine
      icon={icon}
      title={title}
      sub={sub}
      trailing={
        <>
          <span className="tag">{t("agents.where.soon")}</span>
          <Switch on={false} label={title} disabled onChange={() => undefined} />
        </>
      }
    />
  );
}

function ChannelLine({ agent, channel, canEdit }: { agent: AgentView; channel: AgentSlackChannel; canEdit: boolean }) {
  const { t } = useI18n();
  const update = useUpdateChannel(agent.id);
  const unlink = useUnlinkChannel(agent.id);
  const label = channelLabel(channel);
  const pending = update.isPending ? update.variables?.change : undefined;
  const mode = pending?.mode ?? channel.mode;
  const enabled = pending?.enabled ?? channel.enabled;
  const modeText = t(channelModeLabels[mode]);
  return (
    <PlaceLine
      icon={<SlackLogoIcon size={16} />}
      title={label}
      sub={
        <>
          {t("agents.channel.answers")}{" "}
          {canEdit ? (
            <SelectMenu<AgentSlackChannelMode>
              className="ag-inline-select"
              label={t("agents.channel.modeFor", { name: agent.name, channel: label })}
              value={mode}
              disabled={update.isPending}
              groups={[{ options: channelModes.map((item) => ({ value: item, label: t(channelModeLabels[item]) })) }]}
              onChange={(next) => update.mutate({ channelId: channel.channelId, change: { mode: next } })}
              renderTrigger={() => (
                <>
                  <b>{modeText}</b>
                  <CaretDownIcon size={11} aria-hidden="true" />
                </>
              )}
            />
          ) : (
            <b>{modeText}</b>
          )}
          {t("agents.channel.inThread")}
          {update.isError || unlink.isError ? (
            <>
              {" "}
              <SaveFailed text={t("prefs.saveFailed")} />
            </>
          ) : null}
        </>
      }
      trailing={
        <>
          <Switch
            on={enabled}
            label={t("agents.channel.switchFor", { channel: label })}
            disabled={!canEdit || update.isPending}
            onChange={(next) => update.mutate({ channelId: channel.channelId, change: { enabled: next } })}
          />
          {canEdit ? (
            <RowMenu
              label={t("agents.channel.menu", { channel: label })}
              busy={unlink.isPending}
              actions={[
                {
                  label: t("agents.channel.remove"),
                  confirm: t("agents.channel.removeConfirm"),
                  danger: true,
                  onSelect: () => unlink.mutate(channel.channelId),
                },
              ]}
            />
          ) : null}
        </>
      }
    />
  );
}

function WhatsappLine({ agent, canEdit }: { agent: AgentView; canEdit: boolean }) {
  const { t, locale } = useI18n();
  const summary = agent.places.whatsapp;
  const full = useWhatsapp(agent.id, canEdit && summary !== null);
  const save = usePutWhatsapp(agent.id);
  const remove = useRemoveWhatsapp(agent.id);
  const [editing, setEditing] = useState(false);
  const title = t("agents.whatsapp.title");
  const toggle = (enabled: boolean) => {
    const data = full.data;
    if (!data) return;
    save.mutate({
      phoneNumberId: data.phoneNumberId,
      displayPhone: data.displayPhone,
      allowedSenders: data.allowedSenders,
      anyone: data.anyone,
      enabled,
    });
  };
  const enabled = save.isPending && save.variables ? save.variables.enabled : (summary?.enabled ?? false);
  return (
    <>
      <PlaceLine
        icon={<WhatsappLogoIcon size={16} />}
        title={title}
        sub={
          summary ? (
            <>
              {summary.displayPhone}
              {summary.lastInboundAt
                ? ` · ${t("agents.whatsapp.lastInbound", { when: sinceText(summary.lastInboundAt, Date.now(), locale, t("time.justNow")) })}`
                : ` · ${t("agents.whatsapp.noInbound")}`}
              {summary.lastError ? (
                <>
                  {" "}
                  <SaveFailed text={t("agents.whatsapp.error", { error: summary.lastError })} />
                </>
              ) : null}
              {save.isError || remove.isError ? (
                <>
                  {" "}
                  <SaveFailed text={t("prefs.saveFailed")} />
                </>
              ) : null}
            </>
          ) : (
            t("agents.whatsapp.setup", { name: agent.name })
          )
        }
        trailing={
          summary ? (
            <>
              {canEdit ? (
                <button className="btn sm" onClick={() => setEditing(true)}>
                  {t("common.edit")}
                </button>
              ) : null}
              <Switch
                on={enabled}
                label={t("agents.whatsapp.switchFor", { name: agent.name })}
                disabled={!canEdit || !full.data || save.isPending}
                onChange={toggle}
              />
              {canEdit ? (
                <RowMenu
                  label={t("agents.channel.menu", { channel: title })}
                  busy={remove.isPending}
                  actions={[
                    {
                      label: t("agents.whatsapp.remove"),
                      confirm: t("agents.whatsapp.removeConfirm"),
                      danger: true,
                      onSelect: () => remove.mutate(),
                    },
                  ]}
                />
              ) : null}
            </>
          ) : canEdit ? (
            <button className="btn sm" onClick={() => setEditing(true)}>
              {t("agents.whatsapp.connect")}
            </button>
          ) : (
            <Switch
              on={false}
              label={t("agents.whatsapp.switchFor", { name: agent.name })}
              disabled
              onChange={() => undefined}
            />
          )
        }
      />
      {editing ? (
        <WhatsappDialog agent={agent} configured={summary !== null} onClose={() => setEditing(false)} />
      ) : null}
    </>
  );
}

export function PlacesSection({ agent, canEdit }: { agent: AgentView; canEdit: boolean }) {
  const { t } = useI18n();
  const [linking, setLinking] = useState(false);
  return (
    <section className="ag-sec" data-section="where" aria-labelledby="ag-sec-where">
      <SectionHead id="ag-sec-where" title={t("agents.section.where")} />
      <div className="card ag-lines">
        <SoonLine
          icon={<RastroSeal size={22} radius={7} />}
          title={t("agents.where.polen")}
          sub={t("agents.where.polenHelp")}
        />
        {agent.places.slackChannels.map((channel) => (
          <ChannelLine key={channel.channelId} agent={agent} channel={channel} canEdit={canEdit} />
        ))}
        <SoonLine
          icon={<ChatCircleDotsIcon size={16} />}
          title={t("agents.where.dm")}
          sub={t("agents.where.dmHelp", { name: agent.name })}
        />
        <WhatsappLine agent={agent} canEdit={canEdit} />
        {canEdit ? (
          <button className="ag-addrow" onClick={() => setLinking(true)}>
            <PlusIcon size={15} />
            {t("agents.where.link")}
          </button>
        ) : null}
      </div>
      {linking ? <LinkChannelDialog agent={agent} onClose={() => setLinking(false)} /> : null}
    </section>
  );
}

export function PlacesSkeleton() {
  return <LineSkeleton rows={4} />;
}
