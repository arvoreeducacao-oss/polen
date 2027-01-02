import { CheckCircleIcon, CopyIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useState, type ReactNode } from "react";
import { SkeletonText } from "../../components/states.tsx";
import { agentTone, memberInitials, memberName, type AgentView } from "./model.ts";

export function AgentTile({
  agent,
  size = "md",
}: {
  agent: Pick<AgentView, "slug" | "name"> & { picture?: string | null };
  size?: "md" | "lg";
}) {
  if (agent.picture) {
    return (
      <img
        className={`ag-tile ag-tile-picture${size === "lg" ? " lg" : ""}`}
        src={agent.picture}
        alt=""
        aria-hidden="true"
      />
    );
  }
  return (
    <span className={`ag-tile ag-tone-${agentTone(agent.slug)}${size === "lg" ? " lg" : ""}`} aria-hidden="true">
      {agent.name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

export function MemberAvatar({
  member,
  small = false,
}: {
  member: { email: string; name?: string | null };
  small?: boolean;
}) {
  return (
    <span className={`av ag-av${small ? " sm" : ""}`} title={memberName(member)} aria-hidden="true">
      {memberInitials(member)}
    </span>
  );
}

export function PageHead({ title, subtitle, actions }: { title: string; subtitle: string; actions?: ReactNode }) {
  return (
    <div className="ag-page-head">
      <div className="ag-page-titles">
        <h2 className="ag-page-title">{title}</h2>
        <p className="sub2 ag-page-sub">{subtitle}</p>
      </div>
      {actions ? <div className="ag-page-actions">{actions}</div> : null}
    </div>
  );
}

export function SectionHead({
  title,
  id,
  meta,
  actions,
}: {
  title: string;
  id: string;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="ag-sec-head">
      <h2 className="ag-sec-title" id={id}>
        {title}
      </h2>
      <span className="sp" />
      {meta ? <span className="ag-sec-meta">{meta}</span> : null}
      {actions}
    </div>
  );
}

export function Switch({
  on,
  label,
  disabled = false,
  onChange,
}: {
  on: boolean;
  label: string;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="tog"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
    />
  );
}

export function SaveFailed({ text }: { text: string }) {
  return (
    <span className="help err" role="alert">
      <WarningCircleIcon size={13} />
      {text}
    </span>
  );
}

export function CopyField({ value, copyLabel, prefix }: { value: string; copyLabel: string; prefix?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div className="ag-code-row">
      <code className="ag-code" tabIndex={0}>
        {prefix ? <b>{prefix}</b> : null}
        {value}
      </code>
      <button type="button" className="ib" aria-label={copyLabel} onClick={copy}>
        {copied ? <CheckCircleIcon size={16} className="accent" /> : <CopyIcon size={16} />}
      </button>
    </div>
  );
}

export function LineSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <div className="card ag-lines" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="ag-line">
          <span className="ag-line-icon skeleton-fill" />
          <span className="ag-line-text">
            <SkeletonText width={120 + index * 24} />
            <SkeletonText width={180} />
          </span>
        </div>
      ))}
    </div>
  );
}
