import {
  CheckCircleIcon,
  CircleNotchIcon,
  CopyIcon,
  DesktopIcon,
  DeviceMobileIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { ChatIcon } from "../../components/icons.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { RelayBrowserLinkBody, RelayLinkBody, type RelayLinkStatus } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { ApiError, api } from "../../lib/api.ts";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { thisMacApi, useMacs } from "../this-mac/api.ts";

const historyErrors = new Set(["denied_on_mac", "mac_unavailable", "busy"]);

function BringHistory({ deviceId, connected }: { deviceId: string; connected: boolean }) {
  const { t, plural } = useI18n();
  const client = useQueryClient();
  const bring = useMutation({
    mutationFn: () => thisMacApi.bringHistory(deviceId),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["conversations"] }),
  });
  const code = bring.error instanceof ApiError && historyErrors.has(bring.error.code) ? bring.error.code : "unknown";

  return (
    <div className="relay-history" data-el="bring-history">
      {connected ? (
        <button
          className="btn sm"
          disabled={bring.isPending}
          title={t("executor.history.help")}
          onClick={() => bring.mutate()}
        >
          {bring.isPending ? <CircleNotchIcon size={14} className="spin" /> : <ChatIcon size={14} />}
          {t("executor.history.bring")}
        </button>
      ) : (
        <span className="faint">{t("executor.history.offline")}</span>
      )}
      {bring.isPending ? (
        <div className="faint" role="status">
          {t("executor.history.waiting")}
        </div>
      ) : bring.isSuccess ? (
        <div className="faint" role="status">
          {plural("executor.history.done", bring.data.imported.conversations)}
        </div>
      ) : bring.isError ? (
        <div className="help err" role="alert">
          {t(`executor.history.error.${code}` as MessageKey)}
        </div>
      ) : null}
    </div>
  );
}

function useCopied(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  return [
    copied,
    (text) => {
      void navigator.clipboard.writeText(text).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      });
    },
  ];
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const { t } = useI18n();
  const [copied, copy] = useCopied();
  return (
    <div>
      <div className="lbl">{label}</div>
      <div className="row" style={{ gap: 8 }}>
        <code className="relay-code">{value}</code>
        <button className="ib" aria-label={t("common.copy")} onClick={() => copy(value)}>
          {copied ? <CheckCircleIcon size={16} className="accent" /> : <CopyIcon size={16} />}
        </button>
      </div>
    </div>
  );
}

export function DesktopsCard() {
  const { t } = useI18n();
  const client = useQueryClient();
  const [name, setName] = useState("");
  const devices = useQuery({ queryKey: ["relay-devices"], queryFn: api.relayDevices, retry: false });
  const macs = useMacs();
  const link = useMutation({
    mutationFn: () => api.linkDevice(name.trim()),
    onSuccess: () => {
      setName("");
      void client.invalidateQueries({ queryKey: ["relay-devices"] });
    },
  });
  const unlink = useMutation({
    mutationFn: (id: string) => api.unlinkDevice(id),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["relay-devices"] }),
  });
  if (devices.isError) return null;
  const list = devices.data?.devices ?? [];
  const tooMany = link.error instanceof ApiError && link.error.code === "too_many_devices";

  return (
    <section className="relay-section" aria-labelledby="relay-desktops-title">
      <h2 className="h2" id="relay-desktops-title">
        {t("relay.desktops.title")}
      </h2>
      <p className="sub2">{t("relay.desktops.help")}</p>
      <div className="card list">
        {devices.isLoading ? (
          <div className="li muted">
            <CircleNotchIcon size={16} className="spin" />
            {t("common.loading")}
          </div>
        ) : list.length === 0 ? (
          <div className="li muted">{t("relay.desktops.empty")}</div>
        ) : (
          list.map((device) => (
            <div className="li" key={device.id}>
              <DesktopIcon size={18} className="faint" />
              <div className="tt" style={{ flex: 1, minWidth: 0 }}>
                {device.name}
              </div>
              {macs.isSuccess ? (
                <BringHistory
                  deviceId={device.id}
                  connected={macs.data.some((connected) => connected.id === device.id)}
                />
              ) : null}
              <button className="btn sm g" disabled={unlink.isPending} onClick={() => unlink.mutate(device.id)}>
                {t("relay.desktops.unlink")}
              </button>
            </div>
          ))
        )}
      </div>
      <form
        className="row relay-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) link.mutate();
        }}
      >
        <div className="field" style={{ flex: 1, minWidth: 180 }}>
          <input
            aria-label={t("relay.desktops.namePlaceholder")}
            placeholder={t("relay.desktops.namePlaceholder")}
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <button className="btn" type="submit" disabled={!name.trim() || link.isPending}>
          {link.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {t("relay.desktops.link")}
        </button>
      </form>
      {link.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {tooMany ? t("relay.desktops.tooMany") : t("relay.desktops.failed")}
        </div>
      ) : null}
      {link.data ? (
        <div className="card relay-token" role="status">
          <p className="sub2" style={{ margin: 0 }}>
            {t("relay.desktops.codeHelp")}
          </p>
          <CopyRow label={t("relay.desktops.address")} value={window.location.origin} />
          <CopyRow label={t("relay.desktops.code")} value={link.data.token} />
        </div>
      ) : null}
    </section>
  );
}

