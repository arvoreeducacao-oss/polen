import type { ReactNode } from "react";
import {
  ControlSkeleton,
  type ControlShape,
  ListRowsSkeleton,
  PanelSkeleton,
  SettingRowsSkeleton,
} from "../../components/row-skeletons.tsx";
import { SettingSection } from "../../components/setting-row.tsx";
import { LoadingNote, SkeletonText } from "../../components/states.tsx";
import { useCompanyMe } from "../company/queries.ts";
import { TableSkeleton } from "../company/table-skeleton.tsx";

function HeadingSkeleton({ width, className = "settings-section" }: { width: number; className?: string }) {
  return (
    <div className={`${className} skeleton-row`} aria-hidden="true">
      <div className="h2">
        <SkeletonText width={width} />
      </div>
    </div>
  );
}

export function ConnectorsSkeleton() {
  return (
    <div className="connectors-grid">
      <div style={{ gridArea: "list", minWidth: 0 }}>
        <div className="card list">
          <ListRowsSkeleton rows={4} end="value" />
        </div>
      </div>
      <div style={{ gridArea: "detail", minWidth: 0 }}>
        <PanelSkeleton lines={5} />
      </div>
    </div>
  );
}

export function SecretsSkeleton() {
  return (
    <div className="narrow">
      <div className="card list">
        <ListRowsSkeleton rows={3} iconSize={34} end="button" />
      </div>
    </div>
  );
}

export function SkillsSkeleton() {
  return (
    <div className="skills-grid">
      <div className="skills-column">
        <div className="card list">
          <ListRowsSkeleton rows={5} iconSize={16} end="value" />
        </div>
      </div>
      <PanelSkeleton lines={6} />
    </div>
  );
}

export function MemorySkeleton() {
  return (
    <div className="narrow">
      <SettingSection>
        <SettingRowsSkeleton rows={2} control="switch" />
      </SettingSection>
      <div className="row skeleton-row" style={{ minHeight: 30, marginBottom: 8 }} aria-hidden="true">
        <div className="h2">
          <SkeletonText width={120} />
        </div>
      </div>
      <div className="card list">
        <ListRowsSkeleton rows={4} detail={false} iconSize={16} end="value" />
      </div>
    </div>
  );
}

function TextFieldSkeleton({ height }: { height: number }) {
  return (
    <div className="skeleton-row" aria-hidden="true">
      <div className="lbl">
        <SkeletonText width={180} />
      </div>
      <div className="settings-textarea" style={{ height, minHeight: 0, marginBottom: 5 }}>
        <SkeletonText width="64%" />
      </div>
    </div>
  );
}

export function InstructionsSkeleton() {
  return (
    <div className="narrow" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <LoadingNote />
      <TextFieldSkeleton height={110} />
      <TextFieldSkeleton height={140} />
      <div className="skeleton-row" aria-hidden="true">
        <div className="lbl">
          <SkeletonText width={120} />
        </div>
        <ControlSkeleton shape="choice" />
      </div>
      <div className="skeleton-row" aria-hidden="true">
        <ControlSkeleton shape="button" />
      </div>
    </div>
  );
}

function CompanyAiSkeleton() {
  const me = useCompanyMe();
  if (!me.data) return null;
  return (
    <div className="usage-company">
      <section className="co-company-ai">
        <HeadingSkeleton width={160} className="co-section-head" />
        <TableSkeleton
          grid="co-own-skills"
          columns={1}
          rows={me.data.connections.length + 1}
          lead="logo"
          head={false}
        />
      </section>
    </div>
  );
}

export function AiPageSkeleton() {
  return (
    <>
      <CompanyAiSkeleton />
      <div className="usage-grid">
        <div style={{ gridArea: "list", minWidth: 0 }}>
          <div className="card list">
            <ListRowsSkeleton rows={3} end="value" />
          </div>
        </div>
        <div style={{ gridArea: "side", display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
          <PanelSkeleton lines={3} />
          <PanelSkeleton lines={1} />
        </div>
      </div>
    </>
  );
}

export function DataSkeleton() {
  return (
    <div className="narrow">
      <div className="card set-list">
        <SettingRowsSkeleton rows={5} hint={false} control="value" />
      </div>
    </div>
  );
}

export function SectionsSkeleton({
  sections,
  firstTitled = true,
  control = "switch",
}: {
  sections: number[];
  firstTitled?: boolean;
  control?: ControlShape;
}) {
  return (
    <>
      {sections.map((rows, index) => (
        <section key={index} className="set-section">
          {index > 0 || firstTitled ? <HeadingSkeleton width={150} className="set-section-head" /> : null}
          <div className="card set-list">
            <SettingRowsSkeleton rows={rows} control={control} />
          </div>
        </section>
      ))}
    </>
  );
}

export function SlackSkeleton() {
  return (
    <>
      <PanelSkeleton lines={2} />
      <LoadingNote />
    </>
  );
}

export function TablePageSkeleton({ toolbar = true, children }: { toolbar?: boolean; children: ReactNode }) {
  return (
    <div className="co-page">
      {toolbar ? (
        <div className="co-toolbar skeleton-row" aria-hidden="true">
          <ControlSkeleton shape="choice" />
        </div>
      ) : null}
      {children}
    </div>
  );
}
