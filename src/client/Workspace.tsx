import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { choices, reportData, reportQuery, type Choice, type ReportQuery } from "../shared/contracts.ts";
import { api, message, post } from "./api.ts";
import { Results, type Snapshot } from "./Results.tsx";
import { SearchSelect } from "./SearchSelect.tsx";

const presets = ["User Story", "Product Backlog Item", "Bug", "Feature"] as const;
const blank = z.literal("");
const draftSchema = z.object({
  project: reportQuery.shape.project.or(blank), repository: reportQuery.shape.repository.or(blank),
  branch: reportQuery.shape.branch.or(blank), startDate: reportQuery.shape.startDate.or(blank), endDate: reportQuery.shape.endDate.or(blank),
  selected: z.array(z.enum(presets)), custom: z.string(),
});
type FilterDraft = z.infer<typeof draftSchema>;
const defaults: FilterDraft = { project: "", repository: "", branch: "", startDate: "", endDate: "", selected: ["User Story"], custom: "" };

function readFilters(key: string) {
  try {
    const raw = localStorage.getItem(key);
    return { filters: raw === null ? defaults : draftSchema.parse(JSON.parse(raw)), warning: "" };
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof z.ZodError) {
      return { filters: defaults, warning: "Saved filters could not be read. Select them again or use Clear filters." };
    }
    if (error instanceof DOMException) return { filters: defaults, warning: "Browser storage is unavailable. You can still use the report." };
    throw error;
  }
}

