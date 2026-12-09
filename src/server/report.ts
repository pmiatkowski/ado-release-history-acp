import type { PrLink, Report, ReportQuery, Story } from "../shared/contracts.ts";
import { DevOps } from "./devops.ts";

export async function generateReport(api: DevOps, query: ReportQuery, signal: AbortSignal): Promise<Report> {
  const prs = await api.completedPRs(query, signal);
  const byItem = new Map<number, PrLink[]>();
  const workers = new AbortController();
  const workSignal = AbortSignal.any([signal, workers.signal]);
  let next = 0;
  async function getLinks() {
    while (next < prs.length) {
      const pr = prs[next++]!;
      for (const id of await api.links(query, pr.id, workSignal)) {
        const links = byItem.get(id);
        if (links) links.push(pr); else byItem.set(id, [pr]);
      }
    }
  }
  try { await Promise.all(Array.from({ length: Math.min(6, prs.length) }, getLinks)); }
  finally { workers.abort(); }

  const ids = [...byItem.keys()];
  const types = new Set(query.types.map((type) => type.toLowerCase()));
  const matched = new Set<number>();
  const rows: Story[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    for (const { id, fields } of await api.workItems(ids.slice(i, i + 200), signal)) {
      const type = fields["System.WorkItemType"];
      const links = byItem.get(id);
      if (!types.has(type.toLowerCase()) || !links?.length) continue;
      links.sort((a, b) => a.id - b.id);
      let latest = links[0]!.completed;
      for (const link of links) {
        matched.add(link.id);
        if (link.completed > latest) latest = link.completed;
      }
      const assigned = fields["System.AssignedTo"];
      rows.push({ id, type, title: fields["System.Title"], state: fields["System.State"],
        assignee: (typeof assigned === "string" ? assigned : assigned?.displayName) || null,
        url: `${api.base}/${encodeURIComponent(fields["System.TeamProject"])}/_workitems/edit/${id}`,
        prs: links, latest });
    }
  }
  rows.sort((a, b) => b.latest.localeCompare(a.latest) || a.id - b.id);
  return { completedCount: prs.length, withoutMatches: prs.filter((pr) => !matched.has(pr.id)), rows };
}
