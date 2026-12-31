import { ChatCircleIcon, FolderIcon } from "@phosphor-icons/react";
import { useLocation, useNavigate } from "react-router";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../lib/i18n.tsx";
import { appDrawsBar, useAppBar, type AppBar } from "./app-bar.ts";
import { appIcons } from "./app-icons.ts";
import { GlassBar } from "./bar/glass-bar.tsx";
import { barAt, phoneDestinations, type PhoneDestination } from "./destinations.ts";
import { AgentIcon } from "./icons.tsx";
import { useNeedsYou } from "./needs-you.ts";
import { phoneScroller } from "./scroller.ts";
import { feel } from "./touch.ts";

function DestinationIcon({ icon, on }: { icon: PhoneDestination["icon"]; on: boolean }) {
  if (icon === "agent") return <AgentIcon />;
  const Shape = icon === "chats" ? ChatCircleIcon : FolderIcon;
  return <Shape size={24} weight={on ? "fill" : "bold"} aria-hidden="true" />;
}

function toTheTop(): void {
  phoneScroller()?.scrollTo({ top: 0, behavior: "smooth" });
}

type TabBar = { here: PhoneDestination; waiting: number; onHere: () => void };

const drawings: Record<PhoneDestination["icon"], { icon: string; iconOn?: string }> = {
  chats: { icon: appIcons.chats, iconOn: appIcons.chatsOn },
  agent: { icon: appIcons.agent },
  drive: { icon: appIcons.drive, iconOn: appIcons.driveOn },
};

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
      ...drawings[icon],
      ...(id === "chats" && waiting > 0 ? { badge: waiting } : {}),
    })),
    active: here.id,
  };
}

function useChoose({ here, onHere }: Pick<TabBar, "here" | "onHere">): (id: string) => void {
  const navigate = useNavigate();
  return (id) => {
    if (id === here.id) return onHere();
    const path = phoneDestinations.find((destination) => destination.id === id)?.path;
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
