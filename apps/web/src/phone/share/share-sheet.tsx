import {
  BuildingsIcon,
  CheckIcon,
  LinkIcon,
  LockSimpleIcon,
  UserPlusIcon,
  UsersThreeIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useRef, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router";
import type { DriveAccessEntry, DriveAccessList, DriveItem, DrivePrincipalSummary, DriveRole } from "@polen/shared";
import { PersonAvatar } from "../../components/person-avatar.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveStatus } from "../../screens/drive/api.ts";
import { PrincipalAvatar } from "../../screens/drive/share-dialog.tsx";
import {
  entryDetail,
  optionDetail,
  principalKey,
  roleChoices,
  roleLabel,
  rolesFor,
  shareLabel,
  useSharing,
  type Sharing,
} from "../../screens/drive/sharing.ts";
import { folderPath } from "../drive/paths.ts";
import { FolderIcon } from "../../components/icons.tsx";
import type { ItemMenuEntry } from "../item-menu.tsx";
import { MenuRow } from "../menu-row.tsx";
import { PageFailure } from "../page-parts.tsx";
import { ChoiceRow } from "../rows.tsx";
import { Sheet } from "../sheet.tsx";
import { PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import "./share.css";

async function felt(work: Promise<boolean>, good: "pick" | "done"): Promise<boolean> {
  const worked = await work;
  feel(worked ? good : "wrong");
  return worked;
}

function AddField({ sharing, box }: { sharing: Sharing; box: RefObject<HTMLInputElement | null> }) {
  const { t } = useI18n();
  const { picked, query } = sharing;
  const label = t("phoneScreens.share.add");
  return (
    <>
      <label className="ph-find ph-page-find">
        <UserPlusIcon size={20} weight="bold" aria-hidden="true" />
        <input
          ref={box}
          type="search"
          autoComplete="off"
          autoCorrect="off"
          enterKeyHint="search"
          aria-label={label}
          placeholder={label}
          value={query}
          onChange={(event) => sharing.setQuery(event.target.value)}
        />
      </label>
      {picked.length > 0 ? (
        <div className="ph-chips-all">
          {picked.map((entry) => (
            <button
              key={principalKey(entry)}
              type="button"
              className="ph-chip"
              aria-label={t("drive.share.unpick", { name: entry.name })}
              disabled={sharing.busy}
              onClick={() => {
                feel("tap");
                sharing.unpick(entry);
              }}
            >
              <span className="ph-cut">{entry.name}</span>
              <XIcon size={14} weight="bold" aria-hidden="true" />
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}

function Found({ sharing, onPick }: { sharing: Sharing; onPick: (option: DrivePrincipalSummary) => void }) {
  const words = useI18n();
  const { t } = words;
  const { results, searching, options, typed } = sharing;
  if (results.isError)
    return <PageFailure text={t("phoneScreens.share.peopleFailed")} onRetry={() => void results.refetch()} />;
  if (searching) return <PhoneListSkeleton label={t("drive.share.searching")} count={3} />;
  if (options.length === 0) return <p className="ph-page-note">{t("drive.share.noMatch", { query: typed })}</p>;
  return (
    <div role="group" aria-label={t("phoneScreens.share.add")}>
      {options.map((option) => {
        const detail = optionDetail(option, words);
        return (
          <button
            key={principalKey(option)}
            type="button"
            className="ph-item"
            onClick={() => {
              feel("pick");
              onPick(option);
            }}
          >
            <PrincipalAvatar summary={option} />
            <span className="ph-grow">
              <span className="ph-item-title ph-cut">{option.name}</span>
              {detail ? <span className="ph-item-line ph-cut">{detail}</span> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function RoleToGive({ item, sharing }: { item: DriveItem; sharing: Sharing }) {
  const { t } = useI18n();
  return (
    <div role="radiogroup" aria-label={t("drive.share.newRole")} className="ph-share-roles">
      <p className="ph-page-group">{t("drive.share.newRole")}</p>
      {rolesFor(item).map((role) => (
        <ChoiceRow
          key={role}
          label={t(roleLabel[role])}
          chosen={sharing.role === role}
          disabled={sharing.busy}
          onPick={() => sharing.setRole(role)}
        />
      ))}
    </div>
  );
}

function Requests({ sharing }: { sharing: Sharing }) {
  const { t } = useI18n();
  const requests = sharing.list?.requests ?? [];
  if (requests.length === 0) return null;
  return (
    <div role="group" aria-label={t("drive.share.requests")}>
      <p className="ph-page-group">{t("drive.share.requests")}</p>
      {requests.map((request) => (
        <div key={request.person.id} className="ph-share-request">
          <div className="ph-item">
            <PersonAvatar seed={request.person.id} name={request.person.name} picture={request.person.picture} />
            <span className="ph-grow">
              <span className="ph-item-title ph-cut">{request.person.name}</span>
              <span className="ph-item-line ph-two">{t("drive.share.asks", { role: t(roleLabel[request.role]) })}</span>
            </span>
          </div>
          <div className="ph-pair">
            <button
              type="button"
              className="ph-bt wide"
              disabled={sharing.busy}
              onClick={() => void felt(sharing.answer(request, false), "done")}
            >
              {t("drive.share.dismiss")}
            </button>
            <button
              type="button"
              className="ph-bt wide"
              disabled={sharing.busy}
              onClick={() => void felt(sharing.answer(request, true), "done")}
            >
              {t("drive.share.give")}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function OwnerRow({ owner }: { owner: DriveAccessList["owner"] }) {
  const { t } = useI18n();
  const status = useDriveStatus();
  const meId = status.data?.state === "ready" ? status.data.person.id : null;
  if (!owner)
    return (
      <MenuRow
        lead={
          <span className="ph-tile" aria-hidden="true">
            <UsersThreeIcon size={20} weight="fill" />
          </span>
        }
        label={t("drive.owner.company")}
        line={t("drive.share.teamFolderHelp")}
        menu=""
        entries={[]}
      />
    );
  const name = owner.name ?? owner.email;
  return (
    <MenuRow
      lead={<PersonAvatar seed={owner.id} name={name} picture={owner.picture} />}
      label={name}
      line={owner.id === meId ? t("drive.owner.you") : owner.email}
      value={t("drive.access.owner")}
      menu=""
      entries={[]}
    />
  );
}

function useFolderEntry(onLeave: () => void): (folder: { id: string }) => ItemMenuEntry[] {
  const { t } = useI18n();
  const navigate = useNavigate();
  return ({ id }) => [
    {
      id: "folder",
      icon: FolderIcon,
      label: t("phoneScreens.share.openFolder"),
      onSelect: () => {
        flushSync(onLeave);
        void navigate(folderPath(id));
      },
    },
  ];
}

function AccessRows({ item, sharing, onLeave }: { item: DriveItem; sharing: Sharing; onLeave: () => void }) {
  const words = useI18n();
  const { t } = words;
  const folderEntry = useFolderEntry(onLeave);
  const { list, canShare, busy } = sharing;
  if (!list) return null;

  const change = (entry: DriveAccessEntry, role: DriveRole | null) => {
    if (role === entry.role) return;
    void felt(sharing.change(entry, role), role ? "pick" : "done");
  };
  const entriesOf = (entry: DriveAccessEntry): ItemMenuEntry[] => {
    if (entry.inheritedFrom) return folderEntry(entry.inheritedFrom);
    if (!canShare) return [];
    return [
      ...roleChoices(item, entry.role).map((role) => ({
        id: role,
        label: t(roleLabel[role]),
        chosen: role === entry.role,
        onSelect: () => change(entry, role),
      })),
      {
        id: "remove",
        label: t("drive.share.remove"),
        danger: true,
        apart: true,
        onSelect: () => change(entry, null),
      },
    ];
  };
  return (
    <div role="group" aria-label={t("drive.share.withAccess")}>
      <p className="ph-page-group">{t("drive.share.withAccess")}</p>
      <OwnerRow owner={list.owner} />
      {list.entries.map((entry) => {
        const from = entry.inheritedFrom;
        const line = [entryDetail(entry, words), from ? `${t("drive.share.fromFolder")} ${from.title}` : null];
        return (
          <MenuRow
            key={principalKey(entry)}
            lead={<PrincipalAvatar summary={entry} />}
            label={entry.name}
            line={line.filter(Boolean).join(" · ")}
            value={t(roleLabel[entry.role])}
            menu={t("drive.share.roleOf", { name: entry.name })}
            note={from ? t("drive.share.inheritedHelp") : undefined}
            entries={entriesOf(entry)}
            disabled={busy}
          />
        );
      })}
    </div>
  );
}

function GeneralRows({ item, sharing, onLeave }: { item: DriveItem; sharing: Sharing; onLeave: () => void }) {
  const { t, plural } = useI18n();
  const folderEntry = useFolderEntry(onLeave);
  const { list, canShare, busy } = sharing;
  if (!list) return null;
  const company = list.company ?? null;
  const from = company?.inheritedFrom ?? null;
  const editable = canShare && !from;

  const scope = (open: boolean) => ({
    id: open ? "company" : "restricted",
    label: t(open ? "drive.share.company" : "drive.share.restricted"),
    chosen: open === (company !== null),
    onSelect: () => {
      if (open === (company !== null)) return;
      void felt(sharing.changeCompany(open ? "viewer" : null), "pick");
    },
  });
  const line = company
    ? [
        plural("phoneScreens.share.companyLine", company.people),
        from ? `${t("drive.share.fromFolder")} ${from.title}` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : t("phoneScreens.share.restrictedLine");
  return (
    <div role="group" aria-label={t("drive.share.general")}>
      <p className="ph-page-group">{t("drive.share.general")}</p>
      <MenuRow
        lead={
          <span className="ph-tile" aria-hidden="true">
            {company ? <BuildingsIcon size={20} weight="fill" /> : <LockSimpleIcon size={20} weight="fill" />}
          </span>
        }
        label={t(company ? "drive.share.company" : "drive.share.restricted")}
        line={line}
        value={company && !editable ? t(roleLabel[company.role]) : null}
        menu={t("drive.share.general")}
        note={from ? t("drive.share.inheritedHelp") : undefined}
        entries={from ? folderEntry(from) : editable ? [scope(false), scope(true)] : []}
        disabled={busy}
      />
      {company && editable ? (
        <MenuRow
          label={t("drive.share.companyRole")}
          value={t(roleLabel[company.role])}
          menu={t("drive.share.companyRole")}
          entries={roleChoices(item, company.role).map((role) => ({
            id: role,
            label: t(roleLabel[role]),
            chosen: role === company.role,
            onSelect: () => {
              if (role !== company.role) void felt(sharing.changeCompany(role), "pick");
            },
          }))}
          disabled={busy}
        />
      ) : null}
    </div>
  );
}

export function ShareRows({ item, sharing, onLeave }: { item: DriveItem; sharing: Sharing; onLeave: () => void }) {
  const { t } = useI18n();
  const box = useRef<HTMLInputElement>(null);
  const { access, list, canShare, typed, picked, failure } = sharing;
  if (access.isError) return <PageFailure text={t("drive.share.loadFailed")} onRetry={() => void access.refetch()} />;
  if (!list) return <PhoneListSkeleton label={t("common.loading")} count={3} />;
  return (
    <div className="ph-share">
      {canShare ? (
        <AddField sharing={sharing} box={box} />
      ) : (
        <p className="ph-page-foot">{t("drive.share.cannotShare")}</p>
      )}
      {failure ? (
        <p className="ph-error" role="alert">
          {t(failure)}
        </p>
      ) : null}
      {typed ? (
        <Found
          sharing={sharing}
          onPick={(option) => {
            sharing.pick(option);
            box.current?.focus();
          }}
        />
      ) : picked.length > 0 ? (
        <RoleToGive item={item} sharing={sharing} />
      ) : (
        <>
          <Requests sharing={sharing} />
          <AccessRows item={item} sharing={sharing} onLeave={onLeave} />
          <GeneralRows item={item} sharing={sharing} onLeave={onLeave} />
        </>
      )}
    </div>
  );
}

function ShareFoot({ sharing, onDone }: { sharing: Sharing; onDone: () => void }) {
  const words = useI18n();
  const { t } = words;
  const { picked, busy, copied } = sharing;
  if (picked.length > 0)
    return (
      <div className="ph-pair ph-share-foot">
        <button
          type="button"
          className="ph-bt"
          disabled={busy}
          onClick={() => {
            feel("tap");
            sharing.unpickAll();
          }}
        >
          {t("common.cancel")}
        </button>
        <button
          type="button"
          className="ph-bt go wide"
          disabled={busy}
          onClick={() => void felt(sharing.share(), "done")}
        >
          <span className="ph-cut">{shareLabel(picked, words)}</span>
        </button>
      </div>
    );
  return (
    <>
      <p className="ph-share-note" role="status">
        {copied ? t("phoneScreens.drive.linkCopied") : ""}
      </p>
      <div className="ph-pair ph-share-foot">
        <button type="button" className="ph-bt wide" onClick={() => void felt(sharing.copyLink(), "pick")}>
          {copied ? (
            <CheckIcon size={20} weight="bold" aria-hidden="true" />
          ) : (
            <LinkIcon size={20} weight="bold" aria-hidden="true" />
          )}
          {t("drive.share.copyLink")}
        </button>
        <button
          type="button"
          className="ph-bt go wide"
          onClick={() => {
            feel("done");
            onDone();
          }}
        >
          {t("drive.share.done")}
        </button>
      </div>
    </>
  );
}

export function ShareSheet({ item, onClose }: { item: DriveItem; onClose: () => void }) {
  const { t } = useI18n();
  const sharing = useSharing(item, true);
  const { typed, picked } = sharing;
  return (
    <Sheet
      title={t("drive.share.button")}
      sub={item.title}
      className="ph-share-sheet"
      keeps={picked.length > 0 || typed !== ""}
      onClose={onClose}
      foot={typed ? undefined : (close) => <ShareFoot sharing={sharing} onDone={close} />}
    >
      <ShareRows item={item} sharing={sharing} onLeave={onClose} />
    </Sheet>
  );
}
