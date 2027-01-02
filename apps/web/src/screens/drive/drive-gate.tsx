import { CloudSlashIcon, HardDrivesIcon, LinkBreakIcon } from "../../components/icons.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import type { DriveMe } from "@polen/shared";
import { EmptyState, ErrorState, Loading } from "../../components/states.tsx";
import { ApiError, api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { keys } from "../../lib/queries.ts";
import { companyAccountKey, useCompanyAccount } from "../welcome/account.ts";
import { driveKeys, useDriveStatus } from "./api.ts";
import { isLostDevice, shownDriveState } from "./lost-device.ts";

function useLostDeviceRecheck() {
  const client = useQueryClient();
  useEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "error") return;
        const key = event.query.queryKey;
        const error = event.action.error;
        if (key[0] !== driveKeys.all[0] || key[1] === driveKeys.status[1]) return;
        if (error instanceof ApiError && isLostDevice(error.code)) {
          void client.invalidateQueries({ queryKey: driveKeys.status });
          void client.invalidateQueries({ queryKey: companyAccountKey });
        }
      }),
    [client],
  );
}

type GateState =
  | { state: "loading" }
  | { state: "failed"; error: unknown }
  | { state: "ready"; me: DriveMe }
  | { state: "not_connected" | "device_revoked" | "unreachable" };

export type DriveGateState = GateState & { retry: () => Promise<{ isError: boolean }> };

export function useDriveGate(): DriveGateState {
  const status = useDriveStatus();
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const local = me.data !== undefined && me.data.mode !== "server";
  const account = useCompanyAccount(local);
  useLostDeviceRecheck();
  const retry = () => status.refetch();
  if (status.isLoading) return { state: "loading", retry };
  if (status.error || !status.data) return { state: "failed", error: status.error, retry };
  if (status.data.state === "ready") return { state: "ready", me: status.data.person, retry };
  return { state: shownDriveState(status.data.state, local && account.data?.status === "removed"), retry };
}

export function DriveGate({
  children,
  offline,
  loading,
}: {
  children: (me: DriveMe) => ReactNode;
  offline?: (retry: () => void) => ReactNode | null;
  loading?: ReactNode;
}) {
  const { t } = useI18n();
  const gate = useDriveGate();
  const retry = () => void gate.retry();
  switch (gate.state) {
    case "loading":
      return loading === undefined ? <Loading /> : <>{loading}</>;
    case "failed":
      return <ErrorState error={gate.error} onRetry={retry} />;
    case "ready":
      return <>{children(gate.me)}</>;
    case "not_connected":
      return (
        <EmptyState icon={<HardDrivesIcon size={26} />} title={t("drive.notConnected.title")}>
          <p className="sub2">{t("drive.notConnected.help")}</p>
        </EmptyState>
      );
    case "device_revoked":
      return (
        <EmptyState icon={<LinkBreakIcon size={26} />} title={t("drive.revoked.title")}>
          <p className="sub2">{t("drive.revoked.help")}</p>
        </EmptyState>
      );
    case "unreachable":
      {
        const kept = offline?.(retry) ?? null;
        if (kept !== null) return <>{kept}</>;
      }
      return (
        <EmptyState icon={<CloudSlashIcon size={26} />} title={t("drive.unreachable.title")}>
          <p className="sub2">{t("drive.unreachable.help")}</p>
          <button className="btn sm" onClick={retry}>
            {t("common.retry")}
          </button>
        </EmptyState>
      );
  }
}
