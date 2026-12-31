import type { RouteObject } from "react-router";
import { lazyNamed } from "../../lib/lazy-page.tsx";
import { CompanyHome, settingsPage as page } from "../../phone/settings/routes.tsx";
import { AdminOnly } from "./admin-only.tsx";

const AllowedScreen = lazyNamed(() => import("./allowed-screen.tsx"), "AllowedScreen");
const AuditScreen = lazyNamed(() => import("./audit-screen.tsx"), "AuditScreen");
const ChatTranscriptScreen = lazyNamed(() => import("./audit-screen.tsx"), "ChatTranscriptScreen");
const ConnectionsScreen = lazyNamed(() => import("./connections-screen.tsx"), "ConnectionsScreen");
const DevicesScreen = lazyNamed(() => import("./devices-screen.tsx"), "DevicesScreen");
const DriveRetentionScreen = lazyNamed(() => import("./drive-admin-screens.tsx"), "DriveRetentionScreen");
const DriveSharingScreen = lazyNamed(() => import("./drive-admin-screens.tsx"), "DriveSharingScreen");
const DriveHoldsScreen = lazyNamed(() => import("./drive-holds-screen.tsx"), "DriveHoldsScreen");
const ModelsScreen = lazyNamed(() => import("./models-screen.tsx"), "ModelsScreen");
const PeopleScreen = lazyNamed(() => import("./people-screen.tsx"), "PeopleScreen");
const PoliciesScreen = lazyNamed(() => import("./policies-screen.tsx"), "PoliciesScreen");
const SlackScreen = lazyNamed(() => import("./slack-screen.tsx"), "SlackScreen");
const UsageScreen = lazyNamed(() => import("./usage-screen.tsx"), "UsageScreen");

export const companySettingsRoutes: RouteObject[] = [
  { path: "company", element: <CompanyHome /> },
  {
    element: <AdminOnly />,
    children: [
      { path: "company/people", element: page(<PeopleScreen />) },
      { path: "company/connections", element: page(<ConnectionsScreen />) },
      { path: "company/models", element: page(<ModelsScreen />) },
      { path: "company/usage", element: page(<UsageScreen />) },
      { path: "company/audit", element: page(<AuditScreen />) },
      { path: "company/audit/chats/:entryId", element: page(<ChatTranscriptScreen />) },
      { path: "company/connectors", element: page(<AllowedScreen />) },
      { path: "company/drive/sharing", element: page(<DriveSharingScreen />) },
      { path: "company/drive/retention", element: page(<DriveRetentionScreen />) },
      { path: "company/drive/holds", element: page(<DriveHoldsScreen />) },
      { path: "company/slack", element: page(<SlackScreen />) },
      { path: "company/devices", element: page(<DevicesScreen />) },
      { path: "company/policies", element: page(<PoliciesScreen />) },
    ],
  },
];
