import { type Icon } from "@phosphor-icons/react";
import { ChatIcon, ClockIcon, EnvelopeSimpleIcon, FilesIcon } from "../../components/icons.tsx";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";

export const homeTemplates: { id: string; icon: Icon; title: MessageKey; hint: MessageKey; text: MessageKey }[] = [
  {
    id: "mail",
    icon: EnvelopeSimpleIcon,
    title: "home.template.mail",
    hint: "home.template.mailHint",
    text: "home.template.mailText",
  },
  {
    id: "meeting",
    icon: ChatIcon,
    title: "home.template.meeting",
    hint: "home.template.meetingHint",
    text: "home.template.meetingText",
  },
  {
    id: "compare",
    icon: FilesIcon,
    title: "home.template.compare",
    hint: "home.template.compareHint",
    text: "home.template.compareText",
  },
  {
    id: "morning",
    icon: ClockIcon,
    title: "home.template.morning",
    hint: "home.template.morningHint",
    text: "home.template.morningText",
  },
];

export function HomeTemplates({ onPick }: { onPick: (text: string) => void }) {
  const { t } = useI18n();
  return (
    <section className="home-templates" aria-labelledby="home-templates-title">
      <h2 id="home-templates-title" className="home-templates-title">
        {t("home.template.title")}
      </h2>
      <div className="home-templates-grid">
        {homeTemplates.map(({ id, icon: TemplateIcon, title, hint, text }) => (
          <button
            key={id}
            type="button"
            className="home-template"
            onClick={() => onPick(t(text))}
            data-el={`template-${id}`}
          >
            <span className="home-template-tile" aria-hidden="true">
              <TemplateIcon size={18} weight="bold" />
            </span>
            <span className="home-template-text">
              <span className="home-template-name">{t(title)}</span>
              <span className="home-template-hint">{t(hint)}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
