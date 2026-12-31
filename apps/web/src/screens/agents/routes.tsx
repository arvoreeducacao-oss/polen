import type { ReactNode } from "react";
import { Navigate, Outlet, useLocation, type RouteObject } from "react-router";
import { AgentDetailLayout, AgentFrameSkeleton, AgentRoute } from "./agent-frame.tsx";
import { AgentPage } from "./agent-page.tsx";
import { AgentsListSkeleton, AgentsScreen } from "./agents-screen.tsx";
import { useAgentAccess } from "./api.ts";
import { AgentConnectorsScreen } from "./connectors-screen.tsx";
import { AgentHistoryScreen } from "./history-screen.tsx";
import { AgentPeopleScreen } from "./people-screen.tsx";
import { AgentPromptScreen } from "./prompt-screen.tsx";
import { BlankPage, LazyPage, lazyNamed } from "../../lib/lazy-page.tsx";
import { PhoneAgentLoading } from "../../phone/agent/agent-loading.tsx";
import { InsideLoading } from "../../phone/agent/inside-loading.tsx";
import { PhoneSettingsLoading } from "../../phone/agent/settings-loading.tsx";
import { PhoneSubjectsLoading } from "../../phone/agent/subjects-loading.tsx";
import { AgentPartRoute } from "../../phone/agents/agent-part-screen.tsx";
import { PhoneAgentsScreen } from "../../phone/agents/agents-screen.tsx";
import { PhoneAgentsLoading } from "../../phone/agents/frame.tsx";
import { agentParts, companyAgentsPath } from "../../phone/agents/parts.ts";
import { CallStage } from "../../phone/call/call-stage.tsx";
import { useAppCalls, useAppMayCall, useCallNow } from "../../phone/call/use-call.ts";
import { MenuOpener } from "../../phone/menu/menu-opener.tsx";
import { usePhoneScreens } from "../../phone/phone-screens.ts";
import { PersonalAgentSkeleton } from "./personal/agent-skeleton.tsx";
import { useAgentVoice } from "./voice/api.ts";
import "../company/company.css";
import "./agents.css";

const PersonalAgentScreen = lazyNamed(() => import("./personal/agent-screen.tsx"), "PersonalAgentScreen");
const PhoneAgentScreen = lazyNamed(() => import("../../phone/agent/agent-screen.tsx"), "PhoneAgentScreen");
const PhoneSubjectsScreen = lazyNamed(() => import("../../phone/agent/subjects-screen.tsx"), "PhoneSubjectsScreen");
const PhoneSubjectScreen = lazyNamed(() => import("../../phone/agent/subject-screen.tsx"), "PhoneSubjectScreen");
const PhoneThemeScreen = lazyNamed(() => import("../../phone/agent/theme-screen.tsx"), "PhoneThemeScreen");
const PhoneLiveScreen = lazyNamed(() => import("../../phone/agent/live-screen.tsx"), "PhoneLiveScreen");
const PhoneSettingsScreen = lazyNamed(() => import("../../phone/agent/settings-screen.tsx"), "PhoneSettingsScreen");
const AgentSettingsScreen = lazyNamed(() => import("./personal/agent-settings.tsx"), "AgentSettingsScreen");
const AgentVoiceScreen = lazyNamed(() => import("./voice/agent-voice-screen.tsx"), "AgentVoiceScreen");
const AgentCallScreen = lazyNamed(() => import("../../phone/call/call-screen.tsx"), "AgentCallScreen");

type PersonalMode = "all" | "subject" | "theme" | "list";

const phonePages: Record<PersonalMode, { loading: ReactNode; screen: ReactNode }> = {
  all: { loading: <PhoneAgentLoading menu={<MenuOpener />} />, screen: <PhoneAgentScreen /> },
  list: { loading: <PhoneSubjectsLoading />, screen: <PhoneSubjectsScreen /> },
  subject: { loading: <InsideLoading />, screen: <PhoneSubjectScreen /> },
  theme: { loading: <InsideLoading />, screen: <PhoneThemeScreen /> },
};

