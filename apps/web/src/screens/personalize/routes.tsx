import type { ReactNode } from "react";
import { Navigate, type RouteObject } from "react-router";
import { lazyNamed, pageWithoutSkeleton } from "../../lib/lazy-page.tsx";
import { EitherPage, SettingsHome, settingsPage as page } from "../../phone/settings/routes.tsx";
import { companyPagesCode, companySettingsRoutes } from "../company/routes.tsx";
import { SettingsLayout } from "./settings-layout.tsx";
import {
  AiPageSkeleton,
  ConnectorsSkeleton,
  DataSkeleton,
  InstructionsSkeleton,
  MemorySkeleton,
  SecretsSkeleton,
  SectionsSkeleton,
  SkillsSkeleton,
} from "./settings-skeletons.tsx";

const load = {
  ai: () => import("./ai/ai-usage-screen.tsx"),
  connectors: () => import("./connectors/connectors-screen.tsx"),
  vault: () => import("./vault/vault-screen.tsx"),
  skills: () => import("./skills/skills-screen.tsx"),
  memory: () => import("./memory/memory-screen.tsx"),
  instructions: () => import("./instructions-screen.tsx"),
  data: () => import("./data-screen.tsx"),
  devices: () => import("../approvals/devices-screen.tsx"),
  general: () => import("./general-screen.tsx"),
  apps: () => import("../apps/installed-apps-screen.tsx"),
  thisMac: () => import("../this-mac/this-mac-screen.tsx"),
  userBrowser: () => import("../user-browser/user-browser-screen.tsx"),
};

const DevicesScreen = lazyNamed(load.devices, "DevicesScreen");
const InstalledAppsScreen = lazyNamed(load.apps, "InstalledAppsScreen");
const AiUsageScreen = lazyNamed(load.ai, "AiUsageScreen");
const ConnectorsScreen = lazyNamed(load.connectors, "ConnectorsScreen");
const DataScreen = lazyNamed(load.data, "DataScreen");
const GeneralScreen = lazyNamed(load.general, "GeneralScreen");
const InstructionsScreen = lazyNamed(load.instructions, "InstructionsScreen");
const MemoryScreen = lazyNamed(load.memory, "MemoryScreen");
const SkillsScreen = lazyNamed(load.skills, "SkillsScreen");
const VaultScreen = lazyNamed(load.vault, "VaultScreen");
const ThisMacScreen = lazyNamed(load.thisMac, "ThisMacScreen");
const UserBrowserScreen = lazyNamed(load.userBrowser, "UserBrowserScreen");
const PhoneAiScreen = lazyNamed(() => import("../../phone/settings/ai-screen.tsx"), "PhoneAiScreen");
const PhoneConnectorsScreen = lazyNamed(
  () => import("../../phone/settings/connectors-screen.tsx"),
  "PhoneConnectorsScreen",
);
const PhoneMemoryScreen = lazyNamed(() => import("../../phone/settings/memory-screen.tsx"), "PhoneMemoryScreen");
const PhoneSkillsScreen = lazyNamed(() => import("../../phone/settings/skills-screen.tsx"), "PhoneSkillsScreen");
const BringScreen = lazyNamed(() => import("./bring/bring-screen.tsx"), "BringScreen");

const narrow = (body: ReactNode) => <div className="narrow">{body}</div>;

export const personalizeRoutes: RouteObject[] = [
  { path: "import", element: pageWithoutSkeleton(<BringScreen />) },
  {
    path: "settings",
    element: <SettingsLayout personalCode={Object.values(load)} companyCode={companyPagesCode} />,
    children: [
      { index: true, element: <SettingsHome /> },
      {
        path: "general",
        element: page(<GeneralScreen />, {
          title: "settings.general",
          body: <SectionsSkeleton sections={[4]} firstTitled={false} control="choice" />,
        }),
      },
      {
        path: "ai",
        element: (
          <EitherPage
            phone={<PhoneAiScreen />}
            computer={<AiUsageScreen />}
            outline={{ title: "settings.ai", body: <AiPageSkeleton /> }}
          />
        ),
      },
      {
        path: "connectors",
        element: (
          <EitherPage
            phone={<PhoneConnectorsScreen />}
            computer={<ConnectorsScreen />}
            outline={{ title: "settings.connectors", body: <ConnectorsSkeleton /> }}
          />
        ),
      },
      { path: "secrets", element: page(<VaultScreen />, { title: "settings.vault", body: <SecretsSkeleton /> }) },
      {
        path: "skills",
        element: (
          <EitherPage
            phone={<PhoneSkillsScreen />}
            computer={<SkillsScreen />}
            outline={{ title: "settings.skills", body: <SkillsSkeleton /> }}
          />
        ),
      },
      {
        path: "memory",
        element: (
          <EitherPage
            phone={<PhoneMemoryScreen />}
            computer={<MemoryScreen />}
            outline={{ title: "settings.memory", body: <MemorySkeleton /> }}
          />
        ),
      },
      {
        path: "instructions",
        element: page(<InstructionsScreen />, { title: "prefs.instructions", body: <InstructionsSkeleton /> }),
      },
      { path: "data", element: page(<DataScreen />, { title: "prefs.data", body: <DataSkeleton /> }) },
      {
        path: "devices",
        element: page(<DevicesScreen />, {
          title: "devices.title",
          body: narrow(<SectionsSkeleton sections={[4, 2]} />),
        }),
      },
      {
        path: "apps",
        element: page(<InstalledAppsScreen />, {
          title: "apps.settings.title",
          body: narrow(<SectionsSkeleton sections={[3]} firstTitled={false} control="button" />),
        }),
      },
      {
        path: "this-mac",
        element: page(<ThisMacScreen />, {
          title: "executor.thisMac.title",
          body: narrow(<SectionsSkeleton sections={[1, 2, 3]} firstTitled={false} />),
        }),
      },
      {
        path: "browser",
        element: page(<UserBrowserScreen />, {
          title: "code.userBrowser.title",
          body: narrow(<SectionsSkeleton sections={[1, 2]} />),
        }),
      },
      ...companySettingsRoutes,
      { path: "*", element: <Navigate to="/settings" replace /> },
    ],
  },
];
