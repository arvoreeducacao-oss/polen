import { CompassIcon, LockKeyIcon } from "./components/icons.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, Navigate, Outlet, createBrowserRouter, matchPath, useLocation, useNavigate } from "react-router";
import { thisComputerQuestionPath, thisComputerSettingsPath } from "@polen/shared";
import type { Locale } from "@polen/shared/i18n";
import { Sidebar } from "./components/sidebar.tsx";
import { EmptyState, ErrorState, ShellSkeleton } from "./components/states.tsx";
import { ApiError, api } from "./lib/api.ts";
import { computerStateOf, useComputerState } from "./lib/computer.ts";
import { useKeepCurrent } from "./lib/computer-update.ts";
import { waitsForFirstAnswer } from "./lib/first-answer.ts";
import { isNewChatKey } from "./lib/keyboard.ts";
import { I18nProvider, browserLocale, useI18n } from "./lib/i18n.tsx";
import { RouteError } from "./components/route-error.tsx";
import { LayoutProvider } from "./lib/layout.tsx";
import { applyOfflinePolicy, claimOfflineCopies } from "./lib/offline-store.ts";
import { keys, usePreferences, useRecentConversations } from "./lib/queries.ts";
import { useAppliedTheme } from "./lib/theme.ts";
import { useAppliedMotion } from "./components/motion.tsx";
import { agentsRoutes } from "./screens/agents/routes.tsx";
import { AnalysisRunner } from "./screens/analysis/runner.tsx";
import { AppWindowScreen } from "./screens/apps/app-window.tsx";
import { AppsRoute } from "./phone/apps/routes.tsx";
import { ApprovalsRedirect } from "./screens/approvals/approvals-redirect.tsx";
import { WaitingNotice } from "./screens/approvals/waiting-notice.tsx";
import { ChatScreen } from "./screens/chat/chat-screen.tsx";
import { useCompanyMe } from "./screens/company/queries.ts";
import { ConnectScreen } from "./screens/connect/connect-screen.tsx";
import { aiSetupLater, noAiRedirect } from "./screens/connect/no-ai.tsx";
import { filesRoutes } from "./screens/files/routes.tsx";
import { codeRoutes } from "./screens/code/routes.tsx";
import { useScreensFullPage } from "./screens/drive/full-page.ts";
import { DriveItemLoading } from "./screens/drive/item-skeleton.tsx";
import { driveRoutes } from "./screens/drive/routes.tsx";
import { warmDriveLinks } from "./screens/drive/warm-item.ts";
import { personalizeRoutes } from "./screens/personalize/routes.tsx";
import { QuickAskScreen } from "./screens/quick/quick-screen.tsx";
import { ThisComputerLayout, thisComputerRoutes } from "./screens/this-mac/this-computer-layout.tsx";
import { QuestionLayerScreen } from "./screens/this-mac/question-layer.tsx";
import { TurnOnScreen } from "./screens/this-mac/turn-on-screen.tsx";
import { UnreachableScreen } from "./screens/this-mac/unreachable-screen.tsx";
import { tasksRoutes } from "./screens/tasks/routes.tsx";
import { useCompanyAccount } from "./screens/welcome/account.ts";
import { WelcomeScreen } from "./screens/welcome/welcome-screen.tsx";
import { workRoutes } from "./screens/work/routes.tsx";
import { PhoneOnboarding } from "./screens/phone/phone-onboarding.tsx";
import { PhoneShell, PhoneShellSkeleton } from "./phone/phone-shell.tsx";
import { useAppliedPhoneScreens, usePhoneScreens } from "./phone/phone-screens.ts";
import { HomeRoute, NewChatRoute, SearchRoute } from "./phone/routes.tsx";

function SignedOut() {
  const { t } = useI18n();
  return (
    <EmptyState icon={<LockKeyIcon size={26} />} title={t("auth.signedOut")}>
      <p className="sub2">{t("auth.signedOutHelp")}</p>
    </EmptyState>
  );
}

