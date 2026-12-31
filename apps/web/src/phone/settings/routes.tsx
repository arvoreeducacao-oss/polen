import type { ReactNode } from "react";
import { Navigate } from "react-router";
import { LazyPage, lazyNamed } from "../../lib/lazy-page.tsx";
import { useCompanyMe } from "../../screens/company/queries.ts";
import { usePhoneScreens } from "../phone-screens.ts";
import { PhoneCompanyScreen } from "./company-screen.tsx";
import { PhoneSettingsLoading } from "./settings-page.tsx";
import { PhoneSettingsScreen } from "./settings-screen.tsx";

const CompanyOverviewScreen = lazyNamed(
  () => import("../../screens/company/member-overview.tsx"),
  "CompanyOverviewScreen",
);

function PageLoading() {
  return usePhoneScreens() ? <PhoneSettingsLoading /> : null;
}

export function settingsPage(element: ReactNode) {
  return <LazyPage fallback={<PageLoading />}>{element}</LazyPage>;
}

export function EitherPage({ phone, computer }: { phone: ReactNode; computer: ReactNode }) {
  return settingsPage(usePhoneScreens() ? phone : computer);
}

export function SettingsHome() {
  return usePhoneScreens() ? <PhoneSettingsScreen /> : <Navigate to="/settings/ai" replace />;
}

export function CompanyHome() {
  const phone = usePhoneScreens();
  const { data: me, isPending } = useCompanyMe();
  if (phone && isPending) return <PhoneSettingsLoading />;
  if (phone && me?.person.role === "admin") return <PhoneCompanyScreen company={me.company} />;
  return settingsPage(<CompanyOverviewScreen />);
}
