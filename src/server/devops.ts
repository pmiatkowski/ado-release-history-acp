import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type { Choice, PrLink, ReportQuery } from "../shared/contracts.ts";

export class AppError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function organizationName(input: string): string {
  const value = input.trim();
  const match = /^(?:https:\/\/dev\.azure\.com\/)?([a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?)\/?$/i.exec(value);
  if (!match?.[1]) throw new AppError(400, "Enter an organization name or https://dev.azure.com/organization.");
  return match[1].toLowerCase();
}

const named = z.object({ id: z.uuid(), name: z.string() });
const ref = z.object({ name: z.string() });
const pr = z.object({
  pullRequestId: z.number().int().positive(), status: z.string(), targetRefName: z.string(),
  closedDate: z.string().nullable().optional(),
  createdBy: z.object({ displayName: z.string() }),
});
const itemRef = z.object({ id: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().positive()) });
const workItem = z.object({
  id: z.number().int().positive(),
  fields: z.object({
    "System.Title": z.string(), "System.WorkItemType": z.string(), "System.State": z.string(),
    "System.TeamProject": z.string(),
    "System.AssignedTo": z.union([z.object({ displayName: z.string() }), z.string()]).nullish(),
  }),
});
export type WorkItem = z.infer<typeof workItem>;
type Options = { params?: Record<string, string>; body?: unknown };
const invalidData = () => new AppError(502, "Azure DevOps returned unexpected data. The report could not be completed.");

function retryDelay(header: string | null, attempt: number): number {
  if (!header) return 300 * 2 ** attempt;
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.max(ms, 0) : 300 * 2 ** attempt;
}

function upstreamError(status: number, projects: boolean): AppError {
  if (status === 401 || status === 203 || (status >= 300 && status < 400)) {
    return new AppError(401, "Azure DevOps did not accept the PAT. It may be invalid or expired; reconnect with a valid read-only PAT.");
  }
  if (status === 403) return new AppError(403, projects
    ? "Project listing was denied. Check project access and Project and Team (Read) permission for this PAT."
    : "Access denied. Check resource access and the PAT's Code (Read) and Work Items (Read) permissions.");
  if (status === 404) return new AppError(404, "The selected Azure DevOps resource was not found or is not visible to this PAT.");
  if (status === 429) return new AppError(429, "Azure DevOps is rate limiting requests. Please retry later.");
  if (status >= 500) return new AppError(503, "Azure DevOps is temporarily unavailable. Please retry later.");
  return new AppError(502, "Azure DevOps rejected the lookup. Check the selection and access to all linked work items.");
}

export class DevOps {
  readonly base: string;
  readonly #authorization: string;
  readonly #fetch: typeof fetch;
  constructor(organization: string, pat: string, fetcher: typeof fetch = fetch) {
    this.base = `https://dev.azure.com/${organizationName(organization)}`;
    this.#authorization = `Basic ${Buffer.from(`:${pat}`).toString("base64")}`;
    this.#fetch = fetcher;
  }

