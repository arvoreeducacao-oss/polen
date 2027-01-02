import { RastroSeal } from "../../components/rastro.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { usePreferences } from "../../lib/queries.ts";
import { RichText } from "../desktop-release/rich-text.tsx";
import "./home.css";

function greetingKey(): "home.greeting.morning" | "home.greeting.afternoon" | "home.greeting.evening" {
  const hour = new Date().getHours();
  if (hour < 12) return "home.greeting.morning";
  if (hour < 18) return "home.greeting.afternoon";
  return "home.greeting.evening";
}

export function useGreeting(): string {
  const { t } = useI18n();
  const name = usePreferences().data?.name;
  const greeting = t(greetingKey());
  return name ? t("home.greetingNamed", { greeting, name }) : greeting;
}

export function HomeHead() {
  const { t } = useI18n();
  return (
    <div className="home-head">
      <div className="home-head-text">
        <p className="home-hello">{useGreeting()}</p>
        <h1 className="home-greeting">
          <RichText template={t("home.headline")} parts={{ verb: <strong>{t("home.headlineVerb")}</strong> }} />
        </h1>
      </div>
      <span className="home-seal" aria-hidden="true">
        <RastroSeal size={64} radius={16} />
      </span>
    </div>
  );
}

const pillWidths = [118, 148, 96, 196];

export function HomeComposerSkeleton() {
  const { t } = useI18n();
  return (
    <div className="home-sk" role="status">
      <span className="sr-only">{t("common.loading")}</span>
      <div className="composer composer-home home-sk-composer" aria-hidden="true">
        <div className="home-sk-field">
          <span className="skeleton home-sk-placeholder" />
        </div>
        <div className="ctools">
          <span className="cbtn o home-sk-control" />
          <span className="cbtn home-sk-control home-sk-tools" />
          <span className="sp" />
          <span className="cbtn home-sk-control home-sk-model" />
          <span className="send home-sk-control" />
        </div>
      </div>
      <div className="home-tray" aria-hidden="true">
        {pillWidths.map((width) => (
          <span key={width} className="home-pill home-sk-control" style={{ width }} />
        ))}
      </div>
    </div>
  );
}
