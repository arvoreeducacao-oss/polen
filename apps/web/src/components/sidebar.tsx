import {
  ChatsCircleIcon,
  DotsThreeIcon,
  FilesIcon,
  FolderSimpleIcon,
  FolderSimpleDashedIcon,
  FoldersIcon,
  GearSixIcon,
  HouseIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  PushPinIcon,
  SidebarSimpleIcon,
  SquaresFourIcon,
} from "@phosphor-icons/react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { sidebarWidthLimits, type Conversation, type SidebarSize } from "@polen/shared";
import { readSidebarHint, rememberSidebarHint } from "../lib/sidebar-hint.ts";
import { Link, NavLink, useLocation, useNavigate, useParams } from "react-router";
import { useLayout } from "../lib/layout.tsx";
import { useI18n } from "../lib/i18n.tsx";
import { newChatKeys, shortcutText } from "../lib/keyboard.ts";
import { useConnections, usePreferences, useRecentConversations, useSavePreferences } from "../lib/queries.ts";
import { useWaitingConversationIds } from "../screens/approvals/pending.ts";
import { useConversationFolders, type ConversationFolder } from "../screens/code/conversation-folders.ts";
import { AgentsNavLink } from "../screens/agents/nav-link.tsx";
import { useCompanyMe } from "../screens/company/queries.ts";
import { DesktopUpdateCard } from "../screens/desktop-release/update-card.tsx";
import { ScheduledMark, TasksNavLink, useScheduledConversationIds } from "../screens/tasks/sidebar-parts.tsx";
import { CompanyPersonAvatar } from "./company-person-avatar.tsx";
import { FloatingComputerStatus, SidebarComputerStatus } from "./computer-status.tsx";
import { ComputerUpdateCard } from "./computer-update-card.tsx";
import { ConversationMenu, ConversationRename } from "./conversation-menu.tsx";
import { ConversationProjectDialog } from "./conversation-project-dialog.tsx";
import { menuPointOf, type MenuPoint } from "./pointer-menu.tsx";
import { releasePollen } from "./pollen-burst.tsx";
import { useNewChatPath } from "../phone/new-chat.ts";
import { RastroSeal } from "./rastro.tsx";
import { SidebarPins } from "./sidebar-pins.tsx";
import { SidebarResizeHandle } from "./sidebar-resize.tsx";

export const chatsPath = "/search?kind=conversation";

function RecentText({ title, folder }: { title: string; folder: ConversationFolder | undefined }) {
  const { t } = useI18n();
  if (!folder) return <span className="rec-title">{title}</span>;
  return (
    <span className="rec-main">
      <span className="rec-title">{title}</span>
      <span
        className={`rec-folder${folder.missing ? " missing" : ""}`}
        title={folder.missing ? t("nav.folderMissing", { folder: folder.name }) : folder.name}
      >
        {folder.missing ? <FolderSimpleDashedIcon size={11} /> : <FolderSimpleIcon size={11} />}
        <span>{folder.name}</span>
      </span>
    </span>
  );
}

