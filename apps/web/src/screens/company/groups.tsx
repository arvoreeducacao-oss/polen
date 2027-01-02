import { CircleNotchIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { UsersThreeIcon } from "../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useEffect, useRef, useState } from "react";
import { maxCompanyNameLength, type CompanyGroup } from "@polen/shared";
import { EmptyState } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { companyApi, companyKeys } from "./api.ts";
import { displayName } from "./format.ts";
import { useMoney } from "./money.ts";
import { useGroupMembers, usePeople } from "./queries.ts";
import { Dialog, RowMenu } from "./ui.tsx";
import { CompanyPersonAvatar } from "../../components/company-person-avatar.tsx";

function useRefreshPeople() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: companyKeys.groups });
    void client.invalidateQueries({ queryKey: ["company", "people"] });
  };
}

export function GroupNameDialog({ group, onClose }: { group?: CompanyGroup; onClose: () => void }) {
  const { t } = useI18n();
  const refresh = useRefreshPeople();
  const [name, setName] = useState(group?.name ?? "");
  const input = useRef<HTMLInputElement>(null);
  const save = useMutation({
    mutationFn: () => (group ? companyApi.renameGroup(group.id, name.trim()) : companyApi.createGroup(name.trim())),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const taken = save.error instanceof ApiError && save.error.code === "name_taken";
  const ready = name.trim().length > 0 && name.trim() !== group?.name;

  return (
    <Dialog labelledBy="company-group-title" onClose={onClose}>
      <h2 className="h2" id="company-group-title">
        {group ? t("company.groups.renameTitle", { name: group.name }) : t("company.groups.newTitle")}
      </h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && !save.isPending) save.mutate();
        }}
      >
        <label className="co-label">
          <span className="lbl">{t("company.groups.name")}</span>
          <input
            ref={input}
            className="field"
            value={name}
            maxLength={maxCompanyNameLength}
            placeholder={t("company.groups.namePlaceholder")}
            onChange={(event) => {
              setName(event.target.value);
              save.reset();
            }}
            aria-invalid={taken}
          />
        </label>
        {save.isError ? (
          <p className="co-error" role="alert">
            {t(taken ? "company.groups.nameTaken" : "company.groups.saveFailed")}
          </p>
        ) : null}
        <div className="dialog-actions">
          <span className="sp" />
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={!ready || save.isPending}>
            {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {group ? t("common.save") : t("company.groups.create")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function MembersDialog({ group, onClose }: { group: CompanyGroup; onClose: () => void }) {
  const { t, plural } = useI18n();
  const refresh = useRefreshPeople();
  const client = useQueryClient();
  const members = useGroupMembers(group.id);
  const [text, setText] = useState("");
  const search = useDeferredValue(text.trim());
  const candidates = usePeople(search ? { query: search } : {});
  const change = useMutation({
    mutationFn: (body: { add: string[]; remove: string[] }) => companyApi.changeMembers(group.id, body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: companyKeys.members(group.id) });
      refresh();
    },
  });

  const inside = new Set((members.data ?? []).map((person) => person.id));
  const suggestions = search
    ? (candidates.data?.people ?? [])
        .filter((person) => person.access === "active" && !inside.has(person.id))
        .slice(0, 5)
    : [];

  return (
    <Dialog labelledBy="company-members-title" onClose={onClose}>
      <h2 className="h2" id="company-members-title">
        {t("company.groups.membersTitle", { name: group.name })}
      </h2>
      <p className="sub2 co-dialog-sub">{plural("company.groups.membersCount", group.members)}</p>
      <label className="co-label">
        <input
          className="field"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={t("company.groups.addPerson")}
          aria-label={t("company.groups.addPerson")}
        />
        {search ? (
          <div className="co-suggest">
            {suggestions.length === 0 && !candidates.isLoading ? (
              <span className="faint co-small">{t("company.groups.noOneToAdd")}</span>
            ) : null}
            {suggestions.map((person) => (
              <button
                key={person.id}
                className="menu-row"
                aria-label={t("company.groups.add", { name: displayName(person) })}
                disabled={change.isPending}
                onClick={() => {
                  change.mutate({ add: [person.id], remove: [] });
                  setText("");
                }}
              >
                <PlusIcon size={14} />
                <span className="co-two">
                  {displayName(person)}
                  <span>{person.email}</span>
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </label>
      <div className="co-members">
        {members.isLoading ? (
          <span className="skeleton" style={{ width: "60%", margin: 8 }} />
        ) : (members.data ?? []).length === 0 ? (
          <span className="faint co-small">{t("company.groups.noMembers")}</span>
        ) : (
          (members.data ?? []).map((person) => (
            <div key={person.id} className="co-member">
              <CompanyPersonAvatar orgId={person.id} name={displayName(person)} className="av co-av" />
              <span className="co-two">
                {displayName(person)}
                <span>{person.email}</span>
              </span>
              <button
                className="ib"
                aria-label={t("company.groups.removeMember", { name: displayName(person) })}
                disabled={change.isPending}
                onClick={() => change.mutate({ add: [], remove: [person.id] })}
              >
                <XIcon size={14} />
              </button>
            </div>
          ))
        )}
      </div>
      {change.isError ? (
        <p className="co-error" role="alert">
          {t("company.groups.saveFailed")}
        </p>
      ) : null}
      <div className="dialog-actions">
        <span className="sp" />
        <button className="btn p" onClick={onClose}>
          {t("common.done")}
        </button>
      </div>
    </Dialog>
  );
}

function GroupRow({
  group,
  onRename,
  onMembers,
}: {
  group: CompanyGroup;
  onRename: () => void;
  onMembers: () => void;
}) {
  const { t, number } = useI18n();
  const money = useMoney();
  const refresh = useRefreshPeople();
  const remove = useMutation({ mutationFn: () => companyApi.removeGroup(group.id), onSettled: refresh });
  return (
    <div className="co-row groups-grid" role="row">
      <span className="co-ellipsis" role="cell">
        <button className="co-link co-ellipsis" onClick={onMembers}>
          {group.name}
        </button>
      </span>
      <span className="num co-end" role="cell">
        {number(group.members)}
      </span>
      <span className="num co-end" role="cell">
        {money(group.monthSpendMicros)}
      </span>
      <RowMenu
        label={t("company.groups.moreFor", { name: group.name })}
        busy={remove.isPending}
        actions={[
          { label: t("company.groups.members"), onSelect: onMembers },
          { label: t("company.groups.rename"), onSelect: onRename },
          {
            label: t("company.groups.remove"),
            confirm: t("company.groups.removeConfirm", { name: group.name }),
            danger: true,
            onSelect: () => remove.mutate(),
          },
        ]}
      />
    </div>
  );
}

export function GroupsTable({ groups, onCreate }: { groups: CompanyGroup[]; onCreate: () => void }) {
  const { t } = useI18n();
  const [renaming, setRenaming] = useState<CompanyGroup | null>(null);
  const [editing, setEditing] = useState<CompanyGroup | null>(null);
  const current = editing ? (groups.find((group) => group.id === editing.id) ?? editing) : null;

  if (groups.length === 0)
    return (
      <EmptyState icon={<UsersThreeIcon size={24} />} title={t("company.groups.emptyTitle")}>
        <p className="sub2">{t("company.groups.emptyHelp")}</p>
        <button className="btn p sm" onClick={onCreate}>
          <PlusIcon size={14} />
          {t("company.groups.new")}
        </button>
      </EmptyState>
    );

  return (
    <>
      <div className="card co-table" role="table">
        <div className="co-row co-head groups-grid" role="row">
          <span role="columnheader">{t("company.groups.colGroup")}</span>
          <span role="columnheader" className="co-end">
            {t("company.groups.colMembers")}
          </span>
          <span role="columnheader" className="co-end">
            {t("company.people.colSpend")}
          </span>
          <span role="columnheader" />
        </div>
        {groups.map((group) => (
          <GroupRow
            key={group.id}
            group={group}
            onRename={() => setRenaming(group)}
            onMembers={() => setEditing(group)}
          />
        ))}
      </div>
      {renaming ? <GroupNameDialog group={renaming} onClose={() => setRenaming(null)} /> : null}
      {current ? <MembersDialog group={current} onClose={() => setEditing(null)} /> : null}
    </>
  );
}
