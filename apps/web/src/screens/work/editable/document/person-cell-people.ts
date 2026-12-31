import type { DocumentInline } from "@polen/shared";

export type CellPerson = { personId: string; name: string };

export function cellPeople(content: DocumentInline[]): CellPerson[] {
  const seen = new Set<string>();
  return content.flatMap((inline) => {
    if (inline.type !== "mention" || seen.has(inline.props.personId)) return [];
    seen.add(inline.props.personId);
    return [{ personId: inline.props.personId, name: inline.props.name }];
  });
}

export function toggledPerson(content: DocumentInline[], person: CellPerson): DocumentInline[] {
  const people = cellPeople(content);
  const next = people.some((known) => known.personId === person.personId)
    ? people.filter((known) => known.personId !== person.personId)
    : [...people, person];
  return next.map((known) => ({
    type: "mention",
    props: { personId: known.personId, name: known.name, variant: "person" },
  }));
}
