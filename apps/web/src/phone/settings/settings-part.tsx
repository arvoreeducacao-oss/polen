import { useId, type ReactNode } from "react";
import { HelpTip } from "../../components/help-tip.tsx";
import { useI18n } from "../../lib/i18n.tsx";

export function SettingsPart({
  title,
  count,
  help,
  children,
}: {
  title: string;
  count?: number;
  help?: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <div className="ph-section">
        <h2 id={id}>{title}</h2>
        {count ? <span className="ph-section-count num">{count}</span> : null}
        {help ? (
          <HelpTip label={t("common.helpAbout", { topic: title })}>
            <p>{help}</p>
          </HelpTip>
        ) : null}
      </div>
      {children}
    </section>
  );
}
