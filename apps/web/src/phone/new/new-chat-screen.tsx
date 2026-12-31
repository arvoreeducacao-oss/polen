import {
  BinocularsIcon,
  BriefcaseIcon,
  CaretRightIcon,
  DetectiveIcon,
  ImageIcon,
  NotebookIcon,
  WifiSlashIcon,
  type Icon,
} from "@phosphor-icons/react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline, useOfflineCopiesAllowed } from "../../lib/offline.ts";
import { useNoAi } from "../../screens/connect/no-ai.tsx";
import { homeTemplates } from "../../screens/home/templates.tsx";
import { useNewChat } from "../../screens/home/use-new-chat.ts";
import { useProjects } from "../../screens/work/projects/api.ts";
import { ConnectFirst } from "../chats/first-time.tsx";
import type { ChosenProject } from "../composer/add-pages.tsx";
import { PhoneRoom, RoomButton } from "../room.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";
import { namedProjects } from "./named-projects.ts";
import { NewChatDock } from "./new-chat-dock.tsx";

function StartRow({
  icon: RowIcon,
  title,
  line,
  onOpen,
}: {
  icon: Icon;
  title: string;
  line: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="ph-item"
      onClick={() => {
        feel("tap");
        onOpen();
      }}
    >
      <span className="ph-tile" aria-hidden="true">
        <RowIcon size={22} weight="fill" />
      </span>
      <span className="ph-grow">
        <span className="ph-item-title ph-cut">{title}</span>
        <span className="ph-item-line ph-cut">{line}</span>
      </span>
      <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
    </button>
  );
}

function useProjectsLine(): string {
  const { t, plural, locale } = useI18n();
  const { names, more } = namedProjects(useProjects().data ?? []);
  if (names.length === 0) return t("phoneScreens.new.projectHelp");
  if (more > 0) return plural("phoneScreens.new.projectsMore", more, { names: names.join(", ") });
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
}

function TemplatesSheet({ onPick, onClose }: { onPick: (text: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Sheet title={t("phoneScreens.new.templates")} onClose={onClose}>
      {(close) => (
        <div className="ph-led ph-sheet-led">
          {homeTemplates.map(({ id, icon, title, hint, text }) => (
            <StartRow
              key={id}
              icon={icon}
              title={t(title)}
              line={t(hint)}
              onOpen={() => {
                onPick(t(text));
                close();
              }}
            />
          ))}
        </div>
      )}
    </Sheet>
  );
}

function Starts({ onTemplate }: { onTemplate: (text: string) => void }) {
  const { t, plural } = useI18n();
  const navigate = useNavigate();
  const projects = useProjectsLine();
  const [choosing, setChoosing] = useState(false);
  const first = homeTemplates.find((template) => template.id === "meeting");
  return (
    <div className="ph-led">
      <StartRow
        icon={BinocularsIcon}
        title={t("home.research")}
        line={t("phoneScreens.new.researchHelp")}
        onOpen={() => void navigate("/research")}
      />
      <StartRow
        icon={ImageIcon}
        title={t("home.image")}
        line={t("phoneScreens.new.imageHelp")}
        onOpen={() => void navigate("/image")}
      />
      <StartRow
        icon={BriefcaseIcon}
        title={t("phoneScreens.new.project")}
        line={projects}
        onOpen={() => void navigate("/projects")}
      />
      {first ? (
        <StartRow
          icon={NotebookIcon}
          title={t(first.title)}
          line={plural("phoneScreens.new.templatesMore", homeTemplates.length - 1)}
          onOpen={() => setChoosing(true)}
        />
      ) : null}
      {choosing ? <TemplatesSheet onPick={onTemplate} onClose={() => setChoosing(false)} /> : null}
    </div>
  );
}

export function PhoneNewChatScreen() {
  const { t } = useI18n();
  const setup = useNoAi();
  const offline = useOffline();
  const offlineCopies = useOfflineCopiesAllowed(offline);
  const [project, setProject] = useState<ChosenProject | null>(null);
  const chat = useNewChat({ projectId: project?.id ?? null, replacesPage: true });
  const { work, incognito } = chat;

  if (chat.withoutAi)
    return (
      <PhoneRoom>
        <h1 className="sr-only">{t("nav.newChat")}</h1>
        <ConnectFirst connect={{ path: setup.setupPath, again: setup.removed }} />
      </PhoneRoom>
    );

  return (
    <PhoneRoom
      actions={
        chat.incognitoAllowed && !offline ? (
          <RoomButton
            label={t("home.incognito")}
            pressed={incognito}
            onClick={() => {
              feel("pick");
              chat.toggleIncognito();
            }}
          >
            <DetectiveIcon size={22} weight={incognito ? "fill" : "bold"} aria-hidden="true" />
          </RoomButton>
        ) : null
      }
      dock={
        offline ? null : (
          <NewChatDock
            chat={chat}
            autoFocus
            project={incognito ? undefined : { current: project, onPick: setProject }}
          />
        )
      }
    >
      {offline ? (
        <p className="ph-notice" role="status">
          <WifiSlashIcon size={20} weight="bold" aria-hidden="true" />
          <span className="ph-grow">{t(offlineCopies ? "offline.banner" : "offline.bannerBlocked")}</span>
        </p>
      ) : null}
      <h1 className="ph-room-hello">
        {incognito ? t("home.incognitoOn") : t("home.headline", { verb: t("home.headlineVerb") })}
      </h1>
      {incognito ? <p className="ph-help">{t("home.incognitoHelp")}</p> : null}
      {project && !incognito ? (
        <p className="ph-help" role="status">
          {t("phoneScreens.new.inProject", { name: project.name })}
        </p>
      ) : null}
      {incognito || offline || work.folder ? null : <Starts onTemplate={chat.insertText} />}
    </PhoneRoom>
  );
}