function phoneStatus(link: RelayLinkStatus, t: ReturnType<typeof useI18n>["t"]): string {
  const server = link.serverUrl ? new URL(link.serverUrl).host : "";
  switch (link.state) {
    case "connected":
      return t("relay.phone.connected");
    case "waking":
    case "connecting":
      return t("relay.phone.connecting", { server });
    case "refused":
      return t("relay.phone.refused");
    case "failed":
      return t("relay.phone.failed", { server });
    default:
      return t("relay.phone.idle", { server });
  }
}

export function PhoneLinkCard() {
  const { t } = useI18n();
  const client = useQueryClient();
  const [serverUrl, setServerUrl] = useState("");
  const [token, setToken] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [useCode, setUseCode] = useState(false);
  const [browserUrl, setBrowserUrl] = useState<string | null>(null);
  const link = useQuery({
    queryKey: ["relay-link"],
    queryFn: async () => (await api.relayLink()).link,
    refetchInterval: (query) => (query.state.data?.linking ? 2000 : 5000),
  });
  const save = useMutation({
    mutationFn: (body: RelayLinkBody) => api.saveRelayLink(body),
    onSuccess: (result) => {
      setServerUrl("");
      setToken("");
      client.setQueryData(["relay-link"], result.link);
    },
  });
  const start = useMutation({
    mutationFn: (body: RelayBrowserLinkBody) => api.startBrowserLink(body),
    onSuccess: (result) => {
      setBrowserUrl(result.browserLink.url);
      window.open(result.browserLink.url, "_blank", "noopener");
      void client.invalidateQueries({ queryKey: ["relay-link"] });
    },
  });
  const cancel = useMutation({
    mutationFn: () => api.cancelBrowserLink(),
    onSuccess: (result) => {
      setBrowserUrl(null);
      client.setQueryData(["relay-link"], result.link);
    },
  });
  const remove = useMutation({
    mutationFn: () => api.removeRelayLink(),
    onSuccess: (result) => client.setQueryData(["relay-link"], result.link),
  });
  if (link.isError || !link.data) return null;
  const current = link.data;
  const warn = current.state === "refused" || current.state === "failed";

  const addressField = (
    <>
      <label className="lbl" htmlFor="relay-address">
        {t("relay.phone.address")}
      </label>
      <div className={`field${invalid && !useCode ? " err" : ""}`}>
        <input
          id="relay-address"
          type="url"
          inputMode="url"
          placeholder={`https://${brand.slug}.example.com`}
          value={serverUrl}
          onChange={(event) => setServerUrl(event.target.value)}
        />
      </div>
    </>
  );

  return (
    <section className="relay-section" aria-labelledby="relay-phone-title">
      <h2 className="h2" id="relay-phone-title">
        {t("relay.phone.title")}
      </h2>
      <p className="sub2">{t("relay.phone.help")}</p>
      {current.linked ? (
        <div className="card relay-status" role="status">
          {warn ? (
            <WarningCircleIcon size={18} className="faint" />
          ) : (
            <DeviceMobileIcon size={18} className={current.state === "connected" ? "accent" : "faint"} />
          )}
          <span style={{ flex: 1, minWidth: 0 }}>{phoneStatus(current, t)}</span>
          <button className="btn sm g" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {t("relay.phone.unlink")}
          </button>
        </div>
      ) : current.linking ? (
        <div className="card relay-token" role="status" aria-live="polite">
          <p className="sub2">{t("relay.phone.browserHelp")}</p>
          <div className="relay-link-code mono" aria-label={t("relay.desktops.code")}>
            {current.linking.code}
          </div>
          <div className="help">
            <CircleNotchIcon size={14} className="spin" />
            {t("relay.phone.waiting")}
          </div>
          <div className="row relay-actions">
            <button className="btn g" type="button" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
              {t("relay.phone.cancel")}
            </button>
            <span className="sp" />
            {browserUrl ? (
              <button className="btn" type="button" onClick={() => window.open(browserUrl, "_blank", "noopener")}>
                {t("relay.phone.openAgain")}
              </button>
            ) : null}
          </div>
        </div>
      ) : useCode ? (
        <form
          className="card relay-token"
          onSubmit={(event) => {
            event.preventDefault();
            const body = RelayLinkBody.safeParse({ serverUrl: serverUrl.trim(), token: token.trim() });
            setInvalid(!body.success);
            if (body.success) save.mutate(body.data);
          }}
        >
          {addressField}
          <label className="lbl" htmlFor="relay-code">
            {t("relay.phone.code")}
          </label>
          <div className={`field mono${invalid ? " err" : ""}`}>
            <input
              id="relay-code"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
          </div>
          {invalid || save.isError ? (
            <div className="help err" role="alert">
              <WarningCircleIcon size={14} />
              {t("relay.phone.invalid")}
            </div>
          ) : null}
          <div className="row relay-actions">
            <button
              className="btn g"
              type="button"
              onClick={() => {
                setUseCode(false);
                setInvalid(false);
              }}
            >
              {t("relay.phone.useBrowser")}
            </button>
            <span className="sp" />
            <button className="btn p" type="submit" disabled={!serverUrl.trim() || !token.trim() || save.isPending}>
              {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
              {t("relay.phone.link")}
            </button>
          </div>
        </form>
      ) : (
        <form
          className="card relay-token"
          onSubmit={(event) => {
            event.preventDefault();
            const body = RelayBrowserLinkBody.safeParse({ serverUrl: serverUrl.trim() });
            setInvalid(!body.success);
            if (body.success) start.mutate(body.data);
          }}
        >
          {addressField}
          {invalid ? (
            <div className="help err" role="alert">
              <WarningCircleIcon size={14} />
              {t("relay.phone.addressInvalid")}
            </div>
          ) : current.browserLinkFailed || start.isError ? (
            <div className="help err" role="alert">
              <WarningCircleIcon size={14} />
              {t("relay.phone.browserFailed")}
            </div>
          ) : null}
          <div className="row relay-actions">
            <button
              className="btn g"
              type="button"
              onClick={() => {
                setUseCode(true);
                setInvalid(false);
              }}
            >
              {t("relay.phone.useCode")}
            </button>
            <span className="sp" />
            <button className="btn p" type="submit" disabled={!serverUrl.trim() || start.isPending}>
              {start.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
              {t("relay.phone.browser")}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