function useChoices(path: string | null, id: string) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ path: string; attempt: number; items: Choice[]; error: string }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api(path, choices, { signal: controller.signal }).then(
      (items) => { if (!controller.signal.aborted) setState({ path, attempt, items, error: "" }); },
      (err: unknown) => { if (!controller.signal.aborted) setState({ path, attempt, items: [], error: message(err) }); },
    );
    return () => controller.abort();
  }, [path, attempt]);
  const current = state?.path === path && state?.attempt === attempt ? state : undefined;
  const selection = current?.items.find((item) => item.id === id);
  return { items: current?.items ?? [], error: current?.error, loading: Boolean(path && !current), retry: () => setAttempt((a) => a + 1),
    selection, missing: Boolean(id && current && !current.error && !selection) };
}
function Select({ label, onChange, list, available }: {
  label: string; onChange: (id: string) => void; list: ReturnType<typeof useChoices>; available: boolean;
}) {
  return <div><SearchSelect label={label} required value={list.selection?.id ?? ""} onChange={onChange}
    disabled={!available || list.loading || !list.items.length}
    options={list.selection ? [...list.items, { id: "", name: "Clear selection" }] : list.items}
    placeholder={list.loading ? "Loading..." : available && !list.error && !list.items.length ? "None available" : `Select or search ${label.toLowerCase()}`} />
    {list.error && <div role="alert" className="notice error">{list.error} <button type="button" className="text-button" onClick={list.retry}>Retry {label.toLowerCase()}</button></div>}</div>;
}
function EmptyOutput({ busy, onCancel }: { busy: boolean; onCancel: () => void }) {
  return <section className="panel preview" aria-label="Report output">
    <div className="panel-top"><span className="eyebrow">Report output</span><span className="pill">{busy ? "In progress" : "Awaiting query"}</span></div>
    <div className="empty" role="status">{busy ? <><progress aria-label="Generating report" /><h2>Generating report</h2>
      <p>Reading completed PRs and their linked work items. Large repositories may take longer.</p>
      <button className="secondary" onClick={onCancel}>Cancel report</button></> : <>
      <svg className="empty-icon" width="50" height="50" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <rect x="7" y="9" width="34" height="30" rx="4" /><path d="M7 18h34M17 18v21m6-14h12m-12 7h8" /></svg>
      <h2>No report generated</h2><p>Select a repository, target branch, and UTC date range. Your linked work items will appear here.</p></>}</div>
  </section>;
}
export function Workspace({ org }: { org: string }) {
  const storageKey = `release-history:report-filters:v1:${org}`;
  const [{ filters, warning }, setDraft] = useState(() => readFilters(storageKey));
  const { project, repository, branch, startDate, endDate, selected, custom } = filters;
  const [result, setResult] = useState<Snapshot>(), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const projects = useChoices("/api/projects", project);
  const repos = useChoices(projects.selection ? `/api/repositories?project=${encodeURIComponent(project)}` : null, repository);
  const branches = useChoices(repos.selection ? `/api/branches?project=${encodeURIComponent(project)}&repository=${encodeURIComponent(repository)}` : null, branch);
  const missing = projects.missing ? "project" : repos.missing ? "repository" : branches.missing ? "target branch" : "";
  const types = [...new Set([...selected, ...custom.split(",").map((s) => s.trim()).filter(Boolean)])];
  const validDates = !startDate || !endDate || startDate <= endDate;
  function invalidate() { setResult(undefined); setError(""); }
  function changeFilters(patch: Partial<FilterDraft> | null) {
    const next = patch === null ? defaults : { ...filters, ...patch };
    let warning = "";
    try {
      if (patch === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify(next));
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      warning = patch === null ? "Filters reset here, but the saved copy could not be removed." : "These filters are applied, but your browser could not save them.";
    }
    setDraft({ filters: next, warning });
    invalidate();
  }
  async function generate(e: FormEvent) {
    e.preventDefault();
    if (!projects.selection || !repos.selection || !branches.selection || !startDate || !endDate || !validDates || !types.length || busy) return;
    const query: ReportQuery = { project, repository, branch, startDate, endDate, types };
    const job = new AbortController();
    active.current = job; invalidate(); setBusy(true);
    try {
      const data = await api("/api/report", reportData, post(query, job.signal));
      if (!job.signal.aborted) setResult({ data, query, org,
        projectName: projects.selection.name, repoName: repos.selection.name });
    } catch (err) { if (!job.signal.aborted) setError(message(err)); }
    finally { if (active.current === job) { active.current = null; setBusy(false); } }
  }
  return <div className="workspace">
    <section className="panel" aria-labelledby="filters-heading">
      <div className="panel-top"><span className="eyebrow">Query setup</span><span className="pill">UTC</span></div>
      <h2 id="filters-heading">Report filters</h2>
      {warning && <p className="notice warning" role="status">{warning}</p>}
      {missing && <p className="notice warning" role="status">Your saved {missing} is no longer available. Select another {missing}.</p>}
      <form onSubmit={generate}><fieldset className="form-stack unstyled" disabled={busy}>
        <Select label="Project" list={projects} available onChange={(id) => changeFilters({ project: id, repository: "", branch: "" })} />
        <Select label="Repository" list={repos} available={!!projects.selection} onChange={(id) => changeFilters({ repository: id, branch: "" })} />
        <Select label="Target branch" list={branches} available={!!repos.selection} onChange={(id) => changeFilters({ branch: id })} />
        <div className="date-pair"><label>Start date (UTC)<input type="date" required value={startDate} onChange={(e) => changeFilters({ startDate: e.target.value })} /></label>
          <label>End date (UTC)<input type="date" required min={startDate || undefined} value={endDate} onChange={(e) => changeFilters({ endDate: e.target.value })} /></label></div>
        {!validDates && <p className="field-error" role="alert">End date must be on or after the start date.</p>}
        <fieldset className="type-picker"><legend>Include work item types</legend>
          <div className="checks">{presets.map((type) => <label key={type}><input type="checkbox" checked={selected.includes(type)}
            onChange={(e) => changeFilters({ selected: e.target.checked ? [...selected, type] : selected.filter((t) => t !== type) })} />{type}</label>)}</div>
          <details><summary>Custom types</summary><label>Other types (comma-separated)<input value={custom} onChange={(e) => changeFilters({ custom: e.target.value })} /></label></details>
          {!types.length && <p className="field-error">Select or enter at least one work item type.</p>}</fieldset>
        <div className="actions"><button className="primary" disabled={!branches.selection || !startDate || !endDate || !validDates || !types.length}>Generate report</button>
          <button type="button" className="text-button" onClick={() => changeFilters(null)}>Clear filters</button></div>
      </fieldset></form>
    </section>
    <div className="output">{error && <div role="alert" className="notice error">{error}</div>}
      {result ? <Results snapshot={result} /> : <EmptyOutput busy={busy} onCancel={() => active.current?.abort()} />}</div>
  </div>;
}