export function Sidebar({ overlay = false }: { overlay?: boolean }) {
  const { t, plural } = useI18n();
  const navigate = useNavigate();
  const newChat = useNewChatPath();
  const { conversationId } = useParams();
  const recents = useRecentConversations();
  const scheduled = useScheduledConversationIds();
  const connections = useConnections();
  const preferences = usePreferences();
  const save = useSavePreferences();
  const { drawerOpen, closeDrawer } = useLayout();
  const location = useLocation();
  const asideRef = useRef<HTMLElement>(null);
  useEffect(() => {
    closeDrawer();
  }, [location.pathname, closeDrawer]);
  useEffect(() => {
    if (!overlay || !drawerOpen) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    asideRef.current?.querySelector<HTMLElement>(".nav a")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDrawer();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus();
    };
  }, [overlay, drawerOpen, closeDrawer]);
  const waiting = useWaitingConversationIds();
  const folders = useConversationFolders();
  const [menu, setMenu] = useState<{ conversation: Conversation; point: MenuPoint } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [moving, setMoving] = useState<Conversation | null>(null);
  const company = useCompanyMe().data;
  const companyName = company?.company.name ?? "";
  const ready = (connections.data ?? []).filter((connection) => connection.status !== "error").length;
  const name = preferences.data?.name || company?.person.name || "";

  const inSettings = location.pathname === "/settings" || location.pathname.startsWith("/settings/");
  const inAgentPage = location.pathname.startsWith("/agents/");
  const forcedCollapse = inSettings || inAgentPage;
  const scrimMounted = useScrimMounted(drawerOpen);
  const [draftSize, setDraftSize] = useState<SidebarSize | null>(null);
  const [hint] = useState(readSidebarHint);
  const savedWidth = preferences.data ? (preferences.data.sidebarWidth ?? sidebarWidthLimits.initial) : null;
  const savedCollapsed = preferences.data ? Boolean(preferences.data.sidebarCollapsed) : null;
  useEffect(() => {
    if (savedWidth !== null && savedCollapsed !== null) {
      rememberSidebarHint({ width: savedWidth, collapsed: savedCollapsed });
    }
  }, [savedWidth, savedCollapsed]);
  const size: SidebarSize =
    draftSize ??
    (savedWidth !== null && savedCollapsed !== null ? { width: savedWidth, collapsed: savedCollapsed } : hint);
  const collapsed = !overlay && (size.collapsed || forcedCollapse);
  const resizable = !overlay && !forcedCollapse;
  const commitSize = (next: SidebarSize) => {
    setDraftSize(next);
    save.mutate(
      { sidebarWidth: next.width, sidebarCollapsed: next.collapsed },
      { onSettled: () => setDraftSize(null) },
    );
  };
  const inDrive = location.pathname === "/drive" || location.pathname.startsWith("/drive/");
  const inChats =
    location.pathname === "/search" && new URLSearchParams(location.search).get("kind") === "conversation";

  const account = (
    <Link to="/settings/ai" className="acct" aria-label={collapsed ? t("nav.settings") : undefined}>
      <CompanyPersonAvatar orgId={company?.person.id ?? null} name={name || t("app.name")} />
      {connections.isLoading && !name && !companyName ? (
        <div className="who side-label" role="status" aria-label={t("common.loading")}>
          <span className="skeleton acct-skeleton" />
          <span className="skeleton acct-skeleton short" />
        </div>
      ) : (
        <div className="who side-label">
          {name || t("app.name")}
          <span>{companyName || plural("nav.aisConnected", ready)}</span>
        </div>
      )}
      <GearSixIcon size={18} weight="bold" className="side-label acct-gear" />
    </Link>
  );

  return (
    <>
      {overlay && scrimMounted ? (
        <div className="scrim drawer-scrim" data-open={drawerOpen} aria-hidden="true" onClick={closeDrawer} />
      ) : null}
      <aside
        ref={asideRef}
        className={`side${collapsed ? " collapsed" : ""}${overlay ? ` side-overlay${drawerOpen ? " open" : ""}` : ""}`}
        aria-label={t("app.name")}
        style={overlay ? undefined : ({ "--side-width": `${size.width}px` } as CSSProperties)}
      >
        <div className="brand">
          {collapsed && !forcedCollapse ? (
            <button
              className="brand-mark"
              aria-label={t("nav.expand")}
              onClick={() => save.mutate({ sidebarCollapsed: false })}
            >
              <RastroSeal />
            </button>
          ) : (
            <span className="brand-mark">
              <RastroSeal />
            </span>
          )}
          <span className="side-label">{t("app.name")}</span>
          <span className="sp" />
          <button
            className="ib side-collapse"
            aria-label={t("nav.search")}
            title={`${t("nav.search")} ${shortcutText("Mod+K")}`}
            tabIndex={collapsed ? -1 : undefined}
            onClick={() => navigate("/search")}
          >
            <MagnifyingGlassIcon size={18} weight="bold" />
          </button>
          {overlay ? null : (
            <button
              className="ib side-collapse side-collapse-toggle"
              aria-label={t("nav.collapse")}
              tabIndex={collapsed ? -1 : undefined}
              onClick={() => save.mutate({ sidebarCollapsed: true })}
            >
              <SidebarSimpleIcon size={18} weight="bold" />
            </button>
          )}
        </div>
        <button
          className="newchat"
          aria-label={t("nav.newChat")}
          onClick={(event) => {
            releasePollen(event.currentTarget.querySelector<HTMLElement>(".plus") ?? event.currentTarget);
            navigate(newChat);
          }}
        >
          <span className="plus">
            <PlusIcon size={14} weight="bold" />
          </span>
          <span className="side-label">{t("nav.newChat")}</span>
          <span className="kbd side-label">{shortcutText(newChatKeys())}</span>
        </button>
        <nav className="nav">
          <NavLink className={({ isActive }) => `ni${isActive ? " on" : ""}`} to="/" end aria-label={t("nav.home")}>
            <HouseIcon size={19} weight="bold" />
            <span className="side-label">{t("nav.home")}</span>
          </NavLink>
          <NavLink className={`ni${inChats || conversationId ? " on" : ""}`} to={chatsPath} aria-label={t("nav.chats")}>
            <ChatsCircleIcon size={19} weight="bold" />
            <span className="side-label">{t("nav.chats")}</span>
          </NavLink>
          <NavLink
            className={({ isActive }) => `ni${isActive ? " on" : ""}`}
            to="/projects"
            aria-label={t("nav.projects")}
          >
            <FoldersIcon size={19} weight="bold" />
            <span className="side-label">{t("nav.projects")}</span>
          </NavLink>
          <NavLink
            className={({ isActive }) => `ni${isActive || inDrive ? " on" : ""}`}
            to="/files"
            aria-label={t("nav.files")}
          >
            <FilesIcon size={19} weight="bold" />
            <span className="side-label">{t("nav.files")}</span>
          </NavLink>
          <NavLink className={({ isActive }) => `ni${isActive ? " on" : ""}`} to="/apps" end aria-label={t("nav.apps")}>
            <SquaresFourIcon size={19} weight="bold" />
            <span className="side-label">{t("nav.apps")}</span>
          </NavLink>
          <TasksNavLink />
          <AgentsNavLink />
        </nav>
        <SidebarPins collapsed={collapsed} />
        <div className="sh side-fade">{t("nav.recent")}</div>
        <div className="recents side-fade" inert={collapsed}>
          {(collapsed ? [] : (recents.data ?? [])).map((conversation) =>
            renaming === conversation.id ? (
              <ConversationRename key={conversation.id} conversation={conversation} onDone={() => setRenaming(null)} />
            ) : (
              <div
                key={conversation.id}
                className={`rec-row${conversation.id === conversationId ? " on" : ""}${menu?.conversation.id === conversation.id ? " menu-open" : ""}`}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setMenu({ conversation, point: menuPointOf(event) });
                }}
              >
                <Link
                  to={`/c/${conversation.id}`}
                  className="rec rec-link"
                  title={conversation.title || t("chat.untitled")}
                  onDoubleClick={(event) => {
                    event.preventDefault();
                    setRenaming(conversation.id);
                  }}
                >
                  {scheduled.has(conversation.id) ? <ScheduledMark /> : null}
                  <RecentText title={conversation.title || t("chat.untitled")} folder={folders.get(conversation.id)} />
                  {conversation.pinned ? (
                    <span className="rec-pin" role="img" aria-label={t("chat.pinned")} title={t("chat.pinned")}>
                      <PushPinIcon size={11} weight="fill" />
                    </span>
                  ) : null}
                  {waiting.has(conversation.id) ? (
                    <span
                      className="rec-wait"
                      role="img"
                      aria-label={t("approvals.waitingChat")}
                      title={t("approvals.waitingChat")}
                    />
                  ) : null}
                </Link>
                <button
                  type="button"
                  className="rec-more"
                  aria-label={t("chat.menu.label")}
                  title={t("chat.menu.label")}
                  aria-haspopup="menu"
                  aria-expanded={menu?.conversation.id === conversation.id}
                  onClick={(event) => {
                    event.stopPropagation();
                    setMenu({
                      conversation,
                      point: menuPointOf({ clientX: 0, clientY: 0, currentTarget: event.currentTarget }),
                    });
                  }}
                >
                  <DotsThreeIcon size={16} weight="bold" />
                </button>
              </div>
            ),
          )}
        </div>
        {menu ? (
          <ConversationMenu
            conversation={menu.conversation}
            point={menu.point}
            current={menu.conversation.id === conversationId}
            onRename={() => setRenaming(menu.conversation.id)}
            onMove={() => setMoving(menu.conversation)}
            onClose={() => setMenu(null)}
          />
        ) : null}
        {moving ? <ConversationProjectDialog conversation={moving} onClose={() => setMoving(null)} /> : null}
        <ComputerUpdateCard collapsed={collapsed} />
        <DesktopUpdateCard collapsed={collapsed} />
        <SidebarComputerStatus collapsed={collapsed} />
        {account}
        {resizable ? (
          <SidebarResizeHandle sideRef={asideRef} size={size} onPreview={setDraftSize} onCommit={commitSize} />
        ) : null}
      </aside>
      {overlay && !drawerOpen ? <FloatingComputerStatus /> : null}
    </>
  );
}

const scrimFadeMs = 320;

function useScrimMounted(open: boolean) {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  useEffect(() => {
    if (open || !mounted) return;
    const timer = window.setTimeout(() => setMounted(false), scrimFadeMs);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);
  return mounted;
}
