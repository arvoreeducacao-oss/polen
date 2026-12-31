import {
  CircleNotchIcon,
  LockSimpleIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  UsersThreeIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { useSearchParams } from "react-router";
import type { CompanyPersonAccess, CompanyPersonRow, CompanyRole } from "@polen/shared";
import { SelectMenu } from "../../components/select-menu.tsx";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { CompanyPersonAvatar } from "../../components/company-person-avatar.tsx";
import { companyApi, type PeopleFilter } from "./api.ts";
import { displayName, nearLimitPercent } from "./format.ts";
import { GroupNameDialog, GroupsTable } from "./groups.tsx";
import { useMoney } from "./money.ts";
import { PersonPicker } from "./person-picker.tsx";
import { useCompanyMe, useGroups, usePeople } from "./queries.ts";
import { SetupGuide } from "./setup-guide.tsx";
import { Dialog, RowMenu } from "./ui.tsx";
import "./company.css";

function RoleTag({ person }: { person: CompanyPersonRow }) {
  const { t } = useI18n();
  if (person.access === "removed") return <span className="tag bad">{t("company.people.removed")}</span>;
  return (
    <span className="co-role">
      <span className={`tag${person.role === "admin" ? " plan" : ""}`}>
        {t(person.role === "admin" ? "company.role.admin" : "company.role.member")}
      </span>
      {person.fixedAdmin ? (
        <span className="co-fixed" title={t("company.people.fixedAdmin")}>
          <LockSimpleIcon size={13} aria-label={t("company.people.fixedAdmin")} />
        </span>
      ) : null}
    </span>
  );
}

function ManagerDialog({ person, onClose }: { person: CompanyPersonRow; onClose: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [picked, setPicked] = useState<CompanyPersonRow | null>(null);
  const name = displayName(person);
  const save = useMutation({
    mutationFn: (managerId: string | null) => companyApi.setManager(person.id, managerId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["company", "people"] });
      void client.invalidateQueries({ queryKey: ["company", "events"] });
      onClose();
    },
  });
  const refused = save.error instanceof ApiError && save.error.code === "invalid";
  return (
    <Dialog labelledBy={`manager-${person.id}`} onClose={onClose}>
      <h2 className="h2" id={`manager-${person.id}`}>
        {t("company.people.managerTitle", { name })}
      </h2>
      <p className="sub2">
        {person.manager
          ? t("company.people.managerNow", { name: person.manager.name ?? "" })
          : t("company.people.managerNowNone")}
      </p>
      <form
        className="co-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (picked && !save.isPending) save.mutate(picked.id);
        }}
      >
        <div className="co-label">
          <span className="lbl">{t("company.people.colManager")}</span>
          <PersonPicker value={picked} onChange={setPicked} exclude={person.id} />
          <span className="help">{t("company.people.managerHelp")}</span>
        </div>
        {save.isError ? (
          <div className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {refused ? t("company.people.managerRefused") : t("prefs.saveFailed")}
          </div>
        ) : null}
        <div className="dialog-actions">
          {person.manager ? (
            <button type="button" className="btn" disabled={save.isPending} onClick={() => save.mutate(null)}>
              {t("company.people.noManager")}
            </button>
          ) : null}
          <span className="sp" />
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={save.isPending || !picked}>
            {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {t("common.save")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

type Failure = { code: string; action: "role" | "access" };

function PersonMenu({
  person,
  self,
  onFailure,
}: {
  person: CompanyPersonRow;
  self: boolean;
  onFailure: (failure: Failure | null) => void;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const refresh = () => void client.invalidateQueries({ queryKey: ["company", "people"] });
  const failed = (action: Failure["action"]) => (error: unknown) =>
    onFailure({ code: error instanceof ApiError ? error.code : "unknown", action });
  const change = useMutation({
    mutationFn: (role: CompanyRole) => companyApi.setRole(person.id, role),
    onMutate: () => onFailure(null),
    onError: failed("role"),
    onSettled: refresh,
  });
  const access = useMutation({
    mutationFn: (next: CompanyPersonAccess) => companyApi.setAccess(person.id, next),
    onMutate: () => onFailure(null),
    onError: failed("access"),
    onSettled: () => {
      refresh();
      void client.invalidateQueries({ queryKey: ["company", "events"] });
      void client.invalidateQueries({ queryKey: ["company", "devices"] });
    },
  });
  const [confirming, setConfirming] = useState(false);
  const [choosingManager, setChoosingManager] = useState(false);
  const next: CompanyRole = person.role === "admin" ? "member" : "admin";
  const removed = person.access === "removed";
  const name = displayName(person);
  const managerAction = {
    label: t(person.manager ? "company.people.changeManager" : "company.people.setManager"),
    onSelect: () => setChoosingManager(true),
  };
  return (
    <>
      <RowMenu
        label={t("company.people.moreFor", { name })}
        busy={change.isPending || access.isPending}
        actions={
          person.fixedAdmin
            ? [managerAction]
            : [
                {
                  label: t(next === "admin" ? "company.people.makeAdmin" : "company.people.makeMember"),
                  disabled: removed,
                  onSelect: () => change.mutate(next),
                },
                managerAction,
                removed
                  ? { label: t("company.people.restoreAccess"), onSelect: () => access.mutate("active") }
                  : {
                      label: t("company.people.removeAccess"),
                      danger: true,
                      disabled: self,
                      title: self ? t("company.people.ownAccess") : undefined,
                      onSelect: () => setConfirming(true),
                    },
              ]
        }
      />
      {choosingManager ? <ManagerDialog person={person} onClose={() => setChoosingManager(false)} /> : null}
      {confirming ? (
        <Dialog labelledBy={`remove-access-${person.id}`} onClose={() => setConfirming(false)}>
          <h2 className="h2" id={`remove-access-${person.id}`}>
            {t("company.people.removeAccessTitle", { name })}
          </h2>
          <p className="sub2">{t("company.people.removeAccessHelp", { name })}</p>
          <div className="dialog-actions">
            <span className="sp" />
            <button type="button" className="btn" onClick={() => setConfirming(false)}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className="btn co-danger"
              onClick={() => {
                setConfirming(false);
                access.mutate("removed");
              }}
            >
              {t("company.people.removeAccess")}
            </button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

function failureText(failure: Failure, company: string, t: ReturnType<typeof useI18n>["t"]): string {
  if (failure.code === "last_admin") return t("company.people.lastAdmin", { company });
  if (failure.code === "own_access") return t("company.people.ownAccess");
  if (failure.code === "fixed_admin") return t("company.people.fixedAdmin");
  if (failure.code === "unavailable") return t("company.people.accessUnavailable");
  return t(failure.action === "access" ? "company.people.accessFailed" : "company.people.roleFailed");
}

function PersonRow({
  person,
  warnAt,
  self,
  onFailure,
}: {
  person: CompanyPersonRow;
  warnAt: number;
  self: boolean;
  onFailure: (failure: Failure | null) => void;
}) {
  const { t, relativeTime } = useI18n();
  const money = useMoney();
  const percent = nearLimitPercent(person.limitShare, warnAt);
  const off = person.access === "removed";
  const name = displayName(person);
  return (
    <div className="co-row people-grid" role="row">
      <div className={`co-who${off ? " off" : ""}`} role="cell">
        <CompanyPersonAvatar orgId={person.id} name={name} className="av co-av" />
        <div className="co-two">
          {name}
          {person.name ? <span>{person.email}</span> : null}
        </div>
      </div>
      <span className="muted co-ellipsis" role="cell">
        {person.groups.map((group) => group.name).join(", ")}
      </span>
      <span className={`co-ellipsis ${person.manager ? "muted" : "faint"}`} role="cell">
        {person.manager ? (person.manager.name ?? "") : t("company.people.noManager")}
      </span>
      <span role="cell">
        <RoleTag person={person} />
      </span>
      <span className="num co-end" role="cell">
        {percent !== null ? <span className="tag warn">{percent}%</span> : null}
        {money(person.monthSpendMicros)}
      </span>
      <span role="cell" className={person.lastActiveAt ? "muted" : "faint"}>
        {person.lastActiveAt ? relativeTime(person.lastActiveAt) : t("company.people.notYet")}
      </span>
      <PersonMenu person={person} self={self} onFailure={onFailure} />
    </div>
  );
}

function TableSkeleton({ grid, columns }: { grid: string; columns: number }) {
  const { t } = useI18n();
  return (
    <div className="card co-table" role="status">
      <span className="sr-only">{t("common.loading")}</span>
      {["62%", "48%", "70%", "54%", "66%"].map((width, row) => (
        <div key={row} className={`co-row ${grid}`} aria-hidden="true">
          <div className="co-who">
            <span className="av co-av skeleton" />
            <span className="skeleton" style={{ width }} />
          </div>
          {Array.from({ length: columns - 1 }, (_, column) => (
            <span key={column} className="skeleton" style={{ width: column === 0 ? "70%" : 44 }} />
          ))}
        </div>
      ))}
    </div>
  );
}

function PeopleTable({
  filter,
  company,
  warnAt,
  selfId,
}: {
  filter: PeopleFilter;
  company: string;
  warnAt: number;
  selfId: string | null;
}) {
  const { t } = useI18n();
  const people = usePeople(filter);
  const [failure, setFailure] = useState<Failure | null>(null);
  if (people.isLoading) return <TableSkeleton grid="people-grid" columns={6} />;
  if (people.error || !people.data) return <ErrorState error={people.error} onRetry={() => void people.refetch()} />;
  const rows = people.data.people;
  if (rows.length === 0)
    return filter.query ? (
      <EmptyState
        icon={<MagnifyingGlassIcon size={24} />}
        title={t("company.people.noMatch", { query: filter.query })}
      />
    ) : (
      <EmptyState icon={<UsersThreeIcon size={24} />} title={t("company.people.emptyTitle")}>
        <p className="sub2">{t("company.people.emptyHelp", { company })}</p>
      </EmptyState>
    );
  return (
    <>
      {failure ? (
        <div className="notice error" role="alert">
          <WarningCircleIcon size={18} />
          <div className="nt">{failureText(failure, company, t)}</div>
        </div>
      ) : null}
      <div className="card co-table" role="table">
        <div className="co-row co-head people-grid" role="row">
          <span role="columnheader">{t("company.people.colPerson")}</span>
          <span role="columnheader">{t("company.people.colGroups")}</span>
          <span role="columnheader">{t("company.people.colManager")}</span>
          <span role="columnheader">{t("company.people.colRole")}</span>
          <span role="columnheader" className="co-end">
            {t("company.people.colSpend")}
          </span>
          <span role="columnheader">{t("company.people.colActive")}</span>
          <span role="columnheader" />
        </div>
        {rows.map((person) => (
          <PersonRow
            key={person.id}
            person={person}
            warnAt={warnAt}
            self={person.id === selfId}
            onFailure={setFailure}
          />
        ))}
      </div>
    </>
  );
}

export function PeopleScreen() {
  const { t, number } = useI18n();
  const me = useCompanyMe();
  const groups = useGroups();
  const everyone = usePeople({});
  const [params, setParams] = useSearchParams();
  const tab = params.get("view") === "groups" ? "groups" : "people";
  const setTab = (next: "people" | "groups") =>
    setParams(next === "groups" ? { view: "groups" } : {}, { replace: true });
  const [creating, setCreating] = useState(false);
  const [text, setText] = useState("");
  const [groupId, setGroupId] = useState("");
  const [role, setRole] = useState<CompanyRole | "">("");
  const search = useDeferredValue(text.trim());
  const filter: PeopleFilter = {
    ...(search ? { query: search } : {}),
    ...(groupId ? { groupId } : {}),
    ...(role ? { role } : {}),
  };
  const company = me.data?.company.name ?? "";
  const warnAt = me.data?.limit.warnAtPercent ?? 80;

  return (
    <SettingsPage
      width="wide"
      title={t("company.people.title")}
      help={<p>{t("company.people.footer", { company })}</p>}
      actions={
        tab === "groups" ? (
          <button className="btn p sm" onClick={() => setCreating(true)}>
            <PlusIcon size={14} />
            {t("company.groups.new")}
          </button>
        ) : null
      }
    >
      <div className="co-page">
        <SetupGuide />
        <div className="co-toolbar">
          <div className="seg" role="tablist">
            <button
              role="tab"
              aria-selected={tab === "people"}
              className={tab === "people" ? "on" : ""}
              onClick={() => setTab("people")}
            >
              {t("company.people.tabPeople")}
              {everyone.data ? <b className="co-count">{number(everyone.data.total)}</b> : null}
            </button>
            <button
              role="tab"
              aria-selected={tab === "groups"}
              className={tab === "groups" ? "on" : ""}
              onClick={() => setTab("groups")}
            >
              {t("company.people.tabGroups")}
              {groups.data ? <b className="co-count">{number(groups.data.length)}</b> : null}
            </button>
          </div>
          {tab === "people" ? (
            <>
              <label className="field co-search">
                <MagnifyingGlassIcon size={15} className="faint" />
                <input
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder={t("company.people.search")}
                  aria-label={t("company.people.search")}
                />
              </label>
              <SelectMenu
                className="field co-filter"
                label={t("company.people.allGroups")}
                value={groupId}
                groups={[
                  {
                    options: [
                      { value: "", label: t("company.people.allGroups") },
                      ...(groups.data ?? []).map((group) => ({ value: group.id, label: group.name })),
                    ],
                  },
                ]}
                onChange={setGroupId}
              />
              <SelectMenu<CompanyRole | "">
                className="field co-filter"
                label={t("company.people.anyRole")}
                value={role}
                groups={[
                  {
                    options: [
                      { value: "", label: t("company.people.anyRole") },
                      { value: "admin", label: t("company.role.admin") },
                      { value: "member", label: t("company.role.member") },
                    ],
                  },
                ]}
                onChange={setRole}
              />
            </>
          ) : null}
        </div>
        {tab === "people" ? (
          <PeopleTable filter={filter} company={company} warnAt={warnAt} selfId={me.data?.person.id ?? null} />
        ) : groups.isLoading ? (
          <TableSkeleton grid="groups-grid" columns={3} />
        ) : groups.error || !groups.data ? (
          <ErrorState error={groups.error} onRetry={() => void groups.refetch()} />
        ) : (
          <GroupsTable groups={groups.data} onCreate={() => setCreating(true)} />
        )}
      </div>
      {creating ? <GroupNameDialog onClose={() => setCreating(false)} /> : null}
    </SettingsPage>
  );
}
