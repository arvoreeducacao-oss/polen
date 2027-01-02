import type { ReactNode } from "react";
import { Navigate } from "react-router";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { LazyPage, lazyNamed } from "../../lib/lazy-page.tsx";
import { useCompanyMe } from "../../screens/company/queries.ts";
import { SettingsPage, type SettingsWidth } from "../../screens/personalize/settings-layout.tsx";
import { SectionsSkeleton } from "../../screens/personalize/settings-skeletons.tsx";
import { usePhoneScreens } from "../phone-screens.ts";
import { PhoneCompanyScreen } from "./company-screen.tsx";
import { PhoneSettingsLoading } from "./settings-page.tsx";
import { PhoneSettingsScreen } from "./settings-screen.tsx";

const loadCompanyOverview = () => import("../../screens/company/member-overview.tsx");
const CompanyOverviewScreen = lazyNamed(loadCompanyOverview, "CompanyOverviewScreen");

export type PageOutline = { title: MessageKey; body: ReactNode; width?: SettingsWidth };

function PageLoading({ title, body, width }: PageOutline) {
  const { t } = useI18n();
  if (usePhoneScreens()) return <PhoneSettingsLoading />;
  return (
    <SettingsPage title={t(title)} {...(width ? { width } : {})}>
      {body}
    </SettingsPage>
  );
}

export function settingsPage(element: ReactNode, outline: PageOutline) {
  return <LazyPage fallback={<PageLoading {...outline} />}>{element}</LazyPage>;
}

export function EitherPage({
  phone,
  computer,
  outline,
}: {
  phone: ReactNode;
  computer: ReactNode;
  outline: PageOutline;
}) {
  return settingsPage(usePhoneScreens() ? phone : computer, outline);
}

export function SettingsHome() {
  return usePhoneScreens() ? <PhoneSettingsScreen /> : <Navigate to="/settings/ai" replace />;
}

function CompanyOverviewLoading() {
  const { t } = useI18n();
  const company = useCompanyMe().data?.company.name ?? "";
  if (usePhoneScreens()) return <PhoneSettingsLoading />;
  return (
    <SettingsPage title={t("company.member.title", { company })}>
      <div className="co-page">
        <SectionsSkeleton sections={[3, 4]} />
      </div>
    </SettingsPage>
  );
}

export function CompanyHome() {
  const phone = usePhoneScreens();
  const { data: me, isPending } = useCompanyMe();
  if (phone && isPending) return <PhoneSettingsLoading />;
  if (phone && me?.person.role === "admin") return <PhoneCompanyScreen company={me.company} />;
  return (
    <LazyPage fallback={<CompanyOverviewLoading />}>
      <CompanyOverviewScreen />
    </LazyPage>
  );
}