  async #page<S extends z.ZodType>(path: string, shape: S, signal: AbortSignal, options: Options = {}) {
    const url = new URL(`${this.base}/${path}`);
    for (const [k, v] of Object.entries(options.params ?? {})) url.searchParams.set(k, v);
    url.searchParams.set("api-version", "7.1");
    const envelope = z.object({ value: z.array(shape) });
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      let response: Response;
      try {
        response = await this.#fetch(url, {
          method: options.body === undefined ? "GET" : "POST", redirect: "manual",
          headers: { Authorization: this.#authorization, Accept: "application/json", "Content-Type": "application/json" },
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
          signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
        });
      } catch {
        signal.throwIfAborted();
        if (attempt < 2) { await sleep(retryDelay(null, attempt), undefined, { signal }); continue; }
        throw new AppError(503, "Could not reach Azure DevOps. Check the connection and retry.");
      }
      if (!response.ok || response.status === 203) {
        await response.body?.cancel();
        const delay = retryDelay(response.headers.get("retry-after"), attempt);
        if ([429, 500, 502, 503, 504].includes(response.status) && attempt < 2 && delay <= 30_000) {
          await sleep(delay, undefined, { signal });
          continue;
        }
        throw upstreamError(response.status, path === "_apis/projects");
      }
      if (response.headers.get("content-type")?.includes("text/html")) {
        await response.body?.cancel();
        throw upstreamError(401, false);
      }
      let payload: unknown;
      try { payload = await response.json(); } catch { signal.throwIfAborted(); throw invalidData(); }
      const parsed = envelope.safeParse(payload);
      if (!parsed.success) throw invalidData();
      return { values: parsed.data.value, next: response.headers.get("x-ms-continuationtoken") };
    }
  }

  async #all<S extends z.ZodType>(path: string, shape: S, signal: AbortSignal, params: Record<string, string>) {
    const values: z.output<S>[] = [];
    const seen = new Set<string>();
    let token: string | null = null;
    do {
      const page: { values: z.output<S>[]; next: string | null } =
        await this.#page(path, shape, signal, { params: token ? { ...params, continuationToken: token } : params });
      values.push(...page.values);
      token = page.next;
      if (token && seen.has(token)) throw invalidData();
      if (token) seen.add(token);
    } while (token);
    return values;
  }

  projects(signal: AbortSignal): Promise<Choice[]> {
    return this.#all("_apis/projects", named, signal, { $top: "100" });
  }
  async repositories(project: string, signal: AbortSignal): Promise<Choice[]> {
    return (await this.#page(`${project}/_apis/git/repositories`, named, signal)).values;
  }
  async branches(project: string, repository: string, signal: AbortSignal): Promise<Choice[]> {
    const refs = await this.#all(`${project}/_apis/git/repositories/${repository}/refs`, ref, signal, { filter: "heads/", $top: "500" });
    return refs.filter((r) => r.name.startsWith("refs/heads/")).map(({ name }) => ({ id: name, name: name.slice("refs/heads/".length) }));
  }
  async completedPRs(query: ReportQuery, signal: AbortSignal): Promise<PrLink[]> {
    const start = Date.parse(`${query.startDate}T00:00:00Z`);
    const end = Math.min(Date.parse(`${query.endDate}T00:00:00Z`) + 86_400_000, Date.now() + 1);
    if (end <= start) return [];
    const params = {
      "searchCriteria.status": "completed", "searchCriteria.targetRefName": query.branch,
      "searchCriteria.queryTimeRangeType": "closed",
      // Widen the lower bound by a millisecond: the service describes minTime as "after".
      "searchCriteria.minTime": new Date(start - 1).toISOString(), "searchCriteria.maxTime": new Date(end).toISOString(),
      $top: "100",
    };
    const seen = new Set<number>();
    const result: PrLink[] = [];
    for (let skip = 0; ; ) {
      const { values } = await this.#page(`${query.project}/_apis/git/repositories/${query.repository}/pullrequests`, pr, signal, {
        params: { ...params, $skip: String(skip) },
      });
      if (!values.length) return result;
      const before = seen.size;
      for (const value of values) {
        const id = value.pullRequestId;
        if (seen.has(id)) continue;
        seen.add(id);
        if (value.status !== "completed" || value.targetRefName !== query.branch) continue;
        const closed = Date.parse(value.closedDate ?? "");
        if (!Number.isFinite(closed)) throw invalidData();
        if (closed < start || closed >= end) continue;
        result.push({ id, author: value.createdBy.displayName, completed: new Date(closed).toISOString(),
          url: `${this.base}/${query.project}/_git/${query.repository}/pullrequest/${id}` });
      }
      if (before === seen.size) throw invalidData();
      skip += values.length;
    }
  }
  async links(query: ReportQuery, id: number, signal: AbortSignal): Promise<number[]> {
    const { values } = await this.#page(`${query.project}/_apis/git/repositories/${query.repository}/pullRequests/${id}/workitems`, itemRef, signal);
    return [...new Set(values.map((item) => item.id))];
  }
  async workItems(ids: number[], signal: AbortSignal): Promise<WorkItem[]> {
    const { values } = await this.#page("_apis/wit/workitemsbatch", workItem, signal, { body: {
      ids, errorPolicy: "Fail",
      fields: ["System.Title", "System.WorkItemType", "System.State", "System.AssignedTo", "System.TeamProject"],
    } });
    const found = new Set(values.map((item) => item.id));
    if (ids.some((id) => !found.has(id))) {
      throw new AppError(502, "Some linked work items could not be read. Check work item permissions and retry; no partial report was produced.");
    }
    return values;
  }
}
