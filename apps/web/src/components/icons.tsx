import { IconContext, type Icon, type IconProps } from "@phosphor-icons/react";
import { forwardRef, useContext, useId } from "react";
import { drawings, filledDrawings } from "./icon-drawings.ts";
import { iconPaths, type IconPath } from "./icon-paths.ts";

function Shapes({ shapes }: { shapes: IconPath[] }) {
  return shapes.map(({ d, line, solid, holes }) => (
    <path
      key={d}
      d={d}
      fill={solid ? "currentColor" : "none"}
      fillRule={holes ? "evenodd" : undefined}
      stroke={line ? "currentColor" : undefined}
      strokeWidth={line}
      strokeLinecap={line ? "round" : undefined}
      strokeLinejoin={line ? "round" : undefined}
    />
  ));
}

function CutShapes({ shapes }: { shapes: IconPath[] }) {
  const mask = useId();
  return (
    <>
      <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <path d="M0 0h24v24H0z" fill="#fff" />
        <g color="#000">
          <Shapes shapes={shapes.filter((shape) => shape.cut)} />
        </g>
      </mask>
      <g mask={`url(#${mask})`}>
        <Shapes shapes={shapes.filter((shape) => !shape.cut)} />
      </g>
    </>
  );
}

const tight = "1 1 22 22";

function drawnIcon(name: string, resting: IconPath[], filled = resting, viewBox = "0 0 24 24"): Icon {
  const Drawn = forwardRef<SVGSVGElement, IconProps>(({ size = 24, weight, mirrored, ...rest }, ref) => {
    const around = useContext(IconContext);
    const shapes = (weight ?? around.weight) === "fill" ? filled : resting;
    const hidden = rest["aria-label"] ? undefined : true;
    return (
      <svg
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox={viewBox}
        fill="none"
        aria-hidden={hidden}
        transform={mirrored ? "scale(-1, 1)" : undefined}
        {...rest}
      >
        {shapes.some((shape) => shape.cut) ? <CutShapes shapes={shapes} /> : <Shapes shapes={shapes} />}
      </svg>
    );
  });
  Drawn.displayName = name;
  return Drawn;
}

