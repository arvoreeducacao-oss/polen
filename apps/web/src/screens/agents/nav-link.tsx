import { AgentIcon } from "../../components/icons.tsx";
import { NavLink } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";

export function AgentsNavLink() {
  const { t } = useI18n();
  return (
    <NavLink className={({ isActive }) => `ni${isActive ? " on" : ""}`} to="/agents" aria-label={t("agents.nav")}>
      <AgentIcon size={21} />
      <span className="side-label">{t("agents.nav")}</span>
    </NavLink>
  );
}
