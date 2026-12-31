import type { CompanyAudience } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";

type GroupName = { id: string; name: string };

type AudienceWords = { everyone: string; nobody: string };

export function audienceLabel(
  audience: CompanyAudience,
  groups: GroupName[] | undefined,
  words: AudienceWords,
): string {
  if (audience.everyone) return words.everyone;
  if (audience.groupIds.length === 0) return words.nobody;
  return audience.groupIds.map((groupId) => groups?.find((group) => group.id === groupId)?.name ?? groupId).join(", ");
}

export function AudiencePicker({
  value,
  groups,
  onChange,
}: {
  value: CompanyAudience;
  groups: GroupName[];
  onChange: (value: CompanyAudience) => void;
}) {
  const { t } = useI18n();
  const picked = value.everyone ? [] : value.groupIds;
  const toggle = (groupId: string) => {
    const next = picked.includes(groupId) ? picked.filter((item) => item !== groupId) : [...picked, groupId];
    onChange({ everyone: false, groupIds: next });
  };
  return (
    <div className="co-audience">
      <div className="co-options" role="radiogroup">
        <label className={`co-option${value.everyone ? " on" : ""}`}>
          <input type="radio" name="audience" checked={value.everyone} onChange={() => onChange({ everyone: true })} />
          {t("company.audience.everyone")}
        </label>
        <label className={`co-option${value.everyone ? "" : " on"}`}>
          <input
            type="radio"
            name="audience"
            checked={!value.everyone}
            disabled={groups.length === 0}
            onChange={() => onChange({ everyone: false, groupIds: picked })}
          />
          {t("company.audience.groups")}
        </label>
      </div>
      {value.everyone ? null : (
        <div className="co-group-picks">
          {groups.map((group) => (
            <label key={group.id} className={`chip${picked.includes(group.id) ? " s" : ""}`}>
              <input type="checkbox" checked={picked.includes(group.id)} onChange={() => toggle(group.id)} />
              {group.name}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function audienceIsValid(audience: CompanyAudience): boolean {
  return audience.everyone || audience.groupIds.length > 0;
}
