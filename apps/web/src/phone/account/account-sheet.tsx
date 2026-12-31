import {
  ArrowClockwiseIcon,
  BriefcaseIcon,
  CaretRightIcon,
  CheckCircleIcon,
  GearSixIcon,
  PushPinSlashIcon,
  SquaresFourIcon,
  type Icon,
} from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { CompanyPersonAvatar } from "../../components/company-person-avatar.tsx";
import { checkComputer } from "../../lib/computer.ts";
import { useComputerStatus, useComputerUpdate } from "../../lib/computer-update.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useAgentAccess, useAgents } from "../../screens/agents/api.ts";
import { usePersonalAgent } from "../../screens/agents/personal/api.ts";
import { DesktopUpdateCard } from "../../screens/desktop-release/update-card.tsx";
import { shortcutHref, useDriveShortcuts, usePinToggle, type PinTarget } from "../../screens/drive/shortcuts.ts";
import { EntryIcon } from "../../screens/files/entry-view.tsx";
import { shortcutCategory } from "../../screens/files/recent.ts";
import { useTasks } from "../../screens/tasks/api.ts";
import { taskList } from "../../screens/tasks/task-list-model.ts";
import { useProjects } from "../../screens/work/projects/api.ts";
import { CompanyAgentsIcon, FolderIcon } from "../icons.tsx";
import { Sheet } from "../sheet.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { appNames, nameAndMore } from "./account-words.ts";
import "../agent/agent.css";
import "../drive/drive.css";
import "./account.css";

function Place({
  icon: PlaceIcon,
  label,
  line,
  waiting = 0,
  to,
}: {
  icon: Icon;
  label: string;
  line: string | null;
  waiting?: number;
  to: string;
}) {
  return (
    <Link className="ph-place" to={to} draggable={false} onClick={() => feel("tap")}>
      <span className="ph-place-head" aria-hidden="true">
        <PlaceIcon size={24} weight="fill" />
        {waiting > 0 ? <span className="ph-badge num">{waiting}</span> : null}
      </span>
      <span className="ph-item-title ph-place-title">{label}</span>
      <span className="ph-item-line ph-cut ph-place-line">{line}</span>
    </Link>
  );
}

function useNamesLine(): (names: readonly string[] | null, none: string) => string | null {
  const { plural } = useI18n();
  return (names, none) => {
    if (!names) return null;
    const named = nameAndMore(names);
    if (!named) return none;
    return named.more > 0 ? plural("phoneScreens.account.more", named.more, { name: named.name }) : named.name;
  };
}

function TasksPlace() {
  const { t, plural } = useI18n();
  const agent = usePersonalAgent().data;
  const tasks = useTasks().data;
  const { waiting, scheduled } = taskList(agent && agent.status !== "off" ? agent : null, tasks ?? [], new Date());
  return (
    <Place
      icon={CheckCircleIcon}
      label={t("tasks.nav")}
      line={
        waiting.length > 0
          ? plural("tasks.lead.needs", waiting.length)
          : scheduled.length > 0
            ? plural("phoneScreens.account.scheduled", scheduled.length)
            : tasks
              ? t("phoneScreens.account.noTasks")
              : null
      }
      waiting={waiting.length}
      to="/tasks"
    />
  );
}

function CompanyAgentsPlace() {
  const { t } = useI18n();
  const agents = useAgents().data;
  const line = useNamesLine();
  return (
    <Place
      icon={CompanyAgentsIcon}
      label={t("personalAgent.companyAgents")}
      line={line(agents?.map(({ name }) => name) ?? null, t("phoneScreens.account.noAgents"))}
      to="/agents/company"
    />
  );
}

export function AccountPlaces() {
  const { t } = useI18n();
  const line = useNamesLine();
  const projects = useProjects().data;
  const shortcuts = useDriveShortcuts().data;
  const apps = shortcuts ? appNames([shortcuts.pins, shortcuts.recent, shortcuts.frequent]) : null;
  const company = useAgentAccess();
  return (
    <nav className="ph-places" aria-label={t("phoneScreens.account.places")}>
      <TasksPlace />
      <Place
        icon={BriefcaseIcon}
        label={t("nav.projects")}
        line={line(projects?.map(({ name }) => name) ?? null, t("phoneScreens.account.noProjects"))}
        to="/projects"
      />
      <Place
        icon={SquaresFourIcon}
        label={t("nav.apps")}
        line={line(apps, t("phoneScreens.account.noApps"))}
        to="/apps"
      />
      {company.allowed ? <CompanyAgentsPlace /> : null}
    </nav>
  );
}

