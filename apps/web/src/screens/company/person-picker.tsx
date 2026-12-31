import { XIcon } from "@phosphor-icons/react";
import { useDeferredValue, useState } from "react";
import type { CompanyPersonRow } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { displayName } from "./format.ts";
import { usePeople } from "./queries.ts";

export function PersonPicker({
  value,
  onChange,
  exclude,
}: {
  value: CompanyPersonRow | null;
  onChange: (person: CompanyPersonRow | null) => void;
  exclude?: string;
}) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const search = useDeferredValue(text.trim());
  const people = usePeople(search ? { query: search } : {});
  if (value)
    return (
      <span className="field co-picked">
        <span className="co-two">
          {displayName(value)}
          {value.name ? <span>{value.email}</span> : null}
        </span>
        <button
          type="button"
          className="ib"
          aria-label={t("company.limits.changePerson")}
          onClick={() => onChange(null)}
        >
          <XIcon size={14} />
        </button>
      </span>
    );
  const found = search
    ? (people.data?.people ?? []).filter((person) => person.access === "active" && person.id !== exclude).slice(0, 5)
    : [];
  return (
    <>
      <input
        className="field"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={t("company.limits.findPerson")}
        aria-label={t("company.limits.findPerson")}
      />
      {search ? (
        <span className="co-suggest">
          {found.length === 0 && !people.isLoading ? (
            <span className="faint co-small">{t("company.people.noMatch", { query: search })}</span>
          ) : null}
          {found.map((person) => (
            <button key={person.id} type="button" className="menu-row" onClick={() => onChange(person)}>
              <span className="co-two">
                {displayName(person)}
                <span>{person.email}</span>
              </span>
            </button>
          ))}
        </span>
      ) : null}
    </>
  );
}
