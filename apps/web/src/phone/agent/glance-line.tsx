import { useI18n } from "../../lib/i18n.tsx";
import type { SubjectTone } from "../../screens/agents/personal/model.ts";
import type { Glance } from "./subject-glance.ts";

const dots: Record<Exclude<SubjectTone, "busy">, string> = {
  need: "ph-dot need",
  plain: "ph-dot",
  done: "ph-dot on",
};

export function GlanceLine({ glance }: { glance: Glance }) {
  const { t } = useI18n();
  const said = glance.line ?? t(glance.label);
  return (
    <span className="ph-strip-line">
      {glance.tone === "busy" ? (
        <span className="ph-spin" aria-hidden="true" />
      ) : (
        <span className={dots[glance.tone]} aria-hidden="true" />
      )}
      {glance.line ? <span className="sr-only">{t(glance.label)}: </span> : null}
      <span className="ph-cut">
        {glance.progress ? `${said}, ${t("personalAgent.now.progress", glance.progress)}` : said}
      </span>
    </span>
  );
}
