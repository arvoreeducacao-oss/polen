import { matchPath, useLocation } from "react-router";
import { useI18n } from "../lib/i18n.tsx";
import { PhoneAgentLoading } from "./agent/agent-loading.tsx";
import { PhoneBackGuard } from "./back-guard.tsx";
import { CallHost } from "./call/call-host.tsx";
import { PhoneChatLoading } from "./chat/chat-screen.tsx";
import { destinationAt } from "./destinations.ts";
import { usePlainAppKeyboard } from "./app-keyboard.ts";
import { useKeyboardRoom } from "./keyboard-room.ts";
import { PhoneListSkeleton } from "./states.tsx";
import { PhoneTabBar, PhoneTabBarView } from "./tab-bar.tsx";
import { ToastHost } from "./toast.tsx";

export function PhoneShell() {
  useKeyboardRoom(true);
  usePlainAppKeyboard();
  return (
    <>
      <PhoneBackGuard />
      <PhoneTabBar />
      <CallHost />
      <ToastHost />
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
  if (here?.id === "agent")
    return (
      <div className="app">
        <PhoneAgentLoading />
        <PhoneTabBarView here={here} waiting={0} />
      </div>
    );
  return (
    <div className="app">
      <main className="main ph-screen">
        <header className="ph-top">
          <h1 className="ph-cut">{here ? t(here.label) : ""}</h1>
        </header>
        <PhoneListSkeleton card={here?.id === "chats"} label={t("common.loading")} />
      </main>
      {here ? <PhoneTabBarView here={here} waiting={0} /> : null}
    </div>
  );
}