function PinnedRow({ to, icon, title, end }: { to: string; icon: ReactNode; title: string; end?: ReactNode }) {
  return (
    <li className="ph-pinned">
      <Link className="ph-item ph-item-slim" to={to} draggable={false} onClick={() => feel("tap")}>
        <span className="ph-pinned-icon" aria-hidden="true">
          {icon}
        </span>
        <span className="ph-grow ph-item-title ph-cut">{title}</span>
      </Link>
      {end}
    </li>
  );
}

export function AccountPinned() {
  const { t } = useI18n();
  const pins = useDriveShortcuts().data?.pins ?? [];
  const projects = (useProjects().data ?? []).filter((project) => project.pinned);
  const { toggle } = usePinToggle();
  const unpin = (pin: PinTarget) =>
    toggle.mutate(
      { target: pin, pin: false },
      {
        onError: () => {
          feel("wrong");
          showToast({ text: t("drive.pin.failed", { title: pin.title }) });
        },
      },
    );
  if (pins.length + projects.length === 0) return null;
  return (
    <section aria-labelledby="ph-account-pinned">
      <h3 id="ph-account-pinned" className="ph-page-group">
        {t("nav.pinned")}
      </h3>
      <ul className="ph-account-group ph-pinned-list">
        {projects.map((project) => (
          <PinnedRow
            key={project.id}
            to={`/projects/${project.id}`}
            icon={<FolderIcon size={22} weight="fill" />}
            title={project.name}
          />
        ))}
        {pins.map((pin) => (
          <PinnedRow
            key={pin.itemId}
            to={shortcutHref(pin)}
            icon={<EntryIcon category={shortcutCategory(pin)} size={22} />}
            title={pin.title}
            end={
              <button
                type="button"
                className="ph-hit"
                aria-label={`${t("phoneScreens.drive.unpin")}: ${pin.title}`}
                disabled={toggle.isPending}
                onClick={() => {
                  feel("pick");
                  unpin({ itemId: pin.itemId, title: pin.title });
                }}
              >
                <PushPinSlashIcon size={20} weight="bold" className="ph-faint" aria-hidden="true" />
              </button>
            }
          />
        ))}
      </ul>
    </section>
  );
}

function TryComputer() {
  const { t } = useI18n();
  const [checking, setChecking] = useState(false);
  return (
    <div className="ph-account-group ph-account-note" role="alert">
      <p>{t("computer.unavailable.help")}</p>
      <button
        type="button"
        className="ph-bt"
        disabled={checking}
        onClick={() => {
          feel("tap");
          setChecking(true);
          void checkComputer().finally(() => setChecking(false));
        }}
      >
        <ArrowClockwiseIcon size={18} weight="bold" aria-hidden="true" />
        {t("computer.tryNow")}
      </button>
    </div>
  );
}

function NewVersion() {
  const { t } = useI18n();
  const { outdated, busy, update, dismiss } = useComputerUpdate();
  if (!outdated) return null;
  return (
    <div className="ph-account-group ph-account-note" role="status">
      <h3 className="ph-item-title">{t("computer.update.title")}</h3>
      <p>{t("computer.update.help")}</p>
      <div className="ph-pair">
        <button type="button" className="ph-bt wide" onClick={dismiss}>
          {t("computer.update.dismiss")}
        </button>
        <button
          type="button"
          className="ph-bt go wide"
          disabled={busy}
          onClick={() => {
            feel("tap");
            update();
          }}
        >
          {t("computer.update.action")}
        </button>
      </div>
    </div>
  );
}

export function AccountSheet({
  name,
  personId,
  onClose,
}: {
  name: string;
  personId: string | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const computer = useComputerStatus();
  return (
    <Sheet
      title={name}
      sub={
        <span className="ph-strip-line">
          <span className={computer === "ready" ? "ph-dot on" : "ph-dot need"} aria-hidden="true" />
          {t(computer === "ready" ? "phoneScreens.account.computerOn" : `computer.${computer}.title`)}
        </span>
      }
      lead={<CompanyPersonAvatar orgId={personId} name={name} className="ph-av ph-av-big" />}
      onClose={onClose}
    >
      {computer === "unavailable" ? <TryComputer /> : null}
      <AccountPlaces />
      <AccountPinned />
      <NewVersion />
      <DesktopUpdateCard collapsed={false} />
      <Link className="ph-account-group ph-item" to="/settings" draggable={false} onClick={() => feel("tap")}>
        <GearSixIcon size={24} weight="fill" aria-hidden="true" />
        <span className="ph-grow ph-item-title">{t("nav.settings")}</span>
        <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
      </Link>
    </Sheet>
  );
}
