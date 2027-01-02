export type IconName =
  | "chats"
  | "chatsOn"
  | "agent"
  | "agentOn"
  | "agents"
  | "agentsLine"
  | "drive"
  | "driveOn"
  | "compose"
  | "menu"
  | "search"
  | "settings"
  | "projects"
  | "tasks"
  | "apps"
  | "research"
  | "image"
  | "temporary";
export type IconPath = { d: string; line?: number; solid?: boolean; holes?: boolean };

const line = (d: string): IconPath => ({ d, line: 2 });
const solid = (d: string): IconPath => ({ d, solid: true });
const magnifier = line("M10.9 4a6.9 6.9 0 1 0 0 13.8a6.9 6.9 0 0 0 0-13.8z");

export const iconPaths: Record<IconName, IconPath[]> = {
  chats: [
    line(
      "M9.40 8.40A6.1 6.1 0 1 1 6.69 19.96L4.57 20.56A0.76 0.76 0 0 1 3.64 19.63L3.94 17.21A6.1 6.1 0 0 1 9.40 8.40z",
    ),
    line("M11.28 5.39A5.1 5.1 0 1 1 18.48 12.47"),
  ],
  chatsOn: [
    solid(
      "M9.40 7.40A7.1 7.1 0 1 1 6.24 20.86L3.78 21.55A0.89 0.89 0 0 1 2.69 20.47L3.04 17.66A7.1 7.1 0 0 1 9.40 7.40z",
    ),
    solid("M9.97 5.62A6.1 6.1 0 1 1 18.27 13.78A8.9 8.9 0 0 0 9.97 5.62z"),
  ],
  agent: [
    line("M12 3.8a8.2 8.2 0 1 0 0 16.4a8.2 8.2 0 0 0 0-16.4z"),
    solid("M10 9.2a1 1 0 0 1 1 1v2.2a1 1 0 0 1-2 0v-2.2a1 1 0 0 1 1-1z"),
    solid("M14.6 9.2a1 1 0 0 1 1 1v2.2a1 1 0 0 1-2 0v-2.2a1 1 0 0 1 1-1z"),
  ],
  agentOn: [
    {
      d: "M12 2.8a9.2 9.2 0 1 0 0 18.4a9.2 9.2 0 0 0 0-18.4zM10.15 8.3a1.15 1.15 0 0 1 1.15 1.15v2.5a1.15 1.15 0 0 1-2.3 0v-2.5a1.15 1.15 0 0 1 1.15-1.15zM15.35 8.3a1.15 1.15 0 0 1 1.15 1.15v2.5a1.15 1.15 0 0 1-2.3 0v-2.5a1.15 1.15 0 0 1 1.15-1.15z",
      solid: true,
      holes: true,
    },
  ],
  agents: [
    {
      d: "M9.5 7.6a7.2 7.2 0 1 0 0 14.4a7.2 7.2 0 0 0 0-14.4zM8.35 12a.95.95 0 0 1 .95.95v2a.95.95 0 0 1-1.9 0v-2a.95.95 0 0 1 .95-.95zM12.45 12a.95.95 0 0 1 .95.95v2a.95.95 0 0 1-1.9 0v-2a.95.95 0 0 1 .95-.95z",
      solid: true,
      holes: true,
    },
    solid("M11 6A5.7 5.7 0 1 1 18.3 13.3 9.1 9.1 0 0 0 11 6z"),
  ],
  agentsLine: [
    line("M9.4 8.4a6.1 6.1 0 1 0 0 12.2a6.1 6.1 0 0 0 0-12.2z"),
    { d: "M7.7 13.5v2M11.1 13.5v2", line: 1.8 },
    line("M11.28 5.39A5.1 5.1 0 1 1 18.48 12.47"),
  ],
  drive: [
    line(
      "M4 8.7a4 4 0 0 1 4-4h1.5c1 0 1.95.4 2.65 1.1l.55.55c.4.4.95.65 1.5.65H16a4 4 0 0 1 4 4v4.2a4.2 4.2 0 0 1-4.2 4.2H8.2A4.2 4.2 0 0 1 4 15.2z",
    ),
    line("M4.6 11.2h14.8"),
  ],
  driveOn: [
    solid("M3 10V8.7a5 5 0 0 1 5-5h1.5c1.26 0 2.47.5 3.36 1.4l.55.54c.2.23.5.36.79.36H16a5 5 0 0 1 4.9 4z"),
    solid("M3 11.9h18v3.3a5.2 5.2 0 0 1-5.2 5.2H8.2A5.2 5.2 0 0 1 3 15.2z"),
  ],
  compose: [
    line("M12.2 4H9a5 5 0 0 0-5 5v6a5 5 0 0 0 5 5h6a5 5 0 0 0 5-5v-3.2"),
    {
      d: "M18.4 3.2a1.7 1.7 0 0 1 2.4 2.4l-7.9 7.9a2 2 0 0 1-.9.5l-2.3.6a.25.25 0 0 1-.3-.3l.6-2.3a2 2 0 0 1 .5-.9z",
      solid: true,
      line: 1,
    },
  ],
  menu: [{ d: "M3.75 8.6h16.5M3.75 15.4h10.85", line: 2.25 }],
  search: [magnifier, { d: "M16.2 16.2l4 4", line: 2.4 }],
  settings: [
    line("M4 8h4.2M14.6 8H20M4 16h5.4M15.8 16H20"),
    line("M11.4 5.4a2.6 2.6 0 1 0 0 5.2a2.6 2.6 0 0 0 0-5.2z"),
    line("M12.6 13.4a2.6 2.6 0 1 0 0 5.2a2.6 2.6 0 0 0 0-5.2z"),
  ],
  projects: [
    line(
      "M7.8 10.6h8.4a3.8 3.8 0 0 1 3.8 3.8v2a3.8 3.8 0 0 1-3.8 3.8h-8.4a3.8 3.8 0 0 1-3.8-3.8v-2a3.8 3.8 0 0 1 3.8-3.8z",
    ),
    line("M6.4 7.3h11.2M8.8 4h6.4"),
  ],
  tasks: [line("M12 3.8a8.2 8.2 0 1 0 0 16.4a8.2 8.2 0 0 0 0-16.4z"), line("M8.6 12.3l2.4 2.4 4.5-4.9")],
  apps: [
    line("M6.3 4h1.8a2.3 2.3 0 0 1 2.3 2.3v1.8a2.3 2.3 0 0 1-2.3 2.3H6.3A2.3 2.3 0 0 1 4 8.1V6.3A2.3 2.3 0 0 1 6.3 4z"),
    line(
      "M15.9 4h1.8A2.3 2.3 0 0 1 20 6.3v1.8a2.3 2.3 0 0 1-2.3 2.3h-1.8a2.3 2.3 0 0 1-2.3-2.3V6.3A2.3 2.3 0 0 1 15.9 4z",
    ),
    line(
      "M6.3 13.6h1.8a2.3 2.3 0 0 1 2.3 2.3v1.8A2.3 2.3 0 0 1 8.1 20H6.3A2.3 2.3 0 0 1 4 17.7v-1.8a2.3 2.3 0 0 1 2.3-2.3z",
    ),
    line(
      "M15.9 13.6h1.8a2.3 2.3 0 0 1 2.3 2.3v1.8a2.3 2.3 0 0 1-2.3 2.3h-1.8a2.3 2.3 0 0 1-2.3-2.3v-1.8a2.3 2.3 0 0 1 2.3-2.3z",
    ),
  ],
  research: [
    magnifier,
    { d: "M16.2 16.2l4 4", line: 2.4 },
    solid(
      "M10.9 7C11.34 9.73 12.07 10.46 14.8 10.9C12.07 11.34 11.34 12.07 10.9 14.8C10.46 12.07 9.73 11.34 7 10.9C9.73 10.46 10.46 9.73 10.9 7z",
    ),
  ],
  image: [
    line("M9 4h6a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5z"),
    line("M4.6 16.6l2.9-2.7a2.4 2.4 0 0 1 3.3 0l1.2 1.1 1.6-1.5a2.4 2.4 0 0 1 3.3 0l2.6 2.5"),
    solid("M9.3 7.8a1.5 1.5 0 1 0 0 3a1.5 1.5 0 0 0 0-3z"),
  ],
  temporary: [
    line(
      "M12.11 3.80A8.2 8.2 0 0 1 15.04 4.38M17.87 6.28A8.2 8.2 0 0 1 19.53 8.76M20.20 12.11A8.2 8.2 0 0 1 19.62 15.04M17.72 17.87A8.2 8.2 0 0 1 15.24 19.53M11.89 20.20A8.2 8.2 0 0 1 8.96 19.62M6.13 17.72A8.2 8.2 0 0 1 4.47 15.24M3.80 11.89A8.2 8.2 0 0 1 4.38 8.96M6.28 6.13A8.2 8.2 0 0 1 8.76 4.47",
    ),
    solid("M8.9 10.85a1.15 1.15 0 1 0 0 2.3a1.15 1.15 0 0 0 0-2.3z"),
    solid("M12 10.85a1.15 1.15 0 1 0 0 2.3a1.15 1.15 0 0 0 0-2.3z"),
    solid("M15.1 10.85a1.15 1.15 0 1 0 0 2.3a1.15 1.15 0 0 0 0-2.3z"),
  ],
};

function pathText({ d, line, solid, holes }: IconPath): string {
  const stroke = line
    ? ` stroke="currentColor" stroke-width="${line}" stroke-linecap="round" stroke-linejoin="round"`
    : "";
  return `<path d="${d}" fill="${solid ? "currentColor" : "none"}"${holes ? ' fill-rule="evenodd"' : ""}${stroke}/>`;
}

export function appIcon(name: IconName): string {
  return `<svg viewBox="0 0 24 24" fill="none">${iconPaths[name].map(pathText).join("")}</svg>`;
}