export const HomeIcon = drawnIcon("HomeIcon", iconPaths.home, iconPaths.homeOn);
export const ChatIcon = drawnIcon("ChatIcon", iconPaths.chats, iconPaths.chatsOn);
export const AgentIcon = drawnIcon("AgentIcon", iconPaths.agent, iconPaths.agentOn);
export const CompanyAgentsIcon = drawnIcon("CompanyAgentsIcon", iconPaths.agents);
export const FolderIcon = drawnIcon("FolderIcon", iconPaths.drive, iconPaths.driveOn);
export const ComposeIcon = drawnIcon("ComposeIcon", iconPaths.compose);
export const CompanyAgentsLineIcon = drawnIcon("CompanyAgentsLineIcon", iconPaths.agentsLine);
export const MenuIcon = drawnIcon("MenuIcon", iconPaths.menu);
export const SearchIcon = drawnIcon("SearchIcon", iconPaths.search);
export const SettingsIcon = drawnIcon("SettingsIcon", iconPaths.settings);
export const ProjectsIcon = drawnIcon("ProjectsIcon", iconPaths.projects);
export const TasksIcon = drawnIcon("TasksIcon", iconPaths.tasks);
export const AppsIcon = drawnIcon("AppsIcon", iconPaths.apps);
export const ResearchIcon = drawnIcon("ResearchIcon", iconPaths.research);
export const PictureIcon = drawnIcon("PictureIcon", iconPaths.image);
export const TemporaryIcon = drawnIcon("TemporaryIcon", iconPaths.temporary);
export const TrashIcon = drawnIcon("TrashIcon", drawings.Trash, filledDrawings.Trash, tight);
export const SidebarSimpleIcon = drawnIcon("SidebarSimpleIcon", drawings.SidebarSimple, drawings.SidebarSimple, tight);
export const PencilSimpleIcon = drawnIcon("PencilSimpleIcon", drawings.PencilSimple, drawings.PencilSimple, tight);
export const PushPinIcon = drawnIcon("PushPinIcon", drawings.PushPin, filledDrawings.PushPin, tight);
export const PushPinSlashIcon = drawnIcon("PushPinSlashIcon", drawings.PushPinSlash, drawings.PushPinSlash, tight);
export const CopyIcon = drawnIcon("CopyIcon", drawings.Copy, drawings.Copy, tight);
export const DownloadSimpleIcon = drawnIcon(
  "DownloadSimpleIcon",
  drawings.DownloadSimple,
  drawings.DownloadSimple,
  tight,
);
export const UploadSimpleIcon = drawnIcon("UploadSimpleIcon", drawings.UploadSimple, drawings.UploadSimple, tight);
export const ExportIcon = drawnIcon("ExportIcon", drawings.Export, drawings.Export, tight);
export const LinkIcon = drawnIcon("LinkIcon", drawings.Link, drawings.Link, tight);
export const LinkBreakIcon = drawnIcon("LinkBreakIcon", drawings.LinkBreak, drawings.LinkBreak, tight);
export const LockSimpleIcon = drawnIcon("LockSimpleIcon", drawings.LockSimple, filledDrawings.LockSimple, tight);
export const LockKeyIcon = drawnIcon("LockKeyIcon", drawings.LockKey, filledDrawings.LockKey, tight);
export const KeyIcon = drawnIcon("KeyIcon", drawings.Key, filledDrawings.Key, tight);
export const EyeIcon = drawnIcon("EyeIcon", drawings.Eye, drawings.Eye, tight);
export const EyeSlashIcon = drawnIcon("EyeSlashIcon", drawings.EyeSlash, drawings.EyeSlash, tight);
export const UserIcon = drawnIcon("UserIcon", drawings.User, drawings.User, tight);
export const UserPlusIcon = drawnIcon("UserPlusIcon", drawings.UserPlus, drawings.UserPlus, tight);
export const UserMinusIcon = drawnIcon("UserMinusIcon", drawings.UserMinus, drawings.UserMinus, tight);
export const UserCircleIcon = drawnIcon("UserCircleIcon", drawings.UserCircle, drawings.UserCircle, tight);
export const UsersIcon = drawnIcon("UsersIcon", drawings.Users, drawings.Users, tight);
export const UsersThreeIcon = drawnIcon("UsersThreeIcon", drawings.UsersThree, filledDrawings.UsersThree, tight);
export const BuildingsIcon = drawnIcon("BuildingsIcon", drawings.Buildings, filledDrawings.Buildings, tight);
export const HardDrivesIcon = drawnIcon("HardDrivesIcon", drawings.HardDrives, drawings.HardDrives, tight);
export const LaptopIcon = drawnIcon("LaptopIcon", drawings.Laptop, drawings.Laptop, tight);
export const DesktopIcon = drawnIcon("DesktopIcon", drawings.Desktop, filledDrawings.Desktop, tight);
export const MonitorArrowUpIcon = drawnIcon(
  "MonitorArrowUpIcon",
  drawings.MonitorArrowUp,
  drawings.MonitorArrowUp,
  tight,
);
export const DeviceMobileIcon = drawnIcon("DeviceMobileIcon", drawings.DeviceMobile, drawings.DeviceMobile, tight);
export const DeviceTabletIcon = drawnIcon("DeviceTabletIcon", drawings.DeviceTablet, drawings.DeviceTablet, tight);
export const DevicesIcon = drawnIcon("DevicesIcon", drawings.Devices, drawings.Devices, tight);
export const BrowserIcon = drawnIcon("BrowserIcon", drawings.Browser, filledDrawings.Browser, tight);
export const FrameCornersIcon = drawnIcon(
  "FrameCornersIcon",
  drawings.FrameCorners,
  filledDrawings.FrameCorners,
  tight,
);
export const ChalkboardSimpleIcon = drawnIcon(
  "ChalkboardSimpleIcon",
  drawings.ChalkboardSimple,
  drawings.ChalkboardSimple,
  tight,
);
export const ClosedCaptioningIcon = drawnIcon(
  "ClosedCaptioningIcon",
  drawings.ClosedCaptioning,
  drawings.ClosedCaptioning,
  tight,
);
export const AppWindowIcon = drawnIcon("AppWindowIcon", drawings.AppWindow, filledDrawings.AppWindow, tight);
export const BrowsersIcon = drawnIcon("BrowsersIcon", drawings.Browsers, drawings.Browsers, tight);
export const TerminalIcon = drawnIcon("TerminalIcon", drawings.Terminal, drawings.Terminal, tight);
export const TerminalWindowIcon = drawnIcon(
  "TerminalWindowIcon",
  drawings.TerminalWindow,
  drawings.TerminalWindow,
  tight,
);
export const PlugIcon = drawnIcon("PlugIcon", drawings.Plug, drawings.Plug, tight);
export const PlugSlashIcon = drawnIcon("PlugSlashIcon", drawings.PlugSlash, drawings.PlugSlash, tight);
export const LightningIcon = drawnIcon("LightningIcon", drawings.Lightning, filledDrawings.Lightning, tight);
export const SparkleIcon = drawnIcon("SparkleIcon", drawings.Sparkle, filledDrawings.Sparkle, tight);
export const GitBranchIcon = drawnIcon("GitBranchIcon", drawings.GitBranch, drawings.GitBranch, tight);
export const GitPullRequestIcon = drawnIcon(
  "GitPullRequestIcon",
  drawings.GitPullRequest,
  drawings.GitPullRequest,
  tight,
);
export const GitCommitIcon = drawnIcon("GitCommitIcon", drawings.GitCommit, drawings.GitCommit, tight);
export const GitDiffIcon = drawnIcon("GitDiffIcon", drawings.GitDiff, drawings.GitDiff, tight);
export const StackIcon = drawnIcon("StackIcon", drawings.Stack, drawings.Stack, tight);
export const MicrophoneIcon = drawnIcon("MicrophoneIcon", drawings.Microphone, filledDrawings.Microphone, tight);
export const MicrophoneSlashIcon = drawnIcon(
  "MicrophoneSlashIcon",
  drawings.MicrophoneSlash,
  drawings.MicrophoneSlash,
  tight,
);
export const WaveformIcon = drawnIcon("WaveformIcon", drawings.Waveform, drawings.Waveform, tight);
export const HandIcon = drawnIcon("HandIcon", drawings.Hand, filledDrawings.Hand, tight);
export const HandPointingIcon = drawnIcon(
  "HandPointingIcon",
  drawings.HandPointing,
  filledDrawings.HandPointing,
  tight,
);
export const ArrowSquareOutIcon = drawnIcon(
  "ArrowSquareOutIcon",
  drawings.ArrowSquareOut,
  drawings.ArrowSquareOut,
  tight,
);
export const ArrowClockwiseIcon = drawnIcon(
  "ArrowClockwiseIcon",
  drawings.ArrowClockwise,
  drawings.ArrowClockwise,
  tight,
);
export const ArrowCounterClockwiseIcon = drawnIcon(
  "ArrowCounterClockwiseIcon",
  drawings.ArrowCounterClockwise,
  drawings.ArrowCounterClockwise,
  tight,
);
export const ArrowsClockwiseIcon = drawnIcon(
  "ArrowsClockwiseIcon",
  drawings.ArrowsClockwise,
  drawings.ArrowsClockwise,
  tight,
);
export const ClockCounterClockwiseIcon = drawnIcon(
  "ClockCounterClockwiseIcon",
  drawings.ClockCounterClockwise,
  drawings.ClockCounterClockwise,
  tight,
);
export const ClockClockwiseIcon = drawnIcon(
  "ClockClockwiseIcon",
  drawings.ClockClockwise,
  drawings.ClockClockwise,
  tight,
);
export const ClockIcon = drawnIcon("ClockIcon", drawings.Clock, drawings.Clock, tight);
export const AlarmIcon = drawnIcon("AlarmIcon", drawings.Alarm, drawings.Alarm, tight);
export const TimerIcon = drawnIcon("TimerIcon", drawings.Timer, drawings.Timer, tight);
export const HourglassMediumIcon = drawnIcon(
  "HourglassMediumIcon",
  drawings.HourglassMedium,
  filledDrawings.HourglassMedium,
  tight,
);
export const ArchiveIcon = drawnIcon("ArchiveIcon", drawings.Archive, drawings.Archive, tight);
export const ChartBarIcon = drawnIcon("ChartBarIcon", drawings.ChartBar, drawings.ChartBar, tight);
export const CodeIcon = drawnIcon("CodeIcon", drawings.Code, drawings.Code, tight);
export const FilmStripIcon = drawnIcon("FilmStripIcon", drawings.FilmStrip, filledDrawings.FilmStrip, tight);
export const VideoCameraIcon = drawnIcon("VideoCameraIcon", drawings.VideoCamera, drawings.VideoCamera, tight);
export const VideoCameraSlashIcon = drawnIcon(
  "VideoCameraSlashIcon",
  drawings.VideoCameraSlash,
  drawings.VideoCameraSlash,
  tight,
);
export const EnvelopeSimpleIcon = drawnIcon(
  "EnvelopeSimpleIcon",
  drawings.EnvelopeSimple,
  filledDrawings.EnvelopeSimple,
  tight,
);
export const PaperPlaneTiltIcon = drawnIcon(
  "PaperPlaneTiltIcon",
  drawings.PaperPlaneTilt,
  filledDrawings.PaperPlaneTilt,
  tight,
);
export const BrainIcon = drawnIcon("BrainIcon", drawings.Brain, drawings.Brain, tight);
export const PenNibIcon = drawnIcon("PenNibIcon", drawings.PenNib, filledDrawings.PenNib, tight);
export const CalendarBlankIcon = drawnIcon(
  "CalendarBlankIcon",
  drawings.CalendarBlank,
  filledDrawings.CalendarBlank,
  tight,
);
export const FolderPlusIcon = drawnIcon("FolderPlusIcon", drawings.FolderPlus, drawings.FolderPlus, tight);
export const FolderMinusIcon = drawnIcon("FolderMinusIcon", drawings.FolderMinus, drawings.FolderMinus, tight);
export const FolderUserIcon = drawnIcon("FolderUserIcon", drawings.FolderUser, filledDrawings.FolderUser, tight);
export const FolderStarIcon = drawnIcon("FolderStarIcon", drawings.FolderStar, drawings.FolderStar, tight);
export const FolderOpenIcon = drawnIcon("FolderOpenIcon", drawings.FolderOpen, drawings.FolderOpen, tight);
export const FolderDashedIcon = drawnIcon("FolderDashedIcon", drawings.FolderDashed, drawings.FolderDashed, tight);
export const FoldersIcon = drawnIcon("FoldersIcon", drawings.Folders, filledDrawings.Folders, tight);
export const ChatCircleIcon = drawnIcon("ChatCircleIcon", drawings.ChatCircle, drawings.ChatCircle, tight);
export const ChatCircleTextIcon = drawnIcon(
  "ChatCircleTextIcon",
  drawings.ChatCircleText,
  drawings.ChatCircleText,
  tight,
);
export const ChatCircleSlashIcon = drawnIcon(
  "ChatCircleSlashIcon",
  drawings.ChatCircleSlash,
  drawings.ChatCircleSlash,
  tight,
);
export const ChatCircleDotsIcon = drawnIcon(
  "ChatCircleDotsIcon",
  drawings.ChatCircleDots,
  drawings.ChatCircleDots,
  tight,
);
export const InfoIcon = drawnIcon("InfoIcon", drawings.Info, drawings.Info, tight);
export const WarningCircleIcon = drawnIcon(
  "WarningCircleIcon",
  drawings.WarningCircle,
  filledDrawings.WarningCircle,
  tight,
);
export const WarningIcon = drawnIcon("WarningIcon", drawings.Warning, drawings.Warning, tight);
export const CheckCircleIcon = drawnIcon("CheckCircleIcon", drawings.CheckCircle, filledDrawings.CheckCircle, tight);
export const CheckSquareIcon = drawnIcon("CheckSquareIcon", drawings.CheckSquare, drawings.CheckSquare, tight);
export const PlusSquareIcon = drawnIcon("PlusSquareIcon", drawings.PlusSquare, drawings.PlusSquare, tight);
export const PauseCircleIcon = drawnIcon("PauseCircleIcon", drawings.PauseCircle, drawings.PauseCircle, tight);
export const PlayCircleIcon = drawnIcon("PlayCircleIcon", drawings.PlayCircle, drawings.PlayCircle, tight);
export const ArrowCircleUpIcon = drawnIcon("ArrowCircleUpIcon", drawings.ArrowCircleUp, drawings.ArrowCircleUp, tight);
export const CaretCircleDownIcon = drawnIcon(
  "CaretCircleDownIcon",
  drawings.CaretCircleDown,
  drawings.CaretCircleDown,
  tight,
);
export const CurrencyCircleDollarIcon = drawnIcon(
  "CurrencyCircleDollarIcon",
  drawings.CurrencyCircleDollar,
  drawings.CurrencyCircleDollar,
  tight,
);
export const XCircleIcon = drawnIcon("XCircleIcon", drawings.XCircle, filledDrawings.XCircle, tight);
export const MinusCircleIcon = drawnIcon("MinusCircleIcon", drawings.MinusCircle, drawings.MinusCircle, tight);
export const ProhibitIcon = drawnIcon("ProhibitIcon", drawings.Prohibit, drawings.Prohibit, tight);
export const QuestionIcon = drawnIcon("QuestionIcon", drawings.Question, filledDrawings.Question, tight);
export const SmileyIcon = drawnIcon("SmileyIcon", drawings.Smiley, drawings.Smiley, tight);
export const PaperclipIcon = drawnIcon("PaperclipIcon", drawings.Paperclip, drawings.Paperclip, tight);
export const FileIcon = drawnIcon("FileIcon", drawings.File, drawings.File, tight);
export const FileDashedIcon = drawnIcon("FileDashedIcon", drawings.FileDashed, drawings.FileDashed, tight);
export const FileTextIcon = drawnIcon("FileTextIcon", drawings.FileText, filledDrawings.FileText, tight);
export const FileCodeIcon = drawnIcon("FileCodeIcon", drawings.FileCode, drawings.FileCode, tight);
export const FileZipIcon = drawnIcon("FileZipIcon", drawings.FileZip, drawings.FileZip, tight);
export const FileArrowDownIcon = drawnIcon("FileArrowDownIcon", drawings.FileArrowDown, drawings.FileArrowDown, tight);
export const FileArrowUpIcon = drawnIcon("FileArrowUpIcon", drawings.FileArrowUp, drawings.FileArrowUp, tight);
export const FilesIcon = drawnIcon("FilesIcon", drawings.Files, drawings.Files, tight);
export const TableIcon = drawnIcon("TableIcon", drawings.Table, filledDrawings.Table, tight);
export const LayoutIcon = drawnIcon("LayoutIcon", drawings.Layout, drawings.Layout, tight);
export const KanbanIcon = drawnIcon("KanbanIcon", drawings.Kanban, drawings.Kanban, tight);
export const GridFourIcon = drawnIcon("GridFourIcon", drawings.GridFour, drawings.GridFour, tight);
export const ColumnsIcon = drawnIcon("ColumnsIcon", drawings.Columns, drawings.Columns, tight);
export const RowsIcon = drawnIcon("RowsIcon", drawings.Rows, drawings.Rows, tight);
export const PresentationIcon = drawnIcon(
  "PresentationIcon",
  drawings.Presentation,
  filledDrawings.Presentation,
  tight,
);
export const PresentationChartIcon = drawnIcon(
  "PresentationChartIcon",
  drawings.PresentationChart,
  drawings.PresentationChart,
  tight,
);
export const SlidersHorizontalIcon = drawnIcon(
  "SlidersHorizontalIcon",
  drawings.SlidersHorizontal,
  drawings.SlidersHorizontal,
  tight,
);
export const GearSixIcon = drawnIcon("GearSixIcon", drawings.GearSix, drawings.GearSix, tight);
export const CubeIcon = drawnIcon("CubeIcon", drawings.Cube, drawings.Cube, tight);
export const PackageIcon = drawnIcon("PackageIcon", drawings.Package, drawings.Package, tight);
export const FlagIcon = drawnIcon("FlagIcon", drawings.Flag, filledDrawings.Flag, tight);
export const BellIcon = drawnIcon("BellIcon", drawings.Bell, drawings.Bell, tight);
export const BellSlashIcon = drawnIcon("BellSlashIcon", drawings.BellSlash, drawings.BellSlash, tight);
export const SignOutIcon = drawnIcon("SignOutIcon", drawings.SignOut, drawings.SignOut, tight);
export const SignInIcon = drawnIcon("SignInIcon", drawings.SignIn, drawings.SignIn, tight);
export const ShieldCheckIcon = drawnIcon("ShieldCheckIcon", drawings.ShieldCheck, filledDrawings.ShieldCheck, tight);
export const CloudIcon = drawnIcon("CloudIcon", drawings.Cloud, filledDrawings.Cloud, tight);
export const CloudSlashIcon = drawnIcon("CloudSlashIcon", drawings.CloudSlash, drawings.CloudSlash, tight);
export const CloudWarningIcon = drawnIcon("CloudWarningIcon", drawings.CloudWarning, drawings.CloudWarning, tight);
export const WifiSlashIcon = drawnIcon("WifiSlashIcon", drawings.WifiSlash, drawings.WifiSlash, tight);
export const ThumbsUpIcon = drawnIcon("ThumbsUpIcon", drawings.ThumbsUp, filledDrawings.ThumbsUp, tight);
export const ThumbsDownIcon = drawnIcon("ThumbsDownIcon", drawings.ThumbsDown, filledDrawings.ThumbsDown, tight);
export const SpeakerHighIcon = drawnIcon("SpeakerHighIcon", drawings.SpeakerHigh, filledDrawings.SpeakerHigh, tight);
export const SpeakerSlashIcon = drawnIcon("SpeakerSlashIcon", drawings.SpeakerSlash, drawings.SpeakerSlash, tight);
export const PhoneIcon = drawnIcon("PhoneIcon", drawings.Phone, filledDrawings.Phone, tight);
export const PhoneDisconnectIcon = drawnIcon(
  "PhoneDisconnectIcon",
  drawings.PhoneDisconnect,
  filledDrawings.PhoneDisconnect,
  tight,
);
export const PowerIcon = drawnIcon("PowerIcon", drawings.Power, drawings.Power, tight);
export const CalculatorIcon = drawnIcon("CalculatorIcon", drawings.Calculator, drawings.Calculator, tight);
export const GlobeIcon = drawnIcon("GlobeIcon", drawings.Globe, drawings.Globe, tight);
export const CursorTextIcon = drawnIcon("CursorTextIcon", drawings.CursorText, drawings.CursorText, tight);
export const CornersOutIcon = drawnIcon("CornersOutIcon", drawings.CornersOut, drawings.CornersOut, tight);
export const CornersInIcon = drawnIcon("CornersInIcon", drawings.CornersIn, drawings.CornersIn, tight);
export const ArrowsOutSimpleIcon = drawnIcon(
  "ArrowsOutSimpleIcon",
  drawings.ArrowsOutSimple,
  drawings.ArrowsOutSimple,
  tight,
);
export const ArrowsInSimpleIcon = drawnIcon(
  "ArrowsInSimpleIcon",
  drawings.ArrowsInSimple,
  drawings.ArrowsInSimple,
  tight,
);
export const MagnifyingGlassPlusIcon = drawnIcon(
  "MagnifyingGlassPlusIcon",
  drawings.MagnifyingGlassPlus,
  drawings.MagnifyingGlassPlus,
  tight,
);
export const MagnifyingGlassMinusIcon = drawnIcon(
  "MagnifyingGlassMinusIcon",
  drawings.MagnifyingGlassMinus,
  drawings.MagnifyingGlassMinus,
  tight,
);
export const ListMagnifyingGlassIcon = drawnIcon(
  "ListMagnifyingGlassIcon",
  drawings.ListMagnifyingGlass,
  drawings.ListMagnifyingGlass,
  tight,
);
export const ListChecksIcon = drawnIcon("ListChecksIcon", drawings.ListChecks, drawings.ListChecks, tight);
export const TrayArrowDownIcon = drawnIcon("TrayArrowDownIcon", drawings.TrayArrowDown, drawings.TrayArrowDown, tight);
export const PaletteIcon = drawnIcon("PaletteIcon", drawings.Palette, drawings.Palette, tight);
export const CoinsIcon = drawnIcon("CoinsIcon", drawings.Coins, drawings.Coins, tight);
export const WrenchIcon = drawnIcon("WrenchIcon", drawings.Wrench, drawings.Wrench, tight);
export const PuzzlePieceIcon = drawnIcon("PuzzlePieceIcon", drawings.PuzzlePiece, drawings.PuzzlePiece, tight);
export const DatabaseIcon = drawnIcon("DatabaseIcon", drawings.Database, drawings.Database, tight);
export const CpuIcon = drawnIcon("CpuIcon", drawings.Cpu, drawings.Cpu, tight);
export const TreeStructureIcon = drawnIcon("TreeStructureIcon", drawings.TreeStructure, drawings.TreeStructure, tight);
export const BookOpenIcon = drawnIcon("BookOpenIcon", drawings.BookOpen, drawings.BookOpen, tight);
export const NotebookIcon = drawnIcon("NotebookIcon", drawings.Notebook, drawings.Notebook, tight);
export const NoteIcon = drawnIcon("NoteIcon", drawings.Note, drawings.Note, tight);
export const LightbulbIcon = drawnIcon("LightbulbIcon", drawings.Lightbulb, drawings.Lightbulb, tight);
export const PrinterIcon = drawnIcon("PrinterIcon", drawings.Printer, drawings.Printer, tight);
export const ShapesIcon = drawnIcon("ShapesIcon", drawings.Shapes, filledDrawings.Shapes, tight);
export const FlowArrowIcon = drawnIcon("FlowArrowIcon", drawings.FlowArrow, drawings.FlowArrow, tight);
export const CursorIcon = drawnIcon("CursorIcon", drawings.Cursor, drawings.Cursor, tight);
export const CursorClickIcon = drawnIcon("CursorClickIcon", drawings.CursorClick, drawings.CursorClick, tight);
export const KeyboardIcon = drawnIcon("KeyboardIcon", drawings.Keyboard, filledDrawings.Keyboard, tight);
export const ClipboardIcon = drawnIcon("ClipboardIcon", drawings.Clipboard, drawings.Clipboard, tight);
export const ClipboardTextIcon = drawnIcon("ClipboardTextIcon", drawings.ClipboardText, drawings.ClipboardText, tight);
export const ScissorsIcon = drawnIcon("ScissorsIcon", drawings.Scissors, drawings.Scissors, tight);
export const EraserIcon = drawnIcon("EraserIcon", drawings.Eraser, drawings.Eraser, tight);
export const PaintBucketIcon = drawnIcon("PaintBucketIcon", drawings.PaintBucket, drawings.PaintBucket, tight);
export const SnowflakeIcon = drawnIcon("SnowflakeIcon", drawings.Snowflake, drawings.Snowflake, tight);
export const ShareNetworkIcon = drawnIcon("ShareNetworkIcon", drawings.ShareNetwork, drawings.ShareNetwork, tight);
export const CameraIcon = drawnIcon("CameraIcon", drawings.Camera, drawings.Camera, tight);
export const IdentificationBadgeIcon = drawnIcon(
  "IdentificationBadgeIcon",
  drawings.IdentificationBadge,
  drawings.IdentificationBadge,
  tight,
);
export const CompassIcon = drawnIcon("CompassIcon", drawings.Compass, drawings.Compass, tight);
export const MusicNotesIcon = drawnIcon("MusicNotesIcon", drawings.MusicNotes, drawings.MusicNotes, tight);
