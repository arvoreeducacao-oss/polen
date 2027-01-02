import { CaretRightIcon, type Icon } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { Rastro } from "../../components/rastro.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline, useOfflineCopiesAllowed } from "../../lib/offline.ts";
import { useRecentConversations } from "../../lib/queries.ts";
import { useNoAi } from "../../screens/connect/no-ai.tsx";
import { useDataSummary } from "../../screens/home/bring-card.tsx";
import { useGreeting } from "../../screens/home/home-skeleton.tsx";
import { homeTemplates } from "../../screens/home/templates.tsx";
import { useNewChat } from "../../screens/home/use-new-chat.ts";
import type { ChosenProject } from "../composer/add-pages.tsx";
import { ComputerNote } from "../computer-notes.tsx";
import { ConnectFirst } from "../connect-first.tsx";
import {
  NotebookIcon,
  PictureIcon,
  ProjectsIcon,
  ResearchIcon,
  StackIcon,
  TemporaryIcon,
  WifiSlashIcon,
} from "../../components/icons.tsx";
import { MenuOpener } from "../menu/menu-opener.tsx";
import { useNeedsYou } from "../needs-you.ts";
import { PhoneRoom, RoomButton } from "../room.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";
import { NewChatDock } from "./new-chat-dock.tsx";
import "../agent/agent.css";
import "./new-chat.css";

function TemplatesSheet({ onPick, onClose }: { onPick: (text: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Sheet title={t("phoneScreens.new.templates")} onClose={onClose}>
      {(close) => (
        <div className="ph-led ph-sheet-led">
          {homeTemplates.map(({ id, icon: TemplateIcon, title, hint, text }) => (
            <button
              key={id}
              type="button"
              className="ph-item"
              onClick={() => {
                feel("tap");
                onPick(t(text));
                close();
              }}
            >
              <span className="ph-tile" aria-hidden="true">
                <TemplateIcon size={22} weight="fill" />
              </span>
              <span className="ph-grow">
                <span className="ph-item-title ph-cut">{t(title)}</span>
                <span className="ph-item-line ph-cut">{t(hint)}</span>
              </span>
              <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </Sheet>
  );
}

function Start({
  icon: StartIcon,
  label,
  opens,
  onPick,
}: {
  icon: Icon;
  label: string;
  opens?: "dialog";
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      className="ph-start"
      aria-haspopup={opens}
      onClick={() => {
        feel("tap");
        onPick();
      }}
    >
      <StartIcon size={18} weight="bold" aria-hidden="true" />
      {label}
    </button>
  );
}

function Starts({ onTemplate }: { onTemplate: (text: string) => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [choosing, setChoosing] = useState(false);
  const meeting = homeTemplates.find((template) => template.id === "meeting");
  return (
    <div className="ph-starts" role="group" aria-label={t("phoneScreens.new.starts")}>
      <Start icon={ResearchIcon} label={t("home.research")} onPick={() => void navigate("/research")} />
      <Start icon={PictureIcon} label={t("home.image")} onPick={() => void navigate("/image")} />
      <Start icon={ProjectsIcon} label={t("phoneScreens.new.project")} onPick={() => void navigate("/projects")} />
      {meeting ? (
        <Start icon={NotebookIcon} label={t("phoneScreens.new.meeting")} onPick={() => onTemplate(t(meeting.text))} />
      ) : null}
      <Start icon={StackIcon} label={t("phoneScreens.new.templates")} opens="dialog" onPick={() => setChoosing(true)} />
      {choosing ? <TemplatesSheet onPick={onTemplate} onClose={() => setChoosing(false)} /> : null}
    </div>
  );
}

function OpeningPill({
  to,
  waits,
  name,
  children,
}: {
  to: string;
  waits: boolean;
  name?: string;
  children: ReactNode;
}) {
  return (
    <Link className="ph-opening-pill" to={to} aria-label={name} draggable={false} onClick={() => feel("tap")}>
      {waits ? <span className="ph-dot need" aria-hidden="true" /> : null}
      <span className="ph-cut">{children}</span>
      <CaretRightIcon size={14} weight="bold" className="ph-faint" aria-hidden="true" />
    </Link>
  );
}

function FirstThing() {
  const { t } = useI18n();
  const [first] = useNeedsYou();
  const chats = useRecentConversations().data;
  const imported = useDataSummary().data?.importedChats;
  if (first) {
    const said = first.line ? `${first.title}, ${first.line}` : first.title;
    return (
      <OpeningPill to={first.to} waits name={`${t("phoneScreens.needs.title")}: ${said}`}>
        {said}
      </OpeningPill>
    );
  }
  if (chats?.length !== 0 || imported !== 0) return null;
  return (
    <OpeningPill to="/import" waits={false}>
      {t("phoneScreens.first.bring")}
    </OpeningPill>
  );
}

export function PhoneNewChatScreen() {
  const { t } = useI18n();
  const setup = useNoAi();
  const greeting = useGreeting();
  const offline = useOffline();
  const offlineCopies = useOfflineCopiesAllowed(offline);
  const [project, setProject] = useState<ChosenProject | null>(null);
  const chat = useNewChat({ projectId: project?.id ?? null });
  const { work, incognito } = chat;
  const plain = !incognito && !offline;

  if (chat.withoutAi)
    return (
      <PhoneRoom
        className="ph-room-bar"
        top={
          <div className="ph-form-top">
            <MenuOpener />
          </div>
        }
      >
        <h1 className="sr-only">{t("nav.newChat")}</h1>
        <ConnectFirst connect={{ path: setup.setupPath, again: setup.removed }} />
      </PhoneRoom>
    );

  return (
    <PhoneRoom
      className={offline ? "ph-room-bar" : undefined}
      top={
        <div className="ph-form-top">
          <MenuOpener />
          {chat.incognitoAllowed && !offline ? (
            <RoomButton
              label={t("home.incognito")}
              pressed={incognito}
              onClick={() => {
                feel("pick");
                chat.toggleIncognito();
              }}
            >
              <TemporaryIcon size={24} aria-hidden="true" />
            </RoomButton>
          ) : null}
        </div>
      }
      dock={
        offline ? null : (
          <>
            {plain && !work.folder ? <Starts onTemplate={chat.insertText} /> : null}
            <div className="ph-bar-dock" data-bar="true">
              <NewChatDock chat={chat} project={incognito ? undefined : { current: project, onPick: setProject }} />
            </div>
          </>
        )
      }
    >
      {offline ? (
        <p className="ph-notice" role="status">
          <WifiSlashIcon size={20} weight="bold" aria-hidden="true" />
          <span className="ph-grow">{t(offlineCopies ? "offline.banner" : "offline.bannerBlocked")}</span>
        </p>
      ) : (
        <ComputerNote />
      )}
      <div className="ph-opening">
        <Rastro size={46} />
        <h1>{incognito ? t("home.incognitoOn") : greeting}</h1>
        {incognito ? <p className="ph-opening-line">{t("home.incognitoHelp")}</p> : null}
        {project && !incognito ? (
          <p className="ph-opening-line" role="status">
            {t("phoneScreens.new.inProject", { name: project.name })}
          </p>
        ) : null}
        {plain ? <FirstThing /> : null}
      </div>
    </PhoneRoom>
  );
}