function PersonalAgentRoute({ mode }: { mode: PersonalMode }) {
  const phone = usePhoneScreens();
  if (!phone)
    return (
      <LazyPage fallback={<PersonalAgentSkeleton mode={mode} />}>
        <PersonalAgentScreen mode={mode} />
      </LazyPage>
    );
  return <LazyPage fallback={phonePages[mode].loading}>{phonePages[mode].screen}</LazyPage>;
}

function LiveRoute() {
  if (!usePhoneScreens()) return <Navigate to="/agents" replace />;
  return (
    <LazyPage fallback={<InsideLoading parent="/agents" talks={false} />}>
      <PhoneLiveScreen />
    </LazyPage>
  );
}

function SettingsRoute() {
  if (usePhoneScreens())
    return (
      <LazyPage fallback={<PhoneSettingsLoading />}>
        <PhoneSettingsScreen />
      </LazyPage>
    );
  return (
    <LazyPage fallback={<BlankPage />}>
      <AgentSettingsScreen />
    </LazyPage>
  );
}

function VoiceRoute() {
  const phone = usePhoneScreens();
  const calls = useAppCalls();
  const mayCall = useAppMayCall();
  const { kind } = useCallNow();
  const voice = useAgentVoice().data?.voice;
  const explains = voice !== undefined && !(voice.allowed && voice.available && voice.agentOn);
  if (phone && calls && (kind !== "none" || !explains))
    return (
      <LazyPage fallback={<CallStage phase="still" />}>
        <AgentCallScreen />
      </LazyPage>
    );
  if (phone && mayCall && !calls) return <CallStage phase="still" />;
  return (
    <LazyPage fallback={<BlankPage />}>
      <AgentVoiceScreen />
    </LazyPage>
  );
}

function CompanyAgentsRoute() {
  return usePhoneScreens() ? <PhoneAgentsScreen /> : <AgentsScreen />;
}

function AgentsGate() {
  const { ready, allowed } = useAgentAccess();
  const location = useLocation();
  const phone = usePhoneScreens();
  const list = location.pathname === companyAgentsPath;
  if (!ready && phone) return <PhoneAgentsLoading parent={list ? "/" : companyAgentsPath} />;
  if (!ready) return list ? <AgentsListSkeleton /> : <AgentFrameSkeleton />;
  if (!allowed) return <Navigate to="/" replace />;
  return <Outlet />;
}

export const agentsRoutes: RouteObject[] = [
  { path: "agents", element: <PersonalAgentRoute mode="all" /> },
  { path: "agents/me", element: <Navigate to="/agents" replace /> },
  { path: "agents/me/connectors", element: <SettingsRoute /> },
  { path: "agents/me/subjects", element: <PersonalAgentRoute mode="list" /> },
  {
    path: "agents/voice",
    element: <VoiceRoute />,
  },
  { path: "agents/me/live/:conversationId?", element: <LiveRoute /> },
  { path: "agents/me/subjects/:subjectId", element: <PersonalAgentRoute mode="subject" /> },
  { path: "agents/me/themes/:themeId", element: <PersonalAgentRoute mode="theme" /> },
  {
    element: <AgentsGate />,
    children: [
      { path: "agents/company", element: <CompanyAgentsRoute /> },
      {
        path: "agents/:slug",
        element: <AgentRoute />,
        children: [
          { index: true, element: <AgentPage /> },
          ...agentParts.map((part) => ({ path: part, element: <AgentPartRoute part={part} /> })),
          {
            element: <AgentDetailLayout />,
            children: [
              { path: "prompt", element: <AgentPromptScreen /> },
              { path: "connectors", element: <AgentConnectorsScreen /> },
              { path: "people", element: <AgentPeopleScreen /> },
              { path: "history", element: <AgentHistoryScreen /> },
            ],
          },
        ],
      },
    ],
  },
];
