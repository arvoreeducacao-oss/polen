import type { Icon } from "@phosphor-icons/react";
import { useLocation, useNavigate } from "react-router";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../lib/i18n.tsx";
import { appDrawsBar, useAppBar, type AppBar } from "./app-bar.ts";
import { appIcon } from "../components/icon-paths.ts";
import { GlassBar } from "./bar/glass-bar.tsx";
import { barAt, phoneDestinations, type PhoneDestination } from "./destinations.ts";
import { AgentIcon, ChatIcon, FolderIcon } from "../components/icons.tsx";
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

const search = { id: "search", path: "/search" };

type TabBar = { here: PhoneDestination; onHere: () => void };

export function barForApp({ here, name }: { here: PhoneDestination; name: (key: MessageKey) => string }): AppBar {
  return {
    items: phoneDestinations.map(({ id, label, icon }) => ({
      id,
      label: name(label),
      icon: appIcon(icon),
      iconOn: appIcon(`${icon}On`),
    })),
    active: here.id,
    action: { id: search.id, label: name("nav.search"), icon: appIcon("search") },
  };
}

function useChoose({ here, onHere }: TabBar): (id: string) => void {
  const navigate = useNavigate();
  return (id) => {
    if (id === here.id) return onHere();
    const path = [...phoneDestinations, search].find((place) => place.id === id)?.path;
    if (path) void navigate(path);
  };
}

function AppTabBar({ here, onHere }: TabBar) {
  const { t } = useI18n();
  useAppBar({ bar: barForApp({ here, name: t }), choose: useChoose({ here, onHere }) });
  return null;
}

export function PhoneTabBarView({ onHere = toTheTop, ...bar }: Omit<TabBar, "onHere"> & { onHere?: () => void }) {
  return appDrawsBar() ? <AppTabBar {...bar} onHere={onHere} /> : <PageTabBar {...bar} onHere={onHere} />;
}

function PageTabBar({ here, onHere }: TabBar) {
  const { t } = useI18n();
  const choose = useChoose({ here, onHere });
  return (
    <>
      <div className="ph-veil" aria-hidden="true" />
      <GlassBar
        label={t("phoneScreens.nav.label")}
        active={here.id}
        items={phoneDestinations.map(({ id, label, icon, path }) => ({
          id,
          label: t(label),
          to: path,
          icon: (on) => <DestinationIcon icon={icon} on={on} />,
        }))}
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
  if (!here) return null;
  const atRoot = location.pathname + location.search === here.path;
  return (
    <PhoneTabBarView
      here={here}
      onHere={() => {
        if (atRoot) toTheTop();
        else void navigate(here.path);
      }}
    />
  );
}
