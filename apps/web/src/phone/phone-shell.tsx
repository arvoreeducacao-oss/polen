import type { RefObject } from "react";
import { matchPath, useLocation } from "react-router";
import { useI18n } from "../lib/i18n.tsx";
import { PhoneAgentLoading } from "./agent/agent-loading.tsx";
import { PhoneBackGuard } from "./back-guard.tsx";
import { CallHost } from "./call/call-host.tsx";
import { PhoneChatLoading } from "./chat/chat-screen.tsx";
import { destinationAt } from "./destinations.ts";
import { usePlainAppKeyboard } from "./app-keyboard.ts";
import { useKeyboardRoom } from "./keyboard-room.ts";
import { MenuOpenerView } from "./menu/menu-opener.tsx";
import { PhoneMenu } from "./menu/phone-menu.tsx";
import { PhoneNewChatLoading } from "./new/new-chat-loading.tsx";
import { PhoneTop } from "./phone-top.tsx";
import { useRecentsForApp } from "./recents-for-app.ts";
import { PhoneListSkeleton } from "./states.tsx";
import { PhoneTabBar, PhoneTabBarView } from "./tab-bar.tsx";
import { ToastHost } from "./toast.tsx";

export function PhoneShell({ page }: { page: RefObject<HTMLElement | null> }) {
  useKeyboardRoom(true);
  usePlainAppKeyboard();
  useRecentsForApp();
  return (
    <>
      <PhoneBackGuard />
      <PhoneTabBar />
      <CallHost />
      <ToastHost />
      <PhoneMenu page={page} />
    </>
  );
}

export function PhoneShellSkeleton() {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const here = destinationAt(pathname);
  const chatId = matchPath("/c/:conversationId", pathname)?.params.conversationId;
  if (chatId)
    return (
      <div className="app">
        <PhoneChatLoading conversationId={chatId} />
      </div>
    );
  const menu = <MenuOpenerView waiting={0} />;
  if (here?.id === "agent" || here?.id === "chats")
    return (
      <div className="app">
        {here.id === "agent" ? <PhoneAgentLoading menu={menu} /> : <PhoneNewChatLoading menu={menu} />}
        <PhoneTabBarView here={here} />
      </div>
    );
  return (
    <div className="app">
      <main className="main ph-screen">
        {here ? <PhoneTop title={t(here.label)} menu={menu} /> : null}
        <PhoneListSkeleton label={t("common.loading")} />
      </main>
      {here ? <PhoneTabBarView here={here} /> : null}
    </div>
  );
}
