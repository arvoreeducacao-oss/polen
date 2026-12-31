import { Navigate, type RouteObject } from "react-router";
import { lazyNamed, pageWithoutSkeleton } from "../../lib/lazy-page.tsx";
import { EitherPage, SettingsHome, settingsPage as page } from "../../phone/settings/routes.tsx";
import { companySettingsRoutes } from "../company/routes.tsx";
import { SettingsLayout } from "./settings-layout.tsx";

const DevicesScreen = lazyNamed(() => import("../approvals/devices-screen.tsx"), "DevicesScreen");
const InstalledAppsScreen = lazyNamed(() => import("../apps/installed-apps-screen.tsx"), "InstalledAppsScreen");
const AiUsageScreen = lazyNamed(() => import("./ai/ai-usage-screen.tsx"), "AiUsageScreen");
const ConnectorsScreen = lazyNamed(() => import("./connectors/connectors-screen.tsx"), "ConnectorsScreen");
const DataScreen = lazyNamed(() => import("./data-screen.tsx"), "DataScreen");
const GeneralScreen = lazyNamed(() => import("./general-screen.tsx"), "GeneralScreen");
const InstructionsScreen = lazyNamed(() => import("./instructions-screen.tsx"), "InstructionsScreen");
const MemoryScreen = lazyNamed(() => import("./memory/memory-screen.tsx"), "MemoryScreen");
const SkillsScreen = lazyNamed(() => import("./skills/skills-screen.tsx"), "SkillsScreen");
const VaultScreen = lazyNamed(() => import("./vault/vault-screen.tsx"), "VaultScreen");
const PhoneAiScreen = lazyNamed(() => import("../../phone/settings/ai-screen.tsx"), "PhoneAiScreen");
const PhoneConnectorsScreen = lazyNamed(
  () => import("../../phone/settings/connectors-screen.tsx"),
  "PhoneConnectorsScreen",
);
const PhoneMemoryScreen = lazyNamed(() => import("../../phone/settings/memory-screen.tsx"), "PhoneMemoryScreen");
const PhoneSkillsScreen = lazyNamed(() => import("../../phone/settings/skills-screen.tsx"), "PhoneSkillsScreen");
const BringScreen = lazyNamed(() => import("./bring/bring-screen.tsx"), "BringScreen");
const ThisMacScreen = lazyNamed(() => import("../this-mac/this-mac-screen.tsx"), "ThisMacScreen");
const UserBrowserScreen = lazyNamed(() => import("../user-browser/user-browser-screen.tsx"), "UserBrowserScreen");

export const personalizeRoutes: RouteObject[] = [
  { path: "import", element: pageWithoutSkeleton(<BringScreen />) },
  {
    path: "settings",
    element: <SettingsLayout />,
    children: [
      { index: true, element: <SettingsHome /> },
      { path: "general", element: page(<GeneralScreen />) },
      { path: "ai", element: <EitherPage phone={<PhoneAiScreen />} computer={<AiUsageScreen />} /> },
      { path: "connectors", element: <EitherPage phone={<PhoneConnectorsScreen />} computer={<ConnectorsScreen />} /> },
      { path: "secrets", element: page(<VaultScreen />) },
      { path: "skills", element: <EitherPage phone={<PhoneSkillsScreen />} computer={<SkillsScreen />} /> },
      { path: "memory", element: <EitherPage phone={<PhoneMemoryScreen />} computer={<MemoryScreen />} /> },
      { path: "instructions", element: page(<InstructionsScreen />) },
      { path: "data", element: page(<DataScreen />) },
      { path: "devices", element: page(<DevicesScreen />) },
      { path: "apps", element: page(<InstalledAppsScreen />) },
      { path: "this-mac", element: page(<ThisMacScreen />) },
      { path: "browser", element: page(<UserBrowserScreen />) },
      ...companySettingsRoutes,
      { path: "*", element: <Navigate to="/settings" replace /> },
    ],
  },
];
