import type { IconPath } from "./icon-paths.ts";

type Shapes = [IconPath, ...IconPath[]];

const line = (d: string, width = 2): IconPath => ({ d, line: width });
const solid = (d: string): IconPath => ({ d, solid: true });
const ringPath = (x: number, y: number, r: number) =>
  `M${x} ${y - r}a${r} ${r} 0 1 0 0 ${2 * r}a${r} ${r} 0 0 0 0-${2 * r}z`;
const ring = (x: number, y: number, r: number) => line(ringPath(x, y, r));
const dot = (x: number, y: number, r = 1.15) => solid(ringPath(x, y, r));
const box = (x: number, y: number, width: number, height: number, r: number) => {
  const across = width - 2 * r;
  const down = height - 2 * r;
  return line(
    `M${x + r} ${y}h${across}a${r} ${r} 0 0 1 ${r} ${r}v${down}a${r} ${r} 0 0 1-${r} ${r}h-${across}a${r} ${r} 0 0 1-${r}-${r}v-${down}a${r} ${r} 0 0 1 ${r}-${r}z`,
  );
};

const disc = ring(12, 12, 8.2);
const slash = line("M4.4 4.4l15.2 15.2");
const tray = line("M4 16.2A3.8 3.8 0 0 0 7.8 20h8.4a3.8 3.8 0 0 0 3.8-3.8");
const square = box(4, 4, 16, 16, 4.6);
const magnifier = line("M10.9 4a6.9 6.9 0 1 0 0 13.8a6.9 6.9 0 0 0 0-13.8zM16.2 16.2l4 4");
const pointing = line(
  "M9 13.2V5.5a1.6 1.6 0 0 1 3.2 0v5.3M12.2 10.6a1.5 1.5 0 0 1 3 0v.8M15.2 11.4a1.5 1.5 0 0 1 3 0v3.4a5.6 5.6 0 0 1-5.6 5.6c-2.4 0-3.7-1-4.9-2.9l-2.2-3.4a1.6 1.6 0 0 1 2.6-1.8l.9 1.1",
);
const nut = line(
  "M10.1 4.3a3.8 3.8 0 0 1 3.8 0l4 2.3a3.8 3.8 0 0 1 1.9 3.3v4.2a3.8 3.8 0 0 1-1.9 3.3l-4 2.3a3.8 3.8 0 0 1-3.8 0l-4-2.3a3.8 3.8 0 0 1-1.9-3.3V9.9a3.8 3.8 0 0 1 1.9-3.3z",
);
const folder = line(
  "M4 8.7a4 4 0 0 1 4-4h1.5c1 0 1.95.4 2.65 1.1l.55.55c.4.4.95.65 1.5.65H16a4 4 0 0 1 4 4v4.2a4.2 4.2 0 0 1-4.2 4.2H8.2A4.2 4.2 0 0 1 4 15.2z",
);
const sheet = line("M13.2 3.8H9.4A4.4 4.4 0 0 0 5 8.2v7.6a4.4 4.4 0 0 0 4.4 4.4h5.2a4.4 4.4 0 0 0 4.4-4.4V9.6z");
const fold = line("M13.2 4v2.8A2.8 2.8 0 0 0 16 9.6h2.8");
const check = line("M8.6 12.3l2.4 2.4 4.5-4.9");
const bubble = line("M12 3.8a8.2 8.2 0 1 1-3.9 15.4l-3.2.9a.8.8 0 0 1-1-1l.9-3.2A8.2 8.2 0 0 1 12 3.8z");
const frame = box(3.8, 5, 16.4, 14, 4.2);
const grid = box(4, 4.6, 16, 14.8, 4.2);
const person: [IconPath, IconPath] = [ring(10, 8.2, 3.9), line("M3.6 20c.5-3.5 3.1-5.8 6.4-5.8 1.3 0 2.5.35 3.5 1")];
const plug: Shapes = [
  line("M6.4 8.8a1 1 0 0 1 1-1h9.2a1 1 0 0 1 1 1v1.6a5.6 5.6 0 0 1-11.2 0z"),
  line("M9.2 3.8v4M14.8 3.8v4M12 16v4.2"),
];
const pin = line(
  "M8.6 4h6.8M9.6 4l-.4 5.2-2.3 2.4a1.6 1.6 0 0 0-.4 1.1c0 .7.6 1.3 1.3 1.3h8.4c.7 0 1.3-.6 1.3-1.3 0-.4-.1-.8-.4-1.1l-2.3-2.4-.4-5.2M12 14v6.2",
);
const board = line("M3.6 4.4h16.8M5.2 4.4v7.4a4 4 0 0 0 4 4h5.6a4 4 0 0 0 4-4V4.4");
const easel = line("M9.2 20l2.8-4.2 2.8 4.2");
const speaker = line(
  "M11.4 5.2L7.6 8.4H6.2A2.2 2.2 0 0 0 4 10.6v2.8a2.2 2.2 0 0 0 2.2 2.2h1.4l3.8 3.2a1 1 0 0 0 1.6-.8V6a1 1 0 0 0-1.6-.8z",
);
const bell = line(
  "M12 3.8a5.8 5.8 0 0 0-5.8 5.8v2.5c0 .7-.2 1.3-.6 1.9l-.7 1.1a1 1 0 0 0 .8 1.5h12.6a1 1 0 0 0 .8-1.5l-.7-1.1a3.5 3.5 0 0 1-.6-1.9V9.6A5.8 5.8 0 0 0 12 3.8zM10 19.9a3.6 3.6 0 0 0 4 0",
);
const backwards = line("M4.6 12a7.4 7.4 0 1 0 2.2-5.2L4.6 9M4.4 4.6V9h4.4");
const forwards = line("M19.4 12a7.4 7.4 0 1 1-2.2-5.2L19.4 9M19.6 4.6V9h-4.4");
const globe: Shapes = [
  disc,
  line("M4 12h16M12 3.8c2.3 2.3 3.4 5 3.4 8.2s-1.1 5.9-3.4 8.2c-2.3-2.3-3.4-5-3.4-8.2s1.1-5.9 3.4-8.2z"),
];
const corners = line(
  "M4.4 9V8A3.6 3.6 0 0 1 8 4.4h1M15 4.4h1A3.6 3.6 0 0 1 19.6 8v1M19.6 15v1a3.6 3.6 0 0 1-3.6 3.6h-1M9 19.6H8A3.6 3.6 0 0 1 4.4 16v-1",
);
const clipboard: [IconPath, IconPath] = [
  line("M8.4 5.6H8A3.4 3.4 0 0 0 4.6 9v7.6A3.4 3.4 0 0 0 8 20h8a3.4 3.4 0 0 0 3.4-3.4V9A3.4 3.4 0 0 0 16 5.6h-.4"),
  box(8.4, 3.8, 7.2, 3.8, 1.6),
];

