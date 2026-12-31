import { AppsScreen } from "../../screens/apps/apps-page.tsx";
import { usePhoneScreens } from "../phone-screens.ts";
import { PhoneAppsScreen } from "./apps-screen.tsx";

export function AppsRoute() {
  return usePhoneScreens() ? <PhoneAppsScreen /> : <AppsScreen />;
}
