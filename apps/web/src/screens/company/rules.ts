import type { CompanyAudience, CompanyGroup, CompanyLimitSubject, CompanySpendLimit } from "@polen/shared";

const subjectOrder: Record<CompanyLimitSubject["kind"], number> = { default: 0, group: 1, person: 2 };

export function sortLimits(limits: CompanySpendLimit[]): CompanySpendLimit[] {
  return [...limits].sort(
    (a, b) => subjectOrder[a.subject.kind] - subjectOrder[b.subject.kind] || (a.name ?? "").localeCompare(b.name ?? ""),
  );
}

export function withEveryGroup(limits: CompanySpendLimit[], groups: CompanyGroup[]): CompanySpendLimit[] {
  const limited = new Set(limits.flatMap((limit) => (limit.subject.kind === "group" ? [limit.subject.id] : [])));
  const unlimited = groups
    .filter((group) => !limited.has(group.id))
    .map((group): CompanySpendLimit => ({
      subject: { kind: "group", id: group.id },
      name: group.name,
      perPersonMicros: null,
      totalMicros: null,
      monthSpendMicros: group.monthSpendMicros,
    }));
  return [...limits, ...unlimited];
}

export function hasLimit(limit: CompanySpendLimit): boolean {
  return limit.perPersonMicros !== null || limit.totalMicros !== null;
}

export function toggleAudience(audience: CompanyAudience, groupId: string | null): CompanyAudience {
  if (groupId === null) return audience.everyone ? { everyone: false, groupIds: [] } : { everyone: true };
  if (audience.everyone) return audience;
  const groupIds = audience.groupIds.includes(groupId)
    ? audience.groupIds.filter((item) => item !== groupId)
    : [...audience.groupIds, groupId];
  return { everyone: false, groupIds };
}