export const drawings = {
  Trash: [
    line("M4.4 7h15.2M9 7V6a2.2 2.2 0 0 1 2.2-2.2h1.6A2.2 2.2 0 0 1 15 6v1"),
    line("M6 7l.62 9.1a4.4 4.4 0 0 0 4.39 4.1h1.98a4.4 4.4 0 0 0 4.39-4.1L18 7"),
  ],
  SidebarSimple: [box(3.8, 4.8, 16.4, 14.4, 4.4), line("M8.4 9v6")],
  PencilSimple: [
    line(
      "M15.1 5.1a2.7 2.7 0 0 1 3.8 3.8l-9.2 9.2a4 4 0 0 1-1.9 1.05l-2.9.7a.6.6 0 0 1-.73-.73l.7-2.9a4 4 0 0 1 1.05-1.9zM13 7.2l3.8 3.8",
    ),
  ],
  PushPin: [pin],
  PushPinSlash: [
    line(
      "M8.8 4h6.6M14.4 4l.4 5.2 2.3 2.4c.3.3.4.7.4 1.1M9.3 9.2l-2.4 2.4a1.6 1.6 0 0 0-.4 1.1c0 .7.6 1.3 1.3 1.3H14M12 14v6.2",
    ),
    slash,
  ],
  Copy: [box(8.8, 8.8, 11.2, 11.2, 3.8), line("M5.5 15A3 3 0 0 1 4 12.4V7.8A3.8 3.8 0 0 1 7.8 4h4.6A3 3 0 0 1 15 5.5")],
  DownloadSimple: [line("M12 4v10.6M7.8 10.6l4.2 4.2 4.2-4.2"), tray],
  UploadSimple: [line("M12 14.8V4.4M7.8 8.4L12 4.2l4.2 4.2"), tray],
  Export: [
    line("M12 14.2V4M8.4 7.4L12 3.8l3.6 3.6"),
    line("M7.8 10.4A3.8 3.8 0 0 0 4 14.2v2A3.8 3.8 0 0 0 7.8 20h8.4a3.8 3.8 0 0 0 3.8-3.8v-2a3.8 3.8 0 0 0-3.8-3.8"),
  ],
  Link: [line("M10 7.6H8.2a4.4 4.4 0 0 0 0 8.8H10M14 7.6h1.8a4.4 4.4 0 0 1 0 8.8H14M9 12h6")],
  LinkBreak: [
    line(
      "M8.8 7.6h-.6a4.4 4.4 0 0 0 0 8.8h.6M15.2 7.6h.6a4.4 4.4 0 0 1 0 8.8h-.6M10.4 4.2l.5 1.7M13.6 4.2l-.5 1.7M10.4 19.8l.5-1.7M13.6 19.8l-.5-1.7",
    ),
  ],
  LockSimple: [box(5, 10.2, 14, 9.8, 3.8), line("M8.2 10.2V7.8a3.8 3.8 0 0 1 7.6 0v2.4")],
  LockKey: [box(5, 10.2, 14, 9.8, 3.8), line("M8.2 10.2V7.8a3.8 3.8 0 0 1 7.6 0v2.4M12 14.4v1.4")],
  Key: [ring(8.3, 15.7, 4.1), line("M11.3 12.7l8.3-8.3M16 8l2.6 2.6")],
  Eye: [
    line(
      "M4 13.1a2.6 2.6 0 0 1 0-2.2C5.7 7.7 8.6 5.8 12 5.8s6.3 1.9 8 5.1a2.6 2.6 0 0 1 0 2.2c-1.7 3.2-4.6 5.1-8 5.1s-6.3-1.9-8-5.1z",
    ),
    ring(12, 12, 2.5),
  ],
  EyeSlash: [line("M4 9.4c1.7 3.2 4.6 5.1 8 5.1s6.3-1.9 8-5.1M12 14.6v3M7 13.2l-1.6 2.4M17 13.2l1.6 2.4")],
  User: [ring(12, 8, 4), line("M4.9 20c.6-3.5 3.5-5.8 7.1-5.8s6.5 2.3 7.1 5.8")],
  UserPlus: [...person, line("M18 13.6v6.4M14.8 16.8h6.4")],
  UserMinus: [...person, line("M14.8 16.8h6.4")],
  UserCircle: [disc, ring(12, 10, 2.5), line("M7.2 18.4c.9-1.9 2.7-3 4.8-3s3.9 1.1 4.8 3")],
  Users: [
    ring(9.4, 8.4, 3.7),
    line("M3.4 19.6c.5-3.2 2.9-5.2 6-5.2s5.5 2 6 5.2M15.8 5a3.6 3.6 0 0 1 0 6.8M18 14.9c1.5.8 2.4 2.5 2.7 4.7"),
  ],
  UsersThree: [
    ring(12, 8.6, 3.4),
    line(
      "M6.6 19.4c.4-3 2.6-4.9 5.4-4.9s5 1.9 5.4 4.9M6.2 6a3 3 0 0 0-.8 5.3M17.8 6a3 3 0 0 1 .8 5.3M3.2 17c.1-1 .4-1.9 1-2.6M20.8 17c-.1-1-.4-1.9-1-2.6",
    ),
  ],
  Buildings: [
    line("M5 20V7.8A3.8 3.8 0 0 1 8.8 4h2.4A3.8 3.8 0 0 1 15 7.8V20M15 10.6h1A3.4 3.4 0 0 1 19.4 14v6M3.6 20h16.8"),
    line("M9 8.8h2M9 12.6h2M9 16.4h2"),
  ],
  HardDrives: [box(4, 4.4, 16, 6.6, 3), box(4, 13, 16, 6.6, 3), dot(16.2, 7.7), dot(16.2, 16.3)],
  Laptop: [box(5, 5, 14, 10.6, 3.2), line("M3.4 19.2h17.2")],
  Desktop: [box(3.8, 4.4, 16.4, 11.6, 3.8), line("M12 16v3.8M8.6 19.8h6.8")],
  MonitorArrowUp: [
    line("M12 16v3.8M8.6 19.8h6.8M12 12.2V4M9 6.8l3-3 3 3"),
    line("M7 5.2A3.6 3.6 0 0 0 3.8 8.8v3.6A3.6 3.6 0 0 0 7.4 16h9.2a3.6 3.6 0 0 0 3.6-3.6V8.8A3.6 3.6 0 0 0 17 5.2"),
  ],
  DeviceMobile: [box(6.8, 3.6, 10.4, 16.8, 3.8), line("M11 16.8h2")],
  DeviceTablet: [box(5.2, 3.8, 13.6, 16.4, 3.8), line("M11 16.6h2")],
  Devices: [
    line("M18.8 8.4A3.4 3.4 0 0 0 15.4 5H7.2A3.4 3.4 0 0 0 3.8 8.4v4.4a3.4 3.4 0 0 0 3.4 3.4h3.6M7.6 19.8h3.2"),
    box(14.2, 11.6, 6, 8.4, 2.2),
  ],
  Browser: [frame, line("M4 9.8h16")],
  FrameCorners: [frame, line("M8 11.2v-.8A1.2 1.2 0 0 1 9.2 9.2h1.2M16 12.8v.8a1.2 1.2 0 0 1-1.2 1.2h-1.2")],
  ChalkboardSimple: [frame, line("M12.8 15h3.4")],
  ClosedCaptioning: [frame, line("M10.6 10.7a1.9 1.9 0 1 0 0 2.6M16.2 10.7a1.9 1.9 0 1 0 0 2.6")],
  AppWindow: [frame, dot(8.2, 9.2), dot(11.8, 9.2)],
  Browsers: [
    box(3.8, 8.4, 13, 11.6, 3.8),
    line("M4 12.6h12.6M8 4.6c.5-.4 1.1-.6 1.8-.6h6.4A3.8 3.8 0 0 1 20 7.8v5.4c0 .7-.2 1.3-.6 1.8"),
  ],
  Terminal: [line("M5 7l5 5-5 5M12.8 17.4h6.4")],
  TerminalWindow: [frame, line("M8 9.6l2.4 2.4L8 14.4M13 14.6h3")],
  Plug: plug,
  PlugSlash: [
    line(
      "M9.2 3.8v4M14.8 3.8v4M9 7.8h7.6a1 1 0 0 1 1 1v1.6a5.6 5.6 0 0 1-.8 2.9M6.4 9.4v1a5.6 5.6 0 0 0 8 5M12 16v4.2",
    ),
    slash,
  ],
  Lightning: [line("M13.6 3.9l-7.7 8.6a1 1 0 0 0 .75 1.66h4.6l-.85 5.94 7.7-8.6a1 1 0 0 0-.75-1.66h-4.6z")],
  Sparkle: [
    line("M12 3.8c.7 4.9 3.3 7.5 8.2 8.2-4.9.7-7.5 3.3-8.2 8.2-.7-4.9-3.3-7.5-8.2-8.2 4.9-.7 7.5-3.3 8.2-8.2z"),
  ],
  GitBranch: [
    ring(7, 6.4, 2.4),
    ring(7, 17.6, 2.4),
    ring(17, 8, 2.4),
    line("M7 8.8v6.4M17 10.4c0 2.6-1.8 3.6-4.6 3.8-2 .2-3.4.5-4.2 1.4"),
  ],
  GitPullRequest: [
    ring(7, 6.4, 2.4),
    ring(7, 17.6, 2.4),
    ring(17, 17.6, 2.4),
    line("M7 8.8v6.4M17 15.2V10a3.6 3.6 0 0 0-3.6-3.6h-1.6M14.2 4l-2.4 2.4 2.4 2.4"),
  ],
  GitCommit: [ring(12, 12, 3.6), line("M3.6 12h4.8M15.6 12h4.8")],
  GitDiff: [line("M12 4.6v8M8 8.6h8M8 18.4h8")],
  Stack: [
    line("M12.9 4.2l6.3 3.3a1 1 0 0 1 0 1.8l-6.3 3.3a2 2 0 0 1-1.8 0L4.8 9.3a1 1 0 0 1 0-1.8l6.3-3.3a2 2 0 0 1 1.8 0z"),
    line("M4.4 12.9l6.7 3.5a2 2 0 0 0 1.8 0l6.7-3.5M4.4 16.7l6.7 3.5a2 2 0 0 0 1.8 0l6.7-3.5"),
  ],
  Microphone: [box(8.6, 3.6, 6.8, 11, 3.4), line("M5.2 11.6a6.8 6.8 0 0 0 13.6 0M12 18.4v2")],
  MicrophoneSlash: [
    line(
      "M15.4 10.4V7a3.4 3.4 0 0 0-6.4-1.6M8.6 8.8v2.4a3.4 3.4 0 0 0 5 3M5.2 11.6a6.8 6.8 0 0 0 10.6 5.6M18.8 11.6c0 .9-.2 1.8-.5 2.6M12 18.4v2",
    ),
    slash,
  ],
  Waveform: [line("M4.2 10.4v3.2M8.1 7.2v9.6M12 4.2v15.6M15.9 8v8M19.8 10.6v2.8")],
  Hand: [
    line(
      "M8.4 12.2V6.9a1.6 1.6 0 0 1 3.2 0v4.5M11.6 6.9V5.3a1.6 1.6 0 0 1 3.2 0v6.1M14.8 7.5a1.6 1.6 0 0 1 3.2 0v6.7a6.2 6.2 0 0 1-6.2 6.2c-2.4 0-3.9-.9-5.2-3l-2.4-3.9a1.6 1.6 0 0 1 2.7-1.7l1.5 2",
    ),
  ],
  HandPointing: [pointing],
  ArrowSquareOut: [
    line("M13.6 4.4h6v6M19.2 4.8L11.6 12.4"),
    line("M10 5.4H8.6a4.2 4.2 0 0 0-4.2 4.2v5.8a4.2 4.2 0 0 0 4.2 4.2h5.8a4.2 4.2 0 0 0 4.2-4.2V14"),
  ],
  ArrowClockwise: [forwards],
  ArrowCounterClockwise: [backwards],
  ArrowsClockwise: [
    line(
      "M4.7 10.8a7.5 7.5 0 0 1 12.7-3.9l2 2.1M19.6 4.6V9h-4.4M19.3 13.2a7.5 7.5 0 0 1-12.7 3.9l-2-2.1M4.4 19.4V15h4.4",
    ),
  ],
  ClockCounterClockwise: [backwards, line("M12 8.2v4l2.7 1.6")],
  ClockClockwise: [forwards, line("M12 8.2v4l2.7 1.6")],
  Clock: [disc, line("M12 7.6v4.6l3 1.8")],
  Alarm: [ring(12, 13, 7), line("M12 9.4V13l2.4 1.5M4 6.6l2.6-2.4M20 6.6l-2.6-2.4")],
  Timer: [ring(12, 13.2, 7), line("M12 9.8v3.4M9.8 3.4h4.4")],
  HourglassMedium: [
    line(
      "M7 4h10M7 20h10M8 4v2.4a4.4 4.4 0 0 0 1.9 3.6l4.2 3a4.4 4.4 0 0 1 1.9 3.6V20M16 4v2.4a4.4 4.4 0 0 1-1.9 3.6l-4.2 3A4.4 4.4 0 0 0 8 16.6V20",
    ),
  ],
  Archive: [
    box(3.8, 4.4, 16.4, 5, 2.2),
    line("M5.4 9.4v6.2A4.4 4.4 0 0 0 9.8 20h4.4a4.4 4.4 0 0 0 4.4-4.4V9.4M10 13.4h4"),
  ],
  ChartBar: [line("M5.6 13.4V19M12 5v14M18.4 9.6V19")],
  Code: [line("M8.4 7.2L3.8 12l4.6 4.8M15.6 7.2l4.6 4.8-4.6 4.8M13.4 5.6l-2.8 12.8")],
  FilmStrip: [frame, { d: "M10.4 9.9v4.2l3.6-2.1z", solid: true, line: 1.6 }],
  VideoCamera: [box(3.8, 6.4, 11.6, 11.2, 3.8), line("M15.4 10.8l3.4-2a.9.9 0 0 1 1.4.8v4.8a.9.9 0 0 1-1.4.8l-3.4-2")],
  VideoCameraSlash: [
    line(
      "M9.8 6.4h1.8a3.8 3.8 0 0 1 3.8 3.8v1.6M15.4 10.8l3.4-2a.9.9 0 0 1 1.4.8v4.8M5 7.6a3.8 3.8 0 0 0-1.2 2.6v3.6a3.8 3.8 0 0 0 3.8 3.8h4a3.8 3.8 0 0 0 2.7-1.1",
    ),
    slash,
  ],
  EnvelopeSimple: [box(3.8, 5.2, 16.4, 13.6, 4.2), line("M4.8 8.4l5.1 3.8a3.6 3.6 0 0 0 4.2 0l5.1-3.8")],
  PaperPlaneTilt: [
    line(
      "M19.9 5.3l-4.6 13.5a1 1 0 0 1-1.8.2l-3-5.5-5.5-3a1 1 0 0 1 .2-1.8l13.5-4.6a.95.95 0 0 1 1.2 1.2zM10.5 13.5l3.3-3.3",
    ),
  ],
  Brain: [
    line(
      "M12 5.8a2.9 2.9 0 0 0-5.5 1.1A3.2 3.2 0 0 0 4.4 12a3.4 3.4 0 0 0 2 4.6A2.9 2.9 0 0 0 12 17.6zM12 5.8a2.9 2.9 0 0 1 5.5 1.1 3.2 3.2 0 0 1 2.1 5.1 3.4 3.4 0 0 1-2 4.6 2.9 2.9 0 0 1-5.6 1z",
    ),
  ],
  PenNib: [
    line(
      "M4.4 19.6l1.5-7.1a3.4 3.4 0 0 1 2.2-2.5l4.9-1.8 2.8 2.8-1.8 4.9a3.4 3.4 0 0 1-2.5 2.2zM13 8.2l3-3a2 2 0 0 1 2.8 2.8l-3 3M4.8 19.2l5-5",
    ),
  ],
  CalendarBlank: [box(4, 5.2, 16, 14.8, 4.2), line("M4.2 10.2h15.6M8.4 3.6v3M15.6 3.6v3")],
  FolderPlus: [folder, line("M12 10.4v5.2M9.4 13h5.2")],
  FolderMinus: [folder, line("M9.4 13h5.2")],
  FolderUser: [folder, dot(12, 11.2, 1.7), line("M8.9 16.4a3.2 3.2 0 0 1 6.2 0")],
  FolderStar: [
    folder,
    solid("M12 9.2c.3 2.6 1.1 3.4 3.7 3.7-2.6.3-3.4 1.1-3.7 3.7-.3-2.6-1.1-3.4-3.7-3.7 2.6-.3 3.4-1.1 3.7-3.7z"),
  ],
  FolderOpen: [
    line("M4 15V8.7a4 4 0 0 1 4-4h1.1c1 0 1.95.4 2.65 1.1l.55.55c.4.4.95.65 1.5.65h1.4a3.4 3.4 0 0 1 3.4 3.4"),
    line(
      "M4.3 16.8l1.9-4.4a3.4 3.4 0 0 1 3.1-2h9.3a1.7 1.7 0 0 1 1.6 2.3l-1.5 4.1a4 4 0 0 1-3.8 2.6H7.4a3.4 3.4 0 0 1-3.4-3.4",
    ),
  ],
  FolderDashed: [
    line(
      "M4 10.6V8.7a4 4 0 0 1 2-3.45M9 4.7h.5c1 0 1.95.4 2.65 1.1l.55.55M15.6 7h.4a4 4 0 0 1 3.9 3M20 13.2v2a4.2 4.2 0 0 1-1.9 3.5M14.8 19.4h-3.2M8.2 19.4a4.2 4.2 0 0 1-4.1-3.4",
    ),
  ],
  Folders: [
    line(
      "M3.8 11.5a3.3 3.3 0 0 1 3.3-3.3h1c.8 0 1.6.3 2.2.9l.5.5c.3.3.7.5 1.2.5h1.3a3.3 3.3 0 0 1 3.3 3.3v3.3a3.3 3.3 0 0 1-3.3 3.3H7.1a3.3 3.3 0 0 1-3.3-3.3zM8 4.6h1.7c.8 0 1.6.3 2.2.9l.5.5c.3.3.7.5 1.2.5h3.1A3.5 3.5 0 0 1 20.2 10v5",
    ),
  ],
  ChatCircle: [bubble],
  ChatCircleText: [bubble, line("M8.6 10.4h6.8M8.6 13.8h4")],
  ChatCircleSlash: [bubble, slash],
  ChatCircleDots: [bubble, dot(8.6, 12), dot(12, 12), dot(15.4, 12)],
  Info: [disc, line("M12 11.4v4.4"), dot(12, 8.2, 1.2)],
  WarningCircle: [disc, line("M12 7.8v4.6"), dot(12, 15.8, 1.2)],
  Warning: [
    line("M10.2 5.2a2.1 2.1 0 0 1 3.6 0l5.9 10.5a2.1 2.1 0 0 1-1.8 3.1H6.1a2.1 2.1 0 0 1-1.8-3.1zM12 9.4v3.2"),
    dot(12, 15.6, 1.1),
  ],
  CheckCircle: [disc, check],
  CheckSquare: [square, check],
  PlusSquare: [square, line("M12 8.6v6.8M8.6 12h6.8")],
  PauseCircle: [disc, line("M10 9.4v5.2M14 9.4v5.2")],
  PlayCircle: [disc, { d: "M10.4 9.6v4.8l4-2.4z", solid: true, line: 1.6 }],
  ArrowCircleUp: [disc, line("M12 15.8V8.4M8.8 11.4L12 8.2l3.2 3.2")],
  CaretCircleDown: [disc, line("M8.8 10.8l3.2 3.2 3.2-3.2")],
  CurrencyCircleDollar: [
    disc,
    line(
      "M14.4 9.8c-.4-.8-1.3-1.2-2.4-1.2-1.4 0-2.5.6-2.5 1.7s1 1.5 2.5 1.7 2.6.6 2.6 1.7-1.2 1.7-2.6 1.7c-1.2 0-2.1-.4-2.5-1.2M12 7.2v1.2M12 15.6v1.2",
    ),
  ],
  XCircle: [disc, line("M9.4 9.4l5.2 5.2M14.6 9.4l-5.2 5.2")],
  MinusCircle: [disc, line("M8.8 12h6.4")],
  Prohibit: [disc, line("M6.3 6.3l11.4 11.4")],
  Question: [disc, line("M9.8 9.8a2.3 2.3 0 1 1 3.4 2c-.8.4-1.2.8-1.2 1.5"), dot(12, 16.2, 1.1)],
  Smiley: [disc, line("M8.8 13.9a3.9 3.9 0 0 0 6.4 0"), dot(9.3, 9.9), dot(14.7, 9.9)],
  Paperclip: [
    line(
      "M19.4 11.4l-7.5 7.5a4.6 4.6 0 0 1-6.5-6.5l7.7-7.7a3.1 3.1 0 0 1 4.4 4.4l-7.6 7.6a1.55 1.55 0 0 1-2.2-2.2l7-7",
    ),
  ],
  File: [sheet, fold],
  FileDashed: [
    line(
      "M13.2 3.8H12M8.6 3.9A4.4 4.4 0 0 0 5 8.2v.6M5 12.2v2.4M5.9 18.4a4.4 4.4 0 0 0 3.5 1.8h.6M13.4 20.2h1.2a4.4 4.4 0 0 0 3.6-1.9M19 14.8V9.6l-5.8-5.8v3A2.8 2.8 0 0 0 16 9.6h3",
    ),
  ],
  FileText: [sheet, fold, line("M9 13.2h6M9 16.4h3.4")],
  FileCode: [sheet, fold, line("M10.2 12.8l-1.9 1.9 1.9 1.9M13.8 12.8l1.9 1.9-1.9 1.9")],
  FileZip: [sheet, line("M10 6.6h.01M12 9.4h.01M10 12.2h.01"), box(8.8, 14.4, 3.4, 2.6, 1)],
  FileArrowDown: [sheet, fold, line("M12 11.6v5M9.6 14.4l2.4 2.4 2.4-2.4")],
  FileArrowUp: [sheet, fold, line("M12 16.8v-5M9.6 14l2.4-2.4 2.4 2.4")],
  Files: [
    line("M14.2 3.8h-2.6A3.4 3.4 0 0 0 8.2 7.2v5.6a3.4 3.4 0 0 0 3.4 3.4h4.8a3.4 3.4 0 0 0 3.4-3.4V9.4z"),
    line("M14.2 4v2.4a3 3 0 0 0 3 3h2.4M4.4 8.4v7.4a4.4 4.4 0 0 0 4.4 4.4h6.4"),
  ],
  Table: [grid, line("M4 9.6h16M4 14.5h16M9.6 9.6v9.8")],
  Layout: [grid, line("M4 9.8h16M10 9.8v9.4")],
  Kanban: [grid, line("M9 8.6v6.8M15 8.6v3.2")],
  GridFour: [grid, line("M4 12h16M12 4.6v14.8")],
  Columns: [grid, line("M12 4.6v14.8")],
  Rows: [grid, line("M4 12h16")],
  Presentation: [board, easel],
  PresentationChart: [board, easel, line("M9 11.8v-1M12 11.8V8.4M15 11.8V10")],
  SlidersHorizontal: [line("M8 4v3.6M8 12.8V20M16 4v7.2M16 16.4V20"), ring(8, 10.2, 2.6), ring(16, 13.8, 2.6)],
  GearSix: [nut, ring(12, 12, 2.7)],
  Cube: [nut, line("M5 8.3l7 4 7-4M12 12.3v7.5")],
  Package: [nut, line("M5 8.3l7 4 7-4M12 12.3v7.5M8.4 5.9l7 4")],
  Flag: [
    line("M5.4 20.4V4.8M5.4 5.4c1.5-.9 3-1.2 4.7-1 2.7.3 4.4 1.9 8.5.9v8.1c-4.1 1-5.8-.6-8.5-.9-1.7-.2-3.2.1-4.7 1"),
  ],
  Bell: [bell],
  BellSlash: [
    line(
      "M8.6 4.9a5.8 5.8 0 0 1 9.2 4.7v2.5c0 .6.1 1.1.4 1.6M6.3 8.5c-.1.4-.1.7-.1 1.1v2.5c0 .7-.2 1.3-.6 1.9l-.7 1.1a1 1 0 0 0 .8 1.5h11.1M10 19.9a3.6 3.6 0 0 0 4 0",
    ),
    slash,
  ],
  SignOut: [
    line("M10.2 4.4H8.6a4.2 4.2 0 0 0-4.2 4.2v6.8a4.2 4.2 0 0 0 4.2 4.2h1.6M10.4 12h9.4M16 7.8l4.2 4.2-4.2 4.2"),
  ],
  SignIn: [line("M13.8 4.4h1.6a4.2 4.2 0 0 1 4.2 4.2v6.8a4.2 4.2 0 0 1-4.2 4.2h-1.6M4 12h9.4M9.6 7.8l4.2 4.2-4.2 4.2")],
  ShieldCheck: [
    line(
      "M12.7 4l5.1 1.9a2 2 0 0 1 1.3 1.9v3.8c0 3.8-2.4 6.6-6.5 8.4a1.5 1.5 0 0 1-1.2 0c-4.1-1.8-6.5-4.6-6.5-8.4V7.8a2 2 0 0 1 1.3-1.9L11.3 4a2 2 0 0 1 1.4 0z",
    ),
    line("M9 11.9l2.2 2.2 4-4.3"),
  ],
  Cloud: [line("M7.8 19a4.2 4.2 0 0 1-.9-8.3 5.4 5.4 0 0 1 10.5.7 3.9 3.9 0 0 1-.8 7.6z")],
  CloudSlash: [line("M9.4 7a5.4 5.4 0 0 1 8 4.4 3.9 3.9 0 0 1 2.5 5.2M6.8 10.7A4.2 4.2 0 0 0 7.8 19h8.4"), slash],
  CloudWarning: [
    line("M8 18.4a4.2 4.2 0 0 1-1.1-8.1 5.4 5.4 0 0 1 10.5.7 3.9 3.9 0 0 1-.6 7.4M12 11.6v3.8"),
    dot(12, 18.8, 1.15),
  ],
  WifiSlash: [
    line(
      "M8.4 15.2a5.4 5.4 0 0 1 4.8-1.3M5.4 11.6a10 10 0 0 1 3.6-2.2M13.4 8.7a10 10 0 0 1 5.2 2.9M3 8a14 14 0 0 1 2.4-1.8M10.2 4.9A14 14 0 0 1 21 8",
    ),
    dot(12, 18.6, 1.3),
    slash,
  ],
  ThumbsUp: [
    line(
      "M8 10.6l2.8-6a1.2 1.2 0 0 1 1.1-.7 2.4 2.4 0 0 1 2.3 2.9l-.6 2.6h3.9a2.6 2.6 0 0 1 2.5 3.2l-1.1 4.6a3.4 3.4 0 0 1-3.3 2.6H6.2A2.2 2.2 0 0 1 4 17.6v-4.8a2.2 2.2 0 0 1 2.2-2.2zM8 10.6v9.2",
    ),
  ],
  ThumbsDown: [
    line(
      "M16 13.4l-2.8 6a1.2 1.2 0 0 1-1.1.7 2.4 2.4 0 0 1-2.3-2.9l.6-2.6H6.5A2.6 2.6 0 0 1 4 11.4l1.1-4.6a3.4 3.4 0 0 1 3.3-2.6h9.4A2.2 2.2 0 0 1 20 6.4v4.8a2.2 2.2 0 0 1-2.2 2.2zM16 13.4V4.2",
    ),
  ],
  SpeakerHigh: [speaker, line("M16.2 9.4a4 4 0 0 1 0 5.2M18.6 6.8a7.8 7.8 0 0 1 0 10.4")],
  SpeakerSlash: [speaker, line("M16.4 9.8l4.4 4.4M20.8 9.8l-4.4 4.4")],
  Phone: [
    line(
      "M5.2 4.4h2.6a1.6 1.6 0 0 1 1.5 1.1l.9 2.7a1.6 1.6 0 0 1-.5 1.7l-1.3 1.1a11.6 11.6 0 0 0 4.6 4.6l1.1-1.3a1.6 1.6 0 0 1 1.7-.5l2.7.9a1.6 1.6 0 0 1 1.1 1.5v2.6a1.6 1.6 0 0 1-1.7 1.6C10.2 19.9 4.1 13.6 3.6 6a1.6 1.6 0 0 1 1.6-1.6z",
    ),
  ],
  PhoneDisconnect: [
    line(
      "M12 8.8c3.4 0 6.3 1 8 2.7a1.8 1.8 0 0 1 .3 2.2l-.9 1.5a1.4 1.4 0 0 1-1.8.6l-2.4-1a1.4 1.4 0 0 1-.9-1.3V12a11 11 0 0 0-4.6 0v1.5a1.4 1.4 0 0 1-.9 1.3l-2.4 1a1.4 1.4 0 0 1-1.8-.6l-.9-1.5a1.8 1.8 0 0 1 .3-2.2c1.7-1.7 4.6-2.7 8-2.7z",
    ),
  ],
  Power: [line("M12 3.8v7.4M7.2 6.6a7.4 7.4 0 1 0 9.6 0")],
  Calculator: [
    box(5, 3.8, 14, 16.4, 4),
    line("M9 8.4h6"),
    dot(9.2, 12.6),
    dot(14.8, 12.6),
    dot(9.2, 16.2),
    dot(14.8, 16.2),
  ],
  Globe: globe,
  CursorText: [
    line(
      "M8.8 4.4c1.9 0 3.2.9 3.2 2.6v10c0 1.7-1.3 2.6-3.2 2.6M15.2 4.4c-1.9 0-3.2.9-3.2 2.6v10c0 1.7 1.3 2.6 3.2 2.6M10 12h4",
    ),
  ],
  CornersOut: [corners],
  CornersIn: [
    line(
      "M9 4.4V5.6A3.4 3.4 0 0 1 5.6 9H4.4M15 4.4v1.2A3.4 3.4 0 0 0 18.4 9h1.2M15 19.6v-1.2a3.4 3.4 0 0 1 3.4-3.4h1.2M9 19.6v-1.2A3.4 3.4 0 0 0 5.6 15H4.4",
    ),
  ],
  ArrowsOutSimple: [line("M13.8 4.4h5.8v5.8M19.2 4.8l-5.6 5.6M10.2 19.6H4.4v-5.8M4.8 19.2l5.6-5.6")],
  ArrowsInSimple: [line("M19.6 10.2h-5.8V4.4M14.2 9.8l5.4-5.4M4.4 13.8h5.8v5.8M9.8 14.2l-5.4 5.4")],
  MagnifyingGlassPlus: [magnifier, line("M10.9 8.2v5.4M8.2 10.9h5.4")],
  MagnifyingGlassMinus: [magnifier, line("M8.2 10.9h5.4")],
  ListMagnifyingGlass: [line("M4 6.2h16M4 12h4.6M4 17.8h4.6"), ring(15, 14.4, 3.4), line("M17.6 17l2.4 2.4")],
  ListChecks: [line("M4 7.2l1.7 1.7 3-3.4M4 16.2l1.7 1.7 3-3.4M12.6 7.4H20M12.6 16.4H20")],
  TrayArrowDown: [
    line("M12 4v7.6M8.6 8.4l3.4 3.4 3.4-3.4"),
    line(
      "M4 13.4h3.2c.8 0 1.5.5 1.8 1.2a1.9 1.9 0 0 0 1.8 1.2h2.4a1.9 1.9 0 0 0 1.8-1.2c.3-.7 1-1.2 1.8-1.2H20v2.4a4.2 4.2 0 0 1-4.2 4.2H8.2A4.2 4.2 0 0 1 4 15.8z",
    ),
  ],
  Palette: [
    line(
      "M12 3.8a8.2 8.2 0 0 0 0 16.4c1.3 0 2-.8 2-1.8 0-1.3-1-1.6-1-2.7 0-.9.7-1.6 1.7-1.6h1.7a3.8 3.8 0 0 0 3.8-3.8c0-3.7-3.7-6.5-8.2-6.5z",
    ),
    dot(8.2, 12),
    dot(10.4, 8.2),
    dot(14.8, 8.4),
  ],
  Coins: [ring(9.2, 9.2, 5.2), line("M16.6 9.9a5.2 5.2 0 1 1-6.7 6.7")],
  Wrench: [
    line(
      "M14.6 4.5a5 5 0 0 0-4.7 6.7l-5 5a2 2 0 0 0 2.9 2.9l5-5a5 5 0 0 0 6.4-6.6l-2.8 2.8-2.2-.5-.5-2.2 2.8-2.8a5 5 0 0 0-1.9-.3z",
    ),
  ],
  PuzzlePiece: [
    line(
      "M9.6 7a2.4 2.4 0 1 1 4.6 0h2.2A2.6 2.6 0 0 1 19 9.6v1.6a2.4 2.4 0 1 0 0 4.6v1.6a2.6 2.6 0 0 1-2.6 2.6H7.6A2.6 2.6 0 0 1 5 17.4V9.6A2.6 2.6 0 0 1 7.6 7z",
    ),
  ],
  Database: [
    line(
      "M12 4c4 0 7 1.3 7 3s-3 3-7 3-7-1.3-7-3 3-3 7-3zM5 7v10c0 1.7 3 3 7 3s7-1.3 7-3V7M5 12c0 1.7 3 3 7 3s7-1.3 7-3",
    ),
  ],
  Cpu: [
    box(6.2, 6.2, 11.6, 11.6, 3.4),
    line("M9.4 3.6v2.6M14.6 3.6v2.6M9.4 17.8v2.6M14.6 17.8v2.6M3.6 9.4h2.6M3.6 14.6h2.6M17.8 9.4h2.6M17.8 14.6h2.6"),
    dot(12, 12, 1.9),
  ],
  TreeStructure: [
    box(3.8, 9.2, 5.6, 5.6, 1.9),
    box(14.6, 4.2, 5.6, 5.6, 1.9),
    box(14.6, 14.2, 5.6, 5.6, 1.9),
    line("M9.4 12H12M14.6 7h-.4A2.2 2.2 0 0 0 12 9.2v5.6a2.2 2.2 0 0 0 2.2 2.2h.4"),
  ],
  BookOpen: [
    line(
      "M12 7.2C10.4 5.8 8.3 5.2 5.6 5.2A1.6 1.6 0 0 0 4 6.8v9a1.6 1.6 0 0 0 1.6 1.6c2.7 0 4.8.6 6.4 2 1.6-1.4 3.7-2 6.4-2a1.6 1.6 0 0 0 1.6-1.6v-9a1.6 1.6 0 0 0-1.6-1.6c-2.7 0-4.8.6-6.4 2zM12 7.2v12.2",
    ),
  ],
  Notebook: [box(5, 3.8, 14, 16.4, 4), line("M9.4 3.8v16.4M12.8 8.6h2.8")],
  Note: [
    line(
      "M13.6 20H8.2A4.2 4.2 0 0 1 4 15.8V8.2A4.2 4.2 0 0 1 8.2 4h7.6A4.2 4.2 0 0 1 20 8.2v5.4zM20 13.6h-2.8a3.6 3.6 0 0 0-3.6 3.6V20",
    ),
  ],
  Lightbulb: [line("M9.2 16.4c0-1.1-.6-2-1.4-2.7a5.8 5.8 0 1 1 8.4 0c-.8.7-1.4 1.6-1.4 2.7zM10 20h4")],
  Printer: [
    line(
      "M7.4 8.6V6.8A2.8 2.8 0 0 1 10.2 4h3.6a2.8 2.8 0 0 1 2.8 2.8v1.8M7.4 17H7a3 3 0 0 1-3-3v-2.4a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3V14a3 3 0 0 1-3 3h-.4",
    ),
    box(7.4, 13.6, 9.2, 6.4, 2.2),
  ],
  Shapes: [ring(8.2, 8.2, 4.2), box(12.6, 12.6, 7.4, 7.4, 1.8)],
  FlowArrow: [ring(7, 17, 2.8), line("M7 14.2V10a3.8 3.8 0 0 1 3.8-3.8h8.4M16 3l3.2 3.2L16 9.4")],
  Cursor: [line("M5.3 6.5a1 1 0 0 1 1.3-1.3l12.4 4.7a1 1 0 0 1 0 1.9l-5 1.7a1 1 0 0 0-.6.6l-1.7 5a1 1 0 0 1-1.9 0z")],
  CursorClick: [
    line(
      "M10.3 11.4a.9.9 0 0 1 1.1-1.1l8 3a.9.9 0 0 1 0 1.7l-3 1a.9.9 0 0 0-.5.5l-1 3a.9.9 0 0 1-1.7 0zM9 3.8v2.4M3.8 9h2.4M5.3 5.3L7 7M12.7 5.3L11 7M5.3 12.7L7 11",
    ),
  ],
  Keyboard: [box(3.6, 6, 16.8, 12, 3.8), line("M9 14.4h6"), dot(8, 10.2), dot(12, 10.2), dot(16, 10.2)],
  Clipboard: clipboard,
  ClipboardText: [...clipboard, line("M9 11.6h6M9 15.2h3.6")],
  Scissors: [ring(6.6, 7, 2.6), ring(6.6, 17, 2.6), line("M8.8 8.4L19.6 16.4M8.8 15.6L19.6 7.6")],
  Eraser: [
    line(
      "M13.2 5.2a2.6 2.6 0 0 1 3.7 0l2 2a2.6 2.6 0 0 1 0 3.7l-7.1 7.1a3.6 3.6 0 0 1-5 0l-2-2a2.6 2.6 0 0 1 0-3.7zM8.9 9.5l5.7 5.7M11 19.6h8.6",
    ),
  ],
  PaintBucket: [
    line(
      "M10.6 4.4l7.3 7.3a1.4 1.4 0 0 1 0 2L13 18.6a2.6 2.6 0 0 1-3.7 0l-4.1-4.1a2.6 2.6 0 0 1 0-3.7l6-6M4.8 12.6h13.4",
    ),
    solid("M20 15.6c.9 1.2 1.4 2 1.4 2.7a1.4 1.4 0 0 1-2.8 0c0-.7.5-1.5 1.4-2.7z"),
  ],
  Snowflake: [line("M12 3.8v16.4M4.9 7.9l14.2 8.2M19.1 7.9L4.9 16.1M9.6 5l2.4 2.2L14.4 5M9.6 19l2.4-2.2 2.4 2.2")],
  ShareNetwork: [ring(7, 12, 2.6), ring(17, 6.6, 2.6), ring(17, 17.4, 2.6), line("M9.3 10.8l5.4-3M9.3 13.2l5.4 3")],
  Camera: [
    line(
      "M9 5.4a2 2 0 0 1 1.7-1h2.6a2 2 0 0 1 1.7 1l.5.9a2 2 0 0 0 1.7 1A2.8 2.8 0 0 1 20 10.1v5.7a3.8 3.8 0 0 1-3.8 3.8H7.8A3.8 3.8 0 0 1 4 15.8v-5.7a2.8 2.8 0 0 1 2.8-2.8 2 2 0 0 0 1.7-1z",
    ),
    ring(12, 13, 3),
  ],
  IdentificationBadge: [box(5, 4.6, 14, 15.6, 4), ring(12, 11, 2.2), line("M8.8 17a3.4 3.4 0 0 1 6.4 0M10.4 3.6h3.2")],
  Compass: [disc, line("M15.2 8.8l-1.7 4.7-4.7 1.7 1.7-4.7z")],
  MusicNotes: [
    ring(7, 17, 2.6),
    ring(17, 15.4, 2.6),
    line("M9.6 17V7.6a2 2 0 0 1 1.6-2l6.4-1.3a1.6 1.6 0 0 1 2 1.6v9.5M9.6 10l10-2"),
  ],
} satisfies Record<string, Shapes>;

