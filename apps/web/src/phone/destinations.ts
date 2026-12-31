import type { MessageKey } from "@polen/shared/i18n";

export type PhoneDestination = {
  id: "chats" | "agent" | "drive";
  label: MessageKey;
  icon: "chats" | "agent" | "drive";
  path: string;
  roots: readonly string[];
  inside?: string;
};

export const agentDestination: PhoneDestination = {
  id: "agent",
  label: "phoneScreens.nav.agent",
  icon: "agent",
  path: "/agents",
  roots: ["/agents"],
};

export const phoneDestinations: readonly PhoneDestination[] = [
  { id: "chats", label: "phoneScreens.nav.chats", icon: "chats", path: "/", roots: ["/"] },
  agentDestination,
  {
    id: "drive",
    label: "phoneScreens.nav.drive",
    icon: "drive",
    path: "/files",
    roots: ["/files", "/drive/trash"],
    inside: "/drive/f/",
  },
];

export const newChatPath = "/new";

function withoutTrailingSlash(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

export function destinationAt(pathname: string): PhoneDestination | null {
  const place = withoutTrailingSlash(pathname);
  return (
    phoneDestinations.find(
      ({ roots, inside }) => roots.includes(place) || (inside !== undefined && place.startsWith(inside)),
    ) ?? null
  );
}

export function barAt({ pathname, search }: { pathname: string; search: string }): PhoneDestination | null {
  const asked = new URLSearchParams(search);
  return asked.has("q") || asked.has("artifact") ? null : destinationAt(pathname);
}
