import type { Icon } from "@phosphor-icons/react";
import { useLocation, useNavigate } from "react-router";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../lib/i18n.tsx";
import { appDrawsBar, useAppBar, type AppBar } from "./app-bar.ts";
import { appIcon } from "./app-icons.ts";
import { GlassBar } from "./bar/glass-bar.tsx";
import { barAt, newChatPath, phoneDestinations, type PhoneDestination } from "./destinations.ts";
import { AgentIcon, ChatIcon, ComposeIcon, FolderIcon } from "./icons.tsx";
import { useNeedsYou } from "./needs-you.ts";
import { phoneScroller } from "./scroller.ts";
import { feel } from "./touch.ts";

const shapes: Record<PhoneDestination["icon"], Icon> = { chats: ChatIcon, agent: AgentIcon, drive: FolderIcon };

function DestinationIcon({ icon, on }: { icon: PhoneDestination["icon"]; on: boolean }) {
  const Shape = shapes[icon];
  return <Shape weight={on ? "fill" : "bold"} />;
}

function toTheTop(): void {
  phoneScroller()?.scrollTo({ top: 0, behavior: "smooth" });
}

const newChatId = "new";

type TabBar = { here: PhoneDestination; waiting: number; onHere: () => void };

export function barForApp({
  here,
  waiting,
  name,
}: {
  here: PhoneDestination;
  waiting: number;
  name: (key: MessageKey) => string;
}): AppBar {
  return {
    items: phoneDestinations.map(({ id, label, icon }) => ({
      id,
      label: name(label),
      icon: appIcon(icon),
      iconOn: appIcon(`${icon}On`),
      ...(id === "chats" && waiting > 0 ? { badge: waiting } : {}),
    })),
    active: here.id,
    action: { id: newChatId, label: name("nav.newChat"), icon: appIcon("compose") },
  };
}

function useChoose({ here, onHere }: Pick<TabBar, "here" | "onHere">): (id: string) => void {
  const navigate = useNavigate();
  return (id) => {
    if (id === here.id) return onHere();
    const path = id === newChatId ? newChatPath : phoneDestinations.find((destination) => destination.id === id)?.path;
    if (path) void navigate(path);
  };
}

function AppTabBar({ here, waiting, onHere }: TabBar) {
  const { t } = useI18n();
  useAppBar({ bar: barForApp({ here, waiting, name: t }), choose: useChoose({ here, onHere }) });
  return null;
}

export function PhoneTabBarView({ onHere = toTheTop, ...bar }: Omit<TabBar, "onHere"> & { onHere?: () => void }) {
  return appDrawsBar() ? <AppTabBar {...bar} onHere={onHere} /> : <PageTabBar {...bar} onHere={onHere} />;
}

function PageTabBar({ here, waiting, onHere }: TabBar) {
  const { t, plural } = useI18n();
  const choose = useChoose({ here, onHere });
  return (
    <>
      <div className="ph-veil" aria-hidden="true" />
      <GlassBar
        label={t("phoneScreens.nav.label")}
        active={here.id}
        items={phoneDestinations.map(({ id, label, icon, path }) => {
          const count = id === "chats" ? waiting : 0;
          return {
            id,
            label: t(label),
            name: count > 0 ? plural("phoneScreens.nav.chatsWaiting", count) : undefined,
            count,
            to: path,
            icon: (on) => <DestinationIcon icon={icon} on={on} />,
          };
        })}
        action={{
          label: t("nav.newChat"),
          to: newChatPath,
          icon: <ComposeIcon />,
          onPick: () => feel("tap"),
        }}
        onStep={() => feel("pick")}
        onPick={(id, dragged) => {
          if (!dragged) feel(id === here.id ? "tap" : "pick");
          choose(id);
        }}
      />
    </>
  );
}

export function PhoneTabBar() {
  const location = useLocation();
  const navigate = useNavigate();
  const here = barAt(location);
  const waiting = useNeedsYou().length;
  if (!here) return null;
  const atRoot = location.pathname + location.search === here.path;
  return (
    <PhoneTabBarView
      here={here}
      waiting={waiting}
      onHere={() => {
        if (atRoot) toTheTop();
        else void navigate(here.path);
      }}
    />
  );
}
