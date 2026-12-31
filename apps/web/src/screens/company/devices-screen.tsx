import {
  CloudIcon,
  DesktopIcon,
  DeviceMobileIcon,
  DevicesIcon,
  LaptopIcon,
  MagnifyingGlassIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useState, type ReactNode } from "react";
import type { CompanyDevice } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { CompanyPersonAvatar } from "../../components/company-person-avatar.tsx";
import { companyApi, type DeviceFilter } from "./api.ts";
import { useCompanyMe, useDevices } from "./queries.ts";
import "./company.css";

const kindText: Record<CompanyDevice["kind"], MessageKey> = {
  desktop: "company.devices.kindDesktop",
  phone: "company.devices.kindPhone",
  computer: "company.devices.kindComputer",
};

const clientText: Record<CompanyDevice["client"]["kind"], MessageKey> = {
  desktop: "company.devices.clientDesktop",
  browser: "company.devices.clientBrowser",
  web_app: "company.devices.clientWebApp",
  installed_app: "company.devices.clientInstalledApp",
  cloud: "company.devices.clientCloud",
};

function deviceIcon(device: CompanyDevice): ReactNode {
  if (device.kind === "phone") return <DeviceMobileIcon size={18} />;
  if (device.kind === "computer") return <CloudIcon size={18} />;
  return <LaptopIcon size={18} />;
}

function Count({ icon, value, label }: { icon: ReactNode; value: string; label: string }) {
  return (
    <div className="card co-count-card">
      <span className="muted">{icon}</span>
      <div>
        <div className="co-count-value">{value}</div>
        <div className="faint co-small">{label}</div>
      </div>
    </div>
  );
}

function DeviceRow({ device, onFailure }: { device: CompanyDevice; onFailure: (code: string | null) => void }) {
  const { t, relativeTime } = useI18n();
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => companyApi.removeDevice(device.id),
    onMutate: () => onFailure(null),
    onError: (error) => onFailure(error instanceof ApiError ? error.code : "unknown"),
    onSettled: () => void client.invalidateQueries({ queryKey: ["company", "devices"] }),
  });
  const person = device.person.name ?? "";
  const name = device.name.trim() || t(kindText[device.kind]);
  const detail =
    device.kind === "phone"
      ? [t(clientText[device.client.kind]), device.notifications ? t("company.devices.notificationsOn") : null]
          .filter(Boolean)
          .join(" · ")
      : (device.os ?? "");
  const version = device.client.version
    ? t("company.devices.clientVersion", { client: t(clientText[device.client.kind]), version: device.client.version })
    : t(clientText[device.client.kind]);
  return (
    <div className="co-row devices-grid" role="row">
      <span className="co-who" role="cell">
        <span className="muted co-device-icon">{deviceIcon(device)}</span>
        <span className="co-two">
          {name}
          {detail ? <span>{detail}</span> : null}
        </span>
      </span>
      <span className="co-who" role="cell">
        <CompanyPersonAvatar orgId={device.person.id} name={person} className="av co-av" />
        <span className="co-ellipsis">{person}</span>
      </span>
      <span role="cell">
        <span
          className={`tag${device.client.outdated ? " warn" : ""}`}
          title={device.client.outdated ? t("company.devices.outdated") : undefined}
        >
          {version}
        </span>
      </span>
      <span className="muted" role="cell">
        {device.lastSeenAt ? relativeTime(device.lastSeenAt) : t("company.devices.neverSeen")}
      </span>
      <span className="co-end" role="cell">
        {device.kind === "computer" ? null : (
          <button
            className="btn sm co-danger"
            disabled={remove.isPending}
            aria-label={t("company.devices.removeFor", { device: name, name: person })}
            onClick={() => {
              if (!confirming) {
                setConfirming(true);
                return;
              }
              setConfirming(false);
              remove.mutate();
            }}
            onBlur={() => setConfirming(false)}
          >
            {confirming ? t("company.devices.confirmRemove") : t("company.devices.remove")}
          </button>
        )}
      </span>
    </div>
  );
}

function DevicesTable({ filter, company }: { filter: DeviceFilter; company: string }) {
  const { t, number } = useI18n();
  const devices = useDevices(filter);
  const [failure, setFailure] = useState<string | null>(null);
  if (devices.isLoading)
    return (
      <div className="card co-table" role="status">
        <span className="sr-only">{t("common.loading")}</span>
        {["60%", "48%", "66%", "54%"].map((width, row) => (
          <div key={row} className="co-row devices-grid" aria-hidden="true">
            <span className="skeleton" style={{ width }} />
            <span className="skeleton" style={{ width: "60%" }} />
            <span className="skeleton" style={{ width: 80 }} />
            <span className="skeleton" style={{ width: 60 }} />
            <span />
          </div>
        ))}
      </div>
    );
  if (devices.error || !devices.data)
    return <ErrorState error={devices.error} onRetry={() => void devices.refetch()} />;
  const { counts, devices: list } = devices.data;
  return (
    <>
      <div className="co-counts">
        <Count icon={<DesktopIcon size={20} />} value={number(counts.desktops)} label={t("company.devices.desktops")} />
        <Count
          icon={<DeviceMobileIcon size={20} />}
          value={number(counts.phones)}
          label={t("company.devices.phones")}
        />
        <Count icon={<CloudIcon size={20} />} value={number(counts.computers)} label={t("company.devices.computers")} />
      </div>
      {failure ? (
        <div className="notice error" role="alert">
          <WarningCircleIcon size={18} />
          <div className="nt">
            {t(failure === "not_removable" ? "company.devices.notRemovable" : "company.devices.removeFailed")}
          </div>
        </div>
      ) : null}
      {list.length === 0 ? (
        filter.query ? (
          <EmptyState
            icon={<MagnifyingGlassIcon size={24} />}
            title={t("company.devices.noMatch", { query: filter.query })}
          />
        ) : (
          <EmptyState icon={<DevicesIcon size={24} />} title={t("company.devices.emptyTitle")}>
            <p className="sub2">{t("company.devices.emptyHelp", { company })}</p>
          </EmptyState>
        )
      ) : (
        <div className="card co-table" role="table">
          <div className="co-row co-head devices-grid" role="row">
            <span role="columnheader">{t("company.devices.colDevice")}</span>
            <span role="columnheader">{t("company.devices.colPerson")}</span>
            <span role="columnheader">{t("company.devices.colPolen")}</span>
            <span role="columnheader">{t("company.devices.colSeen")}</span>
            <span role="columnheader" />
          </div>
          {list.map((device) => (
            <DeviceRow key={device.id} device={device} onFailure={setFailure} />
          ))}
        </div>
      )}
    </>
  );
}

export function DevicesScreen() {
  const { t } = useI18n();
  const me = useCompanyMe();
  const [text, setText] = useState("");
  const query = useDeferredValue(text.trim());
  return (
    <SettingsPage
      width="wide"
      title={t("company.devices.title")}
      help={<p>{t("company.devices.footer", { company: me.data?.company.name ?? "" })}</p>}
      actions={
        <label className="field co-search">
          <MagnifyingGlassIcon size={15} className="faint" />
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={t("company.devices.search")}
            aria-label={t("company.devices.search")}
          />
        </label>
      }
    >
      <div className="co-page">
        <DevicesTable filter={query ? { query } : {}} company={me.data?.company.name ?? ""} />
      </div>
    </SettingsPage>
  );
}
