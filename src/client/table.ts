import type { Story } from "../shared/contracts.ts";

export const authors = (row: Story) => [...new Set(row.prs.map((pr) => pr.author))].sort();
export const utcStamp = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
export const columns = [
  ["id", "Work item ID"], ["title", "Title"], ["type", "Work item type"], ["state", "State"], ["assignee", "Assigned to"],
  ["count", "PR count"], ["prs", "PR numbers"], ["latest", "Latest PR completion (UTC)"], ["authors", "PR authors"], ["url", "Links"],
] as const;
export type SortKey = typeof columns[number][0];
export function sortValue(row: Story, key: SortKey): string | number {
  switch (key) {
    case "count": return row.prs.length;
    case "prs": return row.prs.map((pr) => pr.id).join(", ");
    case "authors": return authors(row).join(", ");
    case "assignee": return row.assignee ?? "";
    default: return row[key];
  }
}
function csvCell(value: string | number) {
  let text = String(value);
  if (typeof value === "string" && /^(?:\s*[=+\-@]|[\t\r\n])/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
export function storyCsv(rows: Story[]): string {
  const records = [
    [...columns.map(([, title]) => title), "PR links"],
    ...rows.map((row) => [row.id, row.title, row.type, row.state, row.assignee ?? "", row.prs.length,
      row.prs.map((pr) => pr.id).join("; "), utcStamp(row.latest), authors(row).join("; "), row.url, row.prs.map((pr) => pr.url).join("; ")]),
  ];
  return "\uFEFF" + records.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
