import { useMemo, useState } from "react";
import type { Report, ReportQuery, Story } from "../shared/contracts.ts";
import { authors, columns, sortValue, storyCsv, utcStamp, type SortKey } from "./table.ts";
import { SearchSelect } from "./SearchSelect.tsx";

export type Snapshot = { data: Report; query: ReportQuery; org: string; projectName: string; repoName: string };
const filterKeys = ["type", "state", "assignee", "author"] as const;
type FilterKey = typeof filterKeys[number];
const labels = { type: "Work item type", state: "State", assignee: "Assignee", author: "PR author" };
const emptyFilters = { type: "", state: "", assignee: "", author: "" };
const values = (row: Story, key: FilterKey) => key === "author" ? authors(row) : [key === "assignee" ? row.assignee ?? "Unassigned" : row[key]];

function Link({ href, children }: { href: string; children: React.ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}
function Cell({ row, id }: { row: Story; id: SortKey }) {
  switch (id) {
    case "id": return <Link href={row.url}>#{row.id}</Link>;
    case "type": return <span className="badge">{row.type}</span>;
    case "assignee": return row.assignee ?? "Unassigned";
    case "prs": return <span className="link-list">{row.prs.map((pr) => <Link key={pr.id} href={pr.url}>#{pr.id}</Link>)}</span>;
    case "url": return <Link href={row.url}>Open item</Link>;
    case "latest": return <time dateTime={row.latest}>{utcStamp(row.latest)}</time>;
    default: return sortValue(row, id);
  }
}
export function Results({ snapshot }: { snapshot: Snapshot }) {
  const { data, query, org, projectName, repoName } = snapshot;
  const [filters, setFilters] = useState(emptyFilters);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "latest", dir: -1 });
  const options = useMemo(() => new Map(filterKeys.map((key) => {
    const names = [...new Set(data.rows.flatMap((r) => values(r, key)))].filter(Boolean).sort();
    return [key, [{ id: "", name: "All" }, ...names.map((name) => ({ id: name, name }))]];
  })), [data]);
  const visible = useMemo(() => data.rows.filter((row) =>
    filterKeys.every((key) => !filters[key] || values(row, key).includes(filters[key]))).sort((a, b) => {
    const x = sortValue(a, sort.key), y = sortValue(b, sort.key);
    return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir || a.id - b.id;
  }), [data, filters, sort]);
  function download() {
    const url = URL.createObjectURL(new Blob([storyCsv(visible)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = `merged-stories_${query.startDate}_${query.endDate}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section className="panel results" aria-labelledby="results-heading">
    <div className="panel-top"><span className="eyebrow">Report output</span><span className="pill">UTC</span></div>
    <h2 id="results-heading">Report summary</h2>
    <p className="context">{org} / {projectName} / {repoName} / <strong>{query.branch.slice(11)}</strong><br />
      {query.startDate} through {query.endDate} (UTC)</p>
    <dl className="metrics">
      <div><dt>Completed PRs</dt><dd>{data.completedCount}</dd></div>
      <div><dt>{query.types.length === 1 && query.types[0]?.toLowerCase() === "user story" ? "Unique user stories" : "Unique work items"}</dt><dd>{data.rows.length}</dd></div>
      <div><dt>PRs without matches</dt><dd>{data.withoutMatches.length}</dd></div>
    </dl>
    {data.withoutMatches.length > 0 && <details className="warning"><summary>{data.withoutMatches.length} of {data.completedCount} completed PRs had no qualifying work item.</summary>
      <p>These PRs had no links or were linked only to other work item types.</p>
      <div className="link-list">{data.withoutMatches.map((pr) => <Link key={pr.id} href={pr.url}>#{pr.id}</Link>)}</div></details>}
    {data.rows.length === 0 ? <div className="empty small"><h3>{data.completedCount ? "No qualifying work items" : "No matching pull requests"}</h3>
      <p>{data.completedCount ? "Review the selected work item types and PR links." : "No PRs were completed into this branch in the selected UTC date range."}</p></div> : <>
      <div className="table-heading"><div><h3>Linked work items</h3><p>State and assignee are current, not historical.</p></div>
        <button type="button" className="secondary" onClick={download} disabled={!visible.length}>Export CSV</button></div>
      <div className="table-filters">{filterKeys.map((key) => <SearchSelect key={key} label={labels[key]}
        options={options.get(key) ?? []} value={filters[key]} placeholder="All" onChange={(id) => setFilters({ ...filters, [key]: id })} />)}</div>
      <div className="table-meta"><span aria-live="polite">{visible.length} of {data.rows.length} work items shown</span>
        {Object.values(filters).some(Boolean) && <button className="text-button" onClick={() => setFilters(emptyFilters)}>Reset table filters</button>}</div>
      {visible.length > 0 ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable work item table">
        <table><caption className="sr-only">Work items linked to completed pull requests</caption><thead><tr>{columns.map(([key, title]) =>
          <th key={key} scope="col" aria-sort={sort.key === key ? sort.dir === 1 ? "ascending" : "descending" : undefined}>
            <button onClick={() => setSort({ key, dir: sort.key === key && sort.dir === 1 ? -1 : 1 })}>
              {title}<span aria-hidden="true">{sort.key === key ? sort.dir === 1 ? " ↑" : " ↓" : " ↕"}</span></button></th>)}</tr></thead>
          <tbody>{visible.map((row) => <tr key={row.id}>{columns.map(([key]) =>
            <td key={key} className={key === "title" ? "story-title" : undefined}><Cell row={row} id={key} /></td>)}</tr>)}</tbody></table>
      </div> : <p className="empty small">No work items match the table filters.</p>}
    </>}
  </section>;
}