const cut = (d: string, width = 2): IconPath => ({ d, line: width, cut: true });
const hole = (x: number, y: number, r = 1.15): IconPath => ({ d: ringPath(x, y, r), solid: true, cut: true });
const full = (...shapes: IconPath[]): IconPath[] => shapes.map((shape) => ({ ...shape, solid: true }));

export const filledDrawings = {
  Trash: [line("M4.4 7h15.2M9 7V6a2.2 2.2 0 0 1 2.2-2.2h1.6A2.2 2.2 0 0 1 15 6v1"), ...full(drawings.Trash[1])],
  PushPin: full(pin),
  LockSimple: [...full(drawings.LockSimple[0]), drawings.LockSimple[1]],
  LockKey: [...full(drawings.LockKey[0]), line("M8.2 10.2V7.8a3.8 3.8 0 0 1 7.6 0v2.4"), cut("M12 14.4v1.4")],
  Key: [...full(drawings.Key[0]), drawings.Key[1], hole(8.3, 15.7, 1.5)],
  ThumbsUp: [...full(drawings.ThumbsUp[0]), cut("M8 9.4v11.6")],
  ThumbsDown: [...full(drawings.ThumbsDown[0]), cut("M16 14.6V3")],
  CheckCircle: [...full(disc), cut("M8.6 12.3l2.4 2.4 4.5-4.9")],
  XCircle: [...full(disc), cut("M9.4 9.4l5.2 5.2M14.6 9.4l-5.2 5.2")],
  WarningCircle: [...full(disc), cut("M12 7.8v4.6"), hole(12, 15.8, 1.2)],
  ShieldCheck: [...full(drawings.ShieldCheck[0]), cut("M9 11.9l2.2 2.2 4-4.3")],
  PenNib: [...full(drawings.PenNib[0]), cut("M4.2 19.8l5.6-5.6")],
  Hand: [...full(drawings.Hand[0]), cut("M11.6 7.4v3.4M14.8 8.2v2.8", 1)],
  HandPointing: [...full(pointing), line("M10.6 13h5M10 14.8h6")],
  Flag: full(drawings.Flag[0]),
  SpeakerHigh: [...full(speaker), drawings.SpeakerHigh[1]],
  Microphone: [...full(drawings.Microphone[0]), drawings.Microphone[1]],
  Sparkle: full(drawings.Sparkle[0]),
  Lightning: full(drawings.Lightning[0]),
  Cloud: full(drawings.Cloud[0]),
  Phone: full(drawings.Phone[0]),
  PhoneDisconnect: full(drawings.PhoneDisconnect[0]),
  PaperPlaneTilt: [...full(drawings.PaperPlaneTilt[0]), cut("M10.5 13.5l3.3-3.3", 1.8)],
  EnvelopeSimple: [...full(drawings.EnvelopeSimple[0]), cut("M4.6 8.4l5.3 3.9a3.6 3.6 0 0 0 4.2 0l5.3-3.9", 1.8)],
  CalendarBlank: [...full(drawings.CalendarBlank[0]), line("M8.4 3.6v3M15.6 3.6v3"), cut("M5.6 10.4h12.8", 1.8)],
  FolderUser: [...full(folder), hole(12, 11.2, 1.7), cut("M8.9 16.4a3.2 3.2 0 0 1 6.2 0")],
  Folders: [
    ...full(
      line(
        "M3.8 11.5a3.3 3.3 0 0 1 3.3-3.3h1c.8 0 1.6.3 2.2.9l.5.5c.3.3.7.5 1.2.5h1.3a3.3 3.3 0 0 1 3.3 3.3v3.3a3.3 3.3 0 0 1-3.3 3.3H7.1a3.3 3.3 0 0 1-3.3-3.3z",
      ),
    ),
    line("M8 4.6h1.7c.8 0 1.6.3 2.2.9l.5.5c.3.3.7.5 1.2.5h3.1A3.5 3.5 0 0 1 20.2 10v5"),
  ],
  Buildings: [...full(drawings.Buildings[0]), cut("M9 8.8h2M9 12.6h2M9 16.4h2")],
  UsersThree: full(...drawings.UsersThree),
  HourglassMedium: [
    ...full(
      line(
        "M8 4h8v2.4a4.4 4.4 0 0 1-1.9 3.6L12 11.5l-2.1-1.5A4.4 4.4 0 0 1 8 6.4zM8 20h8v-3.4a4.4 4.4 0 0 0-1.9-3.6L12 11.5 9.9 13A4.4 4.4 0 0 0 8 16.6z",
      ),
    ),
    line("M7 4h10M7 20h10"),
  ],
  Desktop: [...full(drawings.Desktop[0]), drawings.Desktop[1]],
  Keyboard: [...full(drawings.Keyboard[0]), cut("M9 14.4h6"), hole(8, 10.2), hole(12, 10.2), hole(16, 10.2)],
  FileText: [...full(sheet), cut("M9 13.2h6M9 16.4h3.4")],
  Browser: [...full(frame), cut("M5.6 9.8h12.8", 1.8)],
  AppWindow: [...full(frame), hole(8.2, 9.2), hole(11.8, 9.2)],
  FrameCorners: [...full(frame), cut("M8 11.2v-.8A1.2 1.2 0 0 1 9.2 9.2h1.2M16 12.8v.8a1.2 1.2 0 0 1-1.2 1.2h-1.2")],
  FilmStrip: [...full(frame), { d: "M10.4 9.9v4.2l3.6-2.1z", solid: true, line: 1.6, cut: true }],
  Presentation: [...full(board), easel],
  Table: [...full(grid), cut("M5.4 9.6h13.2M5.4 14.5h13.2M9.6 9.6v8.4", 1.6)],
  Shapes: full(...drawings.Shapes),
  Question: [...full(disc), cut("M9.8 9.8a2.3 2.3 0 1 1 3.4 2c-.8.4-1.2.8-1.2 1.5"), hole(12, 16.2, 1.1)],
} satisfies Partial<Record<keyof typeof drawings, IconPath[]>>;
