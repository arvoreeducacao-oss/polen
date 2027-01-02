import { CircleNotchIcon } from "@phosphor-icons/react";
import { WarningCircleIcon } from "../../components/icons.tsx";
import { useId, useState, type FormEvent } from "react";
import {
  AgentSlackChannelId,
  PutAgentWhatsappBody,
  type AgentSlackChannelMode,
  type AgentWhatsapp,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { SelectMenu } from "../../components/select-menu.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { Dialog } from "../company/ui.tsx";
import { useLinkChannel, usePutWhatsapp, useWhatsapp } from "./api.ts";
import { allowedSendersFrom, type AgentView } from "./model.ts";
import { CopyField } from "./parts.tsx";

export const channelModes: readonly AgentSlackChannelMode[] = ["all", "mention"];

export const channelModeLabels: Record<AgentSlackChannelMode, MessageKey> = {
  all: "agents.channel.mode.all",
  mention: "agents.channel.mode.mention",
};

export function LinkChannelDialog({ agent, onClose }: { agent: AgentView; onClose: () => void }) {
  const { t } = useI18n();
  const titleId = useId();
  const link = useLinkChannel(agent.id);
  const [channelId, setChannelId] = useState("");
  const [mode, setMode] = useState<AgentSlackChannelMode>("mention");
  const trimmed = channelId.trim().toUpperCase();
  const valid = AgentSlackChannelId.safeParse(trimmed).success;
  const failure =
    link.error instanceof ApiError && link.error.code === "conflict"
      ? t("agents.channel.taken")
      : link.error instanceof ApiError && link.error.code === "invalid"
        ? t("agents.channel.idInvalid")
        : link.error
          ? t("prefs.saveFailed")
          : null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid && !link.isPending) link.mutate({ channelId: trimmed, mode, enabled: true }, { onSuccess: onClose });
  };
  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 className="h2" id={titleId}>
        {t("agents.channel.addTitle", { name: agent.name })}
      </h2>
      <p className="sub2 co-dialog-sub">{t("agents.channel.addHelp")}</p>
      <form onSubmit={submit}>
        <label className="co-label">
          <span className="lbl">{t("agents.channel.id")}</span>
          <input
            className={`field mono${channelId && !valid ? " err" : ""}`}
            value={channelId}
            autoFocus
            spellCheck={false}
            maxLength={32}
            placeholder="C0123ABCD"
            onChange={(event) => setChannelId(event.target.value)}
          />
          <span className={`help${channelId && !valid ? " err" : ""}`}>
            {channelId && !valid ? t("agents.channel.idInvalid") : t("agents.channel.idHelp")}
          </span>
        </label>
        <div className="co-label">
          <span className="lbl">{t("agents.channel.mode")}</span>
          <SelectMenu<AgentSlackChannelMode>
            fill
            label={t("agents.channel.mode")}
            value={mode}
            groups={[{ options: channelModes.map((item) => ({ value: item, label: t(channelModeLabels[item]) })) }]}
            onChange={setMode}
          />
        </div>
        {failure ? (
          <p className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {failure}
          </p>
        ) : null}
        <div className="dialog-actions">
          <span className="sp" />
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={!valid || link.isPending}>
            {link.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {t("agents.channel.confirm")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function WhatsappForm({
  agent,
  current,
  onClose,
}: {
  agent: AgentView;
  current: AgentWhatsapp | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const save = usePutWhatsapp(agent.id);
  const [phoneNumberId, setPhoneNumberId] = useState(current?.phoneNumberId ?? "");
  const [displayPhone, setDisplayPhone] = useState(current?.displayPhone ?? "");
  const [accessToken, setAccessToken] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [senders, setSenders] = useState((current?.allowedSenders ?? []).join("\n"));
  const [anyone, setAnyone] = useState(current?.anyone ?? false);
  const [created, setCreated] = useState(false);
  const parsed = PutAgentWhatsappBody.safeParse({
    phoneNumberId: phoneNumberId.trim(),
    displayPhone: displayPhone.trim(),
    ...(accessToken.trim() ? { accessToken: accessToken.trim() } : {}),
    ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
    allowedSenders: allowedSendersFrom(senders),
    anyone,
    enabled: current?.enabled ?? true,
  });
  const needsSecrets = !current && (!accessToken.trim() || !appSecret.trim());
  const ready = parsed.success && !needsSecrets && !save.isPending;
  const shown = save.data ?? current;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || !parsed.success) return;
    save.mutate(parsed.data, {
      onSuccess: () => {
        if (current) onClose();
        else setCreated(true);
      },
    });
  };
  return (
    <form onSubmit={submit} className="ag-form">
      <div className="co-managed-pair">
        <label className="co-label">
          <span className="lbl">{t("agents.whatsapp.phoneNumberId")}</span>
          <input
            className="field mono"
            value={phoneNumberId}
            inputMode="numeric"
            spellCheck={false}
            autoFocus
            disabled={created}
            onChange={(event) => setPhoneNumberId(event.target.value)}
          />
        </label>
        <label className="co-label">
          <span className="lbl">{t("agents.whatsapp.displayPhone")}</span>
          <input
            className="field"
            value={displayPhone}
            maxLength={40}
            placeholder="+1 555 0100"
            disabled={created}
            onChange={(event) => setDisplayPhone(event.target.value)}
          />
        </label>
      </div>
      <div className="co-managed-pair">
        <label className="co-label">
          <span className="lbl">{t("agents.whatsapp.accessToken")}</span>
          <input
            className="field mono"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={accessToken}
            disabled={created}
            onChange={(event) => setAccessToken(event.target.value)}
          />
          {current ? <span className="help">{t("agents.whatsapp.keepSecret")}</span> : null}
        </label>
        <label className="co-label">
          <span className="lbl">{t("agents.whatsapp.appSecret")}</span>
          <input
            className="field mono"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={appSecret}
            disabled={created}
            onChange={(event) => setAppSecret(event.target.value)}
          />
          {current ? <span className="help">{t("agents.whatsapp.keepSecret")}</span> : null}
        </label>
      </div>
      <label className="co-label">
        <span className="lbl">{t("agents.whatsapp.allowedSenders")}</span>
        <textarea
          className="field mono ag-senders"
          value={senders}
          rows={3}
          spellCheck={false}
          placeholder="+15550101"
          disabled={created}
          onChange={(event) => setSenders(event.target.value)}
        />
        <span className="help">{t("agents.whatsapp.allowedSendersHelp")}</span>
      </label>
      <div className="ag-rule-line">
        <span className="ag-grow">
          <span className="ag-rule-title">{t("agents.whatsapp.anyone")}</span>
          <span className="ag-rule-help">{t("agents.whatsapp.anyoneHelp")}</span>
        </span>
        <button
          type="button"
          className="tog"
          role="switch"
          aria-checked={anyone}
          aria-label={t("agents.whatsapp.anyone")}
          disabled={created}
          onClick={() => setAnyone(!anyone)}
        />
      </div>
      {shown ? (
        <div className="ag-paste">
          <div className="ag-rule-title">{t("agents.whatsapp.paste")}</div>
          {shown.webhookUrl ? (
            <div className="co-label">
              <span className="lbl">{t("agents.whatsapp.webhookUrl")}</span>
              <CopyField value={shown.webhookUrl} copyLabel={t("common.copy")} />
            </div>
          ) : null}
          <div className="co-label">
            <span className="lbl">{t("agents.whatsapp.verifyToken")}</span>
            <CopyField value={shown.verifyToken} copyLabel={t("common.copy")} />
          </div>
          {shown.lastError ? (
            <p className="help err" role="alert">
              <WarningCircleIcon size={14} />
              {t("agents.whatsapp.error", { error: shown.lastError })}
            </p>
          ) : null}
        </div>
      ) : null}
      {save.isError ? (
        <p className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {save.error instanceof ApiError && save.error.code === "invalid"
            ? t("agents.whatsapp.invalid")
            : t("prefs.saveFailed")}
        </p>
      ) : null}
      <div className="dialog-actions">
        <span className="sp" />
        {created ? (
          <button type="button" className="btn p" onClick={onClose}>
            {t("common.done")}
          </button>
        ) : (
          <>
            <button type="button" className="btn" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="btn p" disabled={!ready}>
              {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
              {t("agents.whatsapp.confirm")}
            </button>
          </>
        )}
      </div>
    </form>
  );
}

export function WhatsappDialog({
  agent,
  configured,
  onClose,
}: {
  agent: AgentView;
  configured: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const current = useWhatsapp(agent.id, configured);
  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 className="h2" id={titleId}>
        {t("agents.whatsapp.formTitle", { name: agent.name })}
      </h2>
      <p className="sub2 co-dialog-sub">{t("agents.whatsapp.formHelp")}</p>
      {configured && current.isLoading ? (
        <span
          className="skeleton"
          style={{ width: "100%", height: 120 }}
          role="status"
          aria-label={t("common.loading")}
        />
      ) : configured && current.error ? (
        <p className="help err" role="alert">
          {t("common.somethingWrong")}{" "}
          <button className="btn sm" onClick={() => void current.refetch()}>
            {t("common.retry")}
          </button>
        </p>
      ) : (
        <WhatsappForm agent={agent} current={current.data ?? null} onClose={onClose} />
      )}
    </Dialog>
  );
}
