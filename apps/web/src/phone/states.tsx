import { CloudWarningIcon } from "../components/icons.tsx";
import type { ReactNode } from "react";
import { ComputerUnavailable } from "../components/computer-status.tsx";
import { ApiError } from "../lib/api.ts";
import { computerStateOf } from "../lib/computer.ts";
import { useI18n } from "../lib/i18n.tsx";
import { feel } from "./touch.ts";

export function PhoneBlank({
  icon,
  title,
  text,
  children,
  alert = false,
}: {
  icon?: ReactNode;
  title: string;
  text?: string;
  children?: ReactNode;
  alert?: boolean;
}) {
  return (
    <div className="ph-blank" role={alert ? "alert" : undefined}>
      {icon ? (
        <span className="ph-blank-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <h2>{title}</h2>
      {text ? <p>{text}</p> : null}
      {children}
    </div>
  );
}

export function PhoneListError({
  error,
  title,
  text,
  onRetry,
}: {
  error: unknown;
  title: string;
  text: string;
  onRetry: () => Promise<{ isError: boolean }>;
}) {
  const { t } = useI18n();
  if (error instanceof ApiError && computerStateOf(error.code) !== null) return <ComputerUnavailable />;
  return (
    <PhoneBlank alert icon={<CloudWarningIcon size={30} weight="bold" />} title={title} text={text}>
      <button
        type="button"
        className="ph-bt go"
        onClick={() => {
          void onRetry().then((result) => {
            if (result.isError) feel("wrong");
          });
        }}
      >
        {t("common.retry")}
      </button>
    </PhoneBlank>
  );
}

const rows = [
  [210, 280],
  [250, 230],
  [180, 300],
  [230, 190],
  [200, 260],
] as const;

export function PhoneListSkeleton({ label, card = false, count }: { label: string; card?: boolean; count?: number }) {
  return (
    <div role="status">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">
        {card ? <div className="ph-group ph-skeleton-card" /> : null}
        {rows.slice(0, count).map(([title, line]) => (
          <div key={title} className="ph-skeleton-row">
            <span className="skeleton" style={{ width: title, height: 17 }} />
            <span className="skeleton" style={{ width: line, height: 14 }} />
          </div>
        ))}
      </div>
    </div>
  );
}
