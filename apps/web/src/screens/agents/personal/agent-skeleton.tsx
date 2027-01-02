import { PlusIcon } from "@phosphor-icons/react";
import { PlugIcon, SidebarSimpleIcon, StackIcon } from "../../../components/icons.tsx";
import { RastroSeal } from "../../../components/rastro.tsx";
import { ComposerSkeleton, LoadingNote, SkeletonText, ThreadSkeleton } from "../../../components/states.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import "./personal-agent.css";

const subjectRows = [
  { title: 132, line: 96 },
  { title: 112, line: 120 },
  { title: 148, line: 84 },
];

export function SubjectsColumnSkeleton({ allActive }: { allActive: boolean }) {
  const { t } = useI18n();
  return (
    <nav className="pa-subjects" aria-hidden="true">
      <div className="pa-subjects-head">
        <RastroSeal size={34} radius={999} />
        <div className="pa-subjects-name">
          {t("personalAgent.home")}
          <span>
            <SkeletonText width={120} />
          </span>
        </div>
        <span className="pa-icon-link pa-settings-link">
          <PlugIcon size={18} weight="bold" />
        </span>
      </div>
      <div className="pa-subjects-scroll">
        <span className={`pa-ci${allActive ? " on" : ""}`}>
          <span className="pa-ci-icon">
            <StackIcon size={15} weight="bold" />
          </span>
          <span className="pa-ci-text">
            <span className="pa-ci-title">{t("personalAgent.all")}</span>
            <span className="pa-ci-line">{t("personalAgent.allHint")}</span>
          </span>
        </span>
        <div className="pa-group">
          <SkeletonText width={72} />
        </div>
        {subjectRows.map((row, index) => (
          <span key={index} className="pa-ci">
            <span className="pa-ci-icon skeleton-fill" />
            <span className="pa-ci-text">
              <span className="pa-ci-title">
                <SkeletonText width={row.title} />
              </span>
              <span className="pa-ci-line">
                <SkeletonText width={row.line} />
              </span>
            </span>
          </span>
        ))}
        <span className="pa-new">
          <PlusIcon size={16} weight="bold" />
          {t("personalAgent.newSubject")}
        </span>
      </div>
    </nav>
  );
}

export function AgentChatSkeleton({ title, placeholder }: { title: string | null; placeholder: string }) {
  return (
    <section className="pa-chat">
      <LoadingNote />
      <div className="top b pa-top" aria-hidden="true">
        <div className="pa-top-text">
          <span className="pa-top-title">{title ?? <SkeletonText width={180} />}</span>
          <span className="pa-top-line plain">
            <SkeletonText width={150} />
          </span>
        </div>
        <span className="sp" />
        <span className="ib">
          <SidebarSimpleIcon size={18} weight="bold" mirrored />
        </span>
      </div>
      <div className="scroll pa-scroll">
        <ThreadSkeleton className="pa-thread" />
      </div>
      <div className="col composer-dock pa-dock">
        <ComposerSkeleton placeholder={placeholder} tools={false} picker={false} />
      </div>
    </section>
  );
}

export function WorkPanelSkeleton() {
  const { t } = useI18n();
  return (
    <aside className="pa-side" aria-hidden="true">
      <div className="pa-label">
        <span className="pa-live" />
        {t("personalAgent.now.title")}
      </div>
      <div className="pa-now idle">
        <div className="pa-now-detail">
          <SkeletonText width="86%" />
        </div>
        <div className="pa-now-actions">
          <span className="btn sm skeleton-fill">{t("personalAgent.now.checkNow")}</span>
        </div>
      </div>
      <div className="pa-label">{t("personalAgent.next.title")}</div>
      <div className="pa-box">
        {[120, 96].map((width, index) => (
          <div key={index} className="pa-box-row pa-next">
            <span className="pa-next-at">
              <SkeletonText width={64} />
            </span>
            <span>
              <SkeletonText width={width} />
            </span>
          </div>
        ))}
      </div>
    </aside>
  );
}

export function SubjectPanelSkeleton() {
  const { t } = useI18n();
  return (
    <aside className="pa-side" aria-hidden="true">
      <div className="pa-label">{t("personalAgent.panel.sources")}</div>
      <div className="pa-box">
        {[140, 112].map((width, index) => (
          <div key={index} className="pa-box-row pa-source">
            <span className="pa-source-tile skeleton-fill" />
            <span className="pa-source-text">
              <SkeletonText width={width} />
              <span className="pa-next-sub">
                <SkeletonText width={72} />
              </span>
            </span>
          </div>
        ))}
      </div>
      <div className="pa-side-foot">
        <span className="btn sm g skeleton-fill">{t("personalAgent.panel.markDone")}</span>
      </div>
    </aside>
  );
}

export const agentPanelKey = "polen.agent.panel";

export function readAgentPanel(): boolean {
  try {
    return window.localStorage.getItem(agentPanelKey) !== "closed";
  } catch {
    return true;
  }
}

export function PersonalAgentSkeleton({
  mode,
  panelOpen = readAgentPanel(),
}: {
  mode: "all" | "subject" | "theme" | "list";
  panelOpen?: boolean;
}) {
  const { t } = useI18n();
  const inside = mode === "subject" || mode === "theme";
  return (
    <main className="main pa" data-mode={mode} data-panel={panelOpen ? "open" : "closed"}>
      <SubjectsColumnSkeleton allActive={!inside} />
      <AgentChatSkeleton
        title={inside ? null : t("personalAgent.all")}
        placeholder={inside ? "" : t("personalAgent.composer.all")}
      />
      {panelOpen ? inside ? <SubjectPanelSkeleton /> : <WorkPanelSkeleton /> : null}
    </main>
  );
}