function Shell() {
  const navigate = useNavigate();
  const location = useLocation();
  const client = useQueryClient();
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const computer = useComputerState();
  useKeepCurrent();
  const waking = !me.data && computer === "starting";
  const [openedWhileWaking, setOpenedWhileWaking] = useState(false);
  if (waking && !openedWhileWaking) setOpenedWhileWaking(true);
  const local = me.data !== undefined && me.data.mode !== "server";
  const account = useCompanyAccount(local);
  const company = useCompanyMe();
  const recent = useRecentConversations();
  const screensFullPage = useScreensFullPage();
  const phoneScreens = usePhoneScreens();
  const page = useRef<HTMLDivElement>(null);
  const owner = me.data ? (me.data.person?.sub ?? me.data.mode) : null;

  useEffect(() => {
    if (owner) void claimOfflineCopies(owner);
  }, [owner]);

  useEffect(() => warmDriveLinks(client, document), [client]);

  const offlineChats = company.data?.policies.privacy.offlineChats;

  useEffect(() => {
    if (offlineChats !== undefined) void applyOfflinePolicy(offlineChats);
  }, [offlineChats]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (isNewChatKey(event)) {
        event.preventDefault();
        navigate("/");
      }
      if (event.key.toLowerCase() === "k") {
        event.preventDefault();
        navigate("/search");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  const itemId = matchPath("/drive/i/:itemId", location.pathname)?.params.itemId;
  const shellSkeleton = <ShellSkeleton page={itemId ? <DriveItemLoading itemId={itemId} /> : undefined} />;
  const computerAway = me.error instanceof ApiError && computerStateOf(me.error.code) !== null;
  if (me.isLoading && !openedWhileWaking) return phoneScreens ? <PhoneShellSkeleton /> : shellSkeleton;
  if (me.error instanceof ApiError && me.error.status === 401) return <SignedOut />;
  if (computerAway && !openedWhileWaking) return shellSkeleton;
  if (me.error && !computerAway && !waking) return <ErrorState error={me.error} onRetry={() => void me.refetch()} />;
  if (local && location.pathname === "/welcome") return <WelcomeScreen />;
  if (me.data && me.data.connections === 0) {
    const unsure = [company, account, recent].some(waitsForFirstAnswer);
    if (unsure && !openedWhileWaking) return shellSkeleton;
    const setup = unsure
      ? null
      : noAiRedirect({
          pathname: location.pathname,
          conversations: recent.data?.length ?? 0,
          ownConnections: me.data.connections,
          companyConnections: company.data?.connections.length ?? 0,
          local,
          linked: account.data?.status === "linked",
          setupLater: aiSetupLater(),
        });
    if (setup) return <Navigate to={setup} replace />;
  }
  if (location.pathname === "/connect") return <ConnectScreen />;

  return (
    <LayoutProvider>
      <div ref={page} className={screensFullPage ? "app full-page" : "app"}>
        <WaitingNotice />
        {phoneScreens ? null : <Sidebar overlay={screensFullPage} />}
        <Outlet />
        <AnalysisRunner />
        <PhoneOnboarding />
        {phoneScreens ? <PhoneShell page={page} /> : null}
      </div>
    </LayoutProvider>
  );
}

function PageNotFound() {
  const { t } = useI18n();
  return (
    <main className="main">
      <EmptyState icon={<CompassIcon size={24} />} title={t("common.pageNotFound")}>
        <Link className="btn" to="/">
          {t("offline.backHome")}
        </Link>
      </EmptyState>
    </main>
  );
}

function Providers({ children }: { children: ReactNode }) {
  const preferences = usePreferences();
  const locale: Locale =
    !preferences.data || preferences.data.locale === "auto" ? browserLocale() : preferences.data.locale;
  useAppliedTheme(preferences.data?.theme);
  useAppliedMotion(preferences.data?.motion);
  useAppliedPhoneScreens();
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return <I18nProvider locale={locale}>{children}</I18nProvider>;
}

export function Root() {
  return (
    <Providers>
      <Shell />
    </Providers>
  );
}

function TopLevelRouteError() {
  return (
    <I18nProvider locale={browserLocale()}>
      <RouteError />
    </I18nProvider>
  );
}

export const router = createBrowserRouter([
  {
    path: "/unreachable",
    element: (
      <Providers>
        <UnreachableScreen />
      </Providers>
    ),
    errorElement: <TopLevelRouteError />,
  },
  {
    path: "/this-mac/start",
    element: (
      <Providers>
        <TurnOnScreen />
      </Providers>
    ),
    errorElement: <TopLevelRouteError />,
  },
  {
    path: "/quick",
    element: (
      <Providers>
        <QuickAskScreen />
      </Providers>
    ),
    errorElement: <TopLevelRouteError />,
  },
  {
    path: thisComputerSettingsPath,
    element: (
      <Providers>
        <ThisComputerLayout />
      </Providers>
    ),
    errorElement: <TopLevelRouteError />,
    children: thisComputerRoutes,
  },
  {
    path: thisComputerQuestionPath,
    element: (
      <Providers>
        <QuestionLayerScreen />
      </Providers>
    ),
    errorElement: <TopLevelRouteError />,
  },
  {
    path: "/apps/:appId",
    element: (
      <Providers>
        <AppWindowScreen />
      </Providers>
    ),
    errorElement: <TopLevelRouteError />,
  },
  {
    path: "/",
    element: <Root />,
    errorElement: <TopLevelRouteError />,
    children: [
      {
        errorElement: <RouteError />,
        children: [
          { index: true, element: <HomeRoute /> },
          { path: "new", element: <NewChatRoute /> },
          { path: "connect", element: null },
          { path: "welcome", element: null },
          { path: "c/:conversationId", element: <ChatScreen /> },
          { path: "search", element: <SearchRoute /> },
          { path: "approvals", element: <ApprovalsRedirect /> },
          ...filesRoutes,
          { path: "apps", element: <AppsRoute /> },
          ...workRoutes,
          ...codeRoutes,
          ...driveRoutes,
          ...personalizeRoutes,
          ...tasksRoutes,
          ...agentsRoutes,
          { path: "*", element: <PageNotFound /> },
        ],
      },
    ],
  },
]);
