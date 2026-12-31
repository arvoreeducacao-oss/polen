import type { RowGroup } from "./table-view.ts";

export const groupHeaderSpace = 40;

export type GroupedLayout = {
  order: number[];
  hidden: number[];
  leads: { row: number; gap: number }[];
  trailingGap: number;
};

export function groupedLayout(headerRows: number, groups: readonly RowGroup[]): GroupedLayout {
  const order = Array.from({ length: headerRows }, (_, row) => row);
  const hidden: number[] = [];
  const leads: { row: number; gap: number }[] = [];
  let pending = 0;
  for (const group of groups) {
    pending += groupHeaderSpace;
    if (group.collapsed || group.shown.length === 0) {
      hidden.push(...group.shown);
      continue;
    }
    const [first] = group.shown;
    if (first !== undefined) leads.push({ row: first, gap: pending });
    pending = 0;
    order.push(...group.shown);
  }
  return { order, hidden, leads, trailingGap: pending };
}

export function groupedTableStyle(table: string, widths: readonly number[], layout: GroupedLayout): string {
  const body = `${table} > tbody`;
  const row = (index: number) => `${body} > tr:nth-child(${index + 1})`;
  const total = widths.reduce((sum, width) => sum + width, 0);
  const rules = [
    `${table}{display:block;width:${total}px;min-width:0}`,
    `${table} > colgroup{display:none}`,
    `${body}{display:flex;flex-direction:column;padding-bottom:${layout.trailingGap}px}`,
    `${body} > tr{display:grid;grid-template-columns:${widths.map((width) => `${width}px`).join(" ")}}`,
    `${body} > tr > *{border-width:0 1px 1px 0}`,
    `${body} > tr > :first-child{border-left-width:1px}`,
    `${row(0)} > *{border-top-width:1px}`,
    ...layout.order.map((index, position) => `${row(index)}{order:${position}}`),
  ];
  if (layout.hidden.length) rules.push(`${layout.hidden.map(row).join(",")}{display:none}`);
  for (const lead of layout.leads) {
    rules.push(`${row(lead.row)}{margin-top:${lead.gap}px}`, `${row(lead.row)} > *{border-top-width:1px}`);
  }
  return rules.join("");
}

export function groupHeaderTops(start: number, groups: readonly RowGroup[], bottomOf: (row: number) => number | null) {
  let cursor = start;
  return groups.map((group) => {
    const top = cursor;
    cursor += groupHeaderSpace;
    if (!group.collapsed) {
      const last = group.shown.at(-1);
      const bottom = last === undefined ? null : bottomOf(last);
      if (bottom !== null) cursor = bottom;
    }
    return { key: group.key, top };
  });
}
