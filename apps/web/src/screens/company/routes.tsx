import type { RouteObject } from "react-router";
import { lazyNamed } from "../../lib/lazy-page.tsx";
import { CompanyHome, settingsPage as page } from "../../phone/settings/routes.tsx";
import { SectionsSkeleton, SlackSkeleton, TablePageSkeleton } from "../personalize/settings-skeletons.tsx";
import { AdminOnly } from "./admin-only.tsx";
import { TableSkeleton } from "./table-skeleton.tsx";

const load = {
  allowed: () => import("./allowed-screen.tsx"),
  audit: () => import("./audit-screen.tsx"),
  connections: () => import("./connections-screen.tsx"),
  devices: () => import("./devices-screen.tsx"),
  driveAdmin: () => import("./drive-admin-screens.tsx"),
  driveHolds: () => import("./drive-holds-screen.tsx"),
  models: () => import("./models-screen.tsx"),
  people: () => import("./people-screen.tsx"),
  policies: () => import("./policies-screen.tsx"),
  slack: () => import("./slack-screen.tsx"),
  usage: () => import("./usage-screen.tsx"),
};

export const companyPagesCode = Object.values(load);

const AllowedScreen = lazyNamed(load.allowed, "AllowedScreen");
const AuditScreen = lazyNamed(load.audit, "AuditScreen");
const ChatTranscriptScreen = lazyNamed(load.audit, "ChatTranscriptScreen");
const ConnectionsScreen = lazyNamed(load.connections, "ConnectionsScreen");
const DevicesScreen = lazyNamed(load.devices, "DevicesScreen");
const DriveRetentionScreen = lazyNamed(load.driveAdmin, "DriveRetentionScreen");
const DriveSharingScreen = lazyNamed(load.driveAdmin, "DriveSharingScreen");
const DriveHoldsScreen = lazyNamed(load.driveHolds, "DriveHoldsScreen");
const ModelsScreen = lazyNamed(load.models, "ModelsScreen");
const PeopleScreen = lazyNamed(load.people, "PeopleScreen");
const PoliciesScreen = lazyNamed(load.policies, "PoliciesScreen");
const SlackScreen = lazyNamed(load.slack, "SlackScreen");
const UsageScreen = lazyNamed(load.usage, "UsageScreen");

const auditBody = (
  <TablePageSkeleton>
    <TableSkeleton grid="chat-audit-grid" columns={6} rows={6} main={2} />
  </TablePageSkeleton>
);

const driveBody = (
  <TablePageSkeleton toolbar={false}>
    <SectionsSkeleton sections={[1, 1, 1]} />
  </TablePageSkeleton>
);

export const companySettingsRoutes: RouteObject[] = [
  { path: "company", element: <CompanyHome /> },
  {
    element: <AdminOnly />,
    children: [
      {
        path: "company/people",
        element: page(<PeopleScreen />, {
          title: "company.people.title",
          width: "wide",
          body: (
            <TablePageSkeleton>
              <TableSkeleton grid="people-grid" columns={7} rows={6} lead="person" actions />
            </TablePageSkeleton>
          ),
        }),
      },
      {
        path: "company/connections",
        element: page(<ConnectionsScreen />, {
          title: "company.connections.title",
          width: "wide",
          body: (
            <TablePageSkeleton toolbar={false}>
              <TableSkeleton grid="connections-grid" columns={5} rows={3} lead="logo" actions />
            </TablePageSkeleton>
          ),
        }),
      },
      {
        path: "company/models",
        element: page(<ModelsScreen />, {
          title: "company.models.title",
          width: "wide",
          body: (
            <TablePageSkeleton>
              <TableSkeleton grid="co-matrix-skeleton" columns={5} rows={6} actions />
            </TablePageSkeleton>
          ),
        }),
      },
      {
        path: "company/usage",
        element: page(<UsageScreen />, {
          title: "company.usage.title",
          width: "wide",
          body: (
            <TablePageSkeleton>
              <TableSkeleton grid="co-usage-grid" columns={3} rows={5} />
            </TablePageSkeleton>
          ),
        }),
      },
      {
        path: "company/audit",
        element: page(<AuditScreen />, { title: "company.audit.title", width: "wide", body: auditBody }),
      },
      {
        path: "company/audit/chats/:entryId",
        element: page(<ChatTranscriptScreen />, { title: "company.audit.title", width: "wide", body: auditBody }),
      },
      {
        path: "company/connectors",
        element: page(<AllowedScreen />, {
          title: "company.allowed.title",
          body: (
            <TablePageSkeleton>
              <TableSkeleton grid="managed-grid" columns={5} lead="logo" actions />
            </TablePageSkeleton>
          ),
        }),
      },
      {
        path: "company/drive/sharing",
        element: page(<DriveSharingScreen />, { title: "company.drive.sharingTitle", body: driveBody }),
      },
      {
        path: "company/drive/retention",
        element: page(<DriveRetentionScreen />, { title: "company.drive.retentionTitle", body: driveBody }),
      },
      {
        path: "company/drive/holds",
        element: page(<DriveHoldsScreen />, {
          title: "company.holds.title",
          width: "wide",
          body: (
            <TablePageSkeleton toolbar={false}>
              <TableSkeleton grid="holds-grid" columns={6} rows={3} actions />
            </TablePageSkeleton>
          ),
        }),
      },
      {
        path: "company/slack",
        element: page(<SlackScreen />, {
          title: "company.slack.title",
          body: (
            <TablePageSkeleton toolbar={false}>
              <SlackSkeleton />
            </TablePageSkeleton>
          ),
        }),
      },
      {
        path: "company/devices",
        element: page(<DevicesScreen />, {
          title: "company.devices.title",
          width: "wide",
          body: (
            <TablePageSkeleton>
              <TableSkeleton grid="devices-grid" columns={5} actions />
            </TablePageSkeleton>
          ),
        }),
      },
      {
        path: "company/policies",
        element: page(<PoliciesScreen />, {
          title: "company.policies.title",
          body: (
            <TablePageSkeleton toolbar={false}>
              <SectionsSkeleton sections={[3, 4, 3]} />
            </TablePageSkeleton>
          ),
        }),
      },
    ],
  },
];
