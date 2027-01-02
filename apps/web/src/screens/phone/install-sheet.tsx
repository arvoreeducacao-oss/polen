import { ExportIcon, PlusSquareIcon } from "../../components/icons.tsx";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { useDismiss, usePresence } from "../../components/presence.ts";
import { RastroSeal } from "../../components/rastro.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import type { InstallPlatform } from "./onboarding.ts";

function StepText({ template, strong, icon }: { template: string; strong: string; icon: ReactNode }) {
  const [before = "", after = ""] = template.split("{strong}");
  return (
    <span>
      {before}
      <strong>{strong}</strong> {icon}
      {after}
    </span>
  );
}

export function InstallSheet({
  open,
  platform,
  onNotNow,
  onAdded,
  onInstall,
}: {
  open: boolean;
  platform: Exclude<InstallPlatform, null>;
  onNotNow: () => void;
  onAdded: () => void;
  onInstall: () => void;
}) {
  const { t } = useI18n();
  const presence = usePresence(open);
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDismiss(open, panel, onNotNow);

  useEffect(() => {
    if (open) panel.current?.focus();
  }, [open]);

  if (!presence.mounted) return null;

  const steps: { key: string; content: ReactNode }[] = [
    {
      key: "share",
      content: (
        <StepText
          template={t("phone.install.share")}
          strong={t("phone.install.shareStrong")}
          icon={<ExportIcon size={16} className="phone-step-icon" aria-hidden="true" />}
        />
      ),
    },
    {
      key: "add",
      content: (
        <StepText
          template={t("phone.install.add")}
          strong={t("phone.install.addStrong")}
          icon={<PlusSquareIcon size={16} className="phone-step-icon" aria-hidden="true" />}
        />
      ),
    },
    { key: "open", content: t("phone.install.open") },
  ];

  return (
    <div className="dialog-scrim phone-sheet-scrim" data-state={presence.state}>
      <div
        ref={panel}
        className="phone-sheet"
        data-state={presence.state}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <span className="phone-sheet-grip" aria-hidden="true" />
        <div className="phone-sheet-head">
          <RastroSeal size={52} radius={15} />
          <div className="phone-sheet-heading">
            <h2 id={titleId}>{t("phone.install.title")}</h2>
            <p>{t("phone.install.lead")}</p>
          </div>
        </div>
        {platform === "ios" ? (
          <ol className="phone-steps">
            {steps.map((step, index) => (
              <li key={step.key}>
                <span className="phone-step-number" aria-hidden="true">
                  {index + 1}
                </span>
                {step.content}
              </li>
            ))}
          </ol>
        ) : null}
        <div className="phone-sheet-actions">
          <button type="button" className="btn" onClick={onNotNow}>
            {t("phone.install.notNow")}
          </button>
          {platform === "ios" ? (
            <button type="button" className="btn p" onClick={onAdded}>
              {t("phone.install.added")}
            </button>
          ) : (
            <button type="button" className="btn p" onClick={onInstall}>
              {t("phone.install.install")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
