import { createReactInlineContentSpec, type SuggestionMenuProps } from "@blocknote/react";
import { UserCircleDashedIcon } from "@phosphor-icons/react";
import type { DriveMentionablePerson, DrivePrincipalSummary } from "@polen/shared";
import { DrivePersonAvatar } from "../../../../components/company-person-avatar.tsx";
import { PersonAvatar } from "../../../../components/person-avatar.tsx";
import { useI18n } from "../../../../lib/i18n.tsx";
import { driveApi, useDriveStatus } from "../../../drive/api.ts";
import { rankCandidates } from "./mention-rank.ts";

function MentionChip({ personId, name, variant }: { personId: string; name: string; variant: string }) {
  const status = useDriveStatus();
  const me = status.data?.state === "ready" && status.data.person.id === personId;
  if (variant === "person") {
    return (
      <span className="document-person" data-person={personId}>
        <DrivePersonAvatar personId={personId} name={name} className="av s" />
        <span>{name}</span>
      </span>
    );
  }
  return (
    <span className={`document-mention${me ? " me" : ""}`} data-person={personId}>
      @{name}
    </span>
  );
}

export const mentionInlineSpec = createReactInlineContentSpec(
  {
    type: "mention",
    propSchema: { personId: { default: "" }, name: { default: "" }, variant: { default: "" } },
    content: "none",
  },
  {
    render: ({ inlineContent }) => (
      <MentionChip
        personId={inlineContent.props.personId}
        name={inlineContent.props.name}
        variant={inlineContent.props.variant}
      />
    ),
  },
);

export type MentionCandidate = {
  personId: string;
  name: string;
  email: string | null;
  picture: DriveMentionablePerson["picture"];
  reachable: boolean | null;
};

const maxCandidates = 8;

export async function mentionCandidates(
  query: string,
  itemId: string | null,
  selfId: string | null = null,
): Promise<MentionCandidate[]> {
  const wanted = query.trim();
  const [reachable, directory] = await Promise.all([
    itemId
      ? driveApi.mentionable(itemId, wanted).then(
          (answer) => answer.people,
          () => [] as DriveMentionablePerson[],
        )
      : Promise.resolve([] as DriveMentionablePerson[]),
    wanted
      ? driveApi.directory(wanted).then(
          (answer) => answer.results,
          () => [] as DrivePrincipalSummary[],
        )
      : Promise.resolve([] as DrivePrincipalSummary[]),
  ]);
  const candidates: MentionCandidate[] = reachable.map((person) => ({
    personId: person.id,
    name: person.name ?? person.email,
    email: person.email,
    picture: person.picture,
    reachable: itemId ? true : null,
  }));
  const known = new Set(candidates.map((candidate) => candidate.personId));
  for (const result of directory) {
    if (result.principal.kind !== "person" || result.agent || known.has(result.principal.id)) continue;
    known.add(result.principal.id);
    candidates.push({
      personId: result.principal.id,
      name: result.name,
      email: result.email,
      picture: result.picture,
      reachable: itemId ? result.principal.id === selfId : null,
    });
  }
  return rankCandidates(candidates, wanted).slice(0, maxCandidates);
}

export function MentionMenu({
  items,
  selectedIndex,
  loadingState,
  onItemClick,
}: SuggestionMenuProps<MentionCandidate>) {
  const { t } = useI18n();
  if (items.length === 0) {
    if (loadingState !== "loaded") return null;
    return (
      <div className="document-mention-menu" role="status">
        <div className="document-mention-none">
          <UserCircleDashedIcon size={18} />
          <span>{t("work.document.mention.none")}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="document-mention-menu" role="listbox" aria-label={t("work.document.mention.list")}>
      {items.map((person, index) => (
        <div
          key={person.personId}
          role="option"
          aria-selected={index === selectedIndex}
          className={`document-mention-option${index === selectedIndex ? " on" : ""}${
            person.reachable === false ? " off" : ""
          }`}
          onMouseDown={(event) => {
            event.preventDefault();
            onItemClick?.(person);
          }}
        >
          <PersonAvatar seed={person.personId} name={person.name} picture={person.picture} className="av s" />
          <span className="document-mention-text">
            <span>{person.name}</span>
            {person.reachable === false ? (
              <span className="document-mention-sub">{t("work.document.mention.noAccess")}</span>
            ) : null}
          </span>
        </div>
      ))}
    </div>
  );
}
