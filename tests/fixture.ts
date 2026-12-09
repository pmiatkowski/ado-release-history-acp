import type { ReportQuery } from "../src/shared/contracts.ts";

export const project = "75a528f0-7791-4918-90d8-29d279ab962a";
export const secondProject = "528de32a-25a8-4860-b805-c9b4e6827e75";
export const repository = "775382ef-55dc-47d8-a883-ffad2dd73411";
export const query: ReportQuery = { project, repository, branch: "refs/heads/main", startDate: "2024-10-01", endDate: "2024-10-02", types: ["User Story"] };
export const testPat = "fixture-only-not-a-personal-access-token";
export const title = '=Plan, "scope"\nfollow-up';
export function pull(id: number, completed = "2024-10-01T10:00:00Z", author = "Avery") {
  return { pullRequestId: id, status: "completed", targetRefName: "refs/heads/main", creationDate: "2024-09-10T00:00:00Z",
    closedDate: completed, createdBy: { displayName: author } };
}
export function item(id: number, type = "User Story", name = `Item ${id}`, state = "Done", assignee: string | null = null) {
  return { id, fields: { "System.Title": name, "System.WorkItemType": type, "System.State": state, "System.TeamProject": "Platform",
    "System.AssignedTo": assignee ? { displayName: assignee } : null } };
}
const defaultPrs = [pull(1), pull(2, "2024-10-02T18:24:00Z", "Morgan"), pull(3), pull(4)];
const defaultLinks: Record<number, number[]> = { 1: [101, 102, 101], 2: [101], 3: [103], 4: [] };
const defaultItems = [item(101, "User Story", title, "Done", "Riley"), item(102, "User Story", "Release notes", "Active"), item(103, "Bug")];
export function ok(values: unknown[], token?: string) {
  return Response.json({ count: values.length, value: values }, { headers: token ? { "x-ms-continuationtoken": token } : {} });
}
export function fixture(options: {
  prs?: ReturnType<typeof pull>[]; links?: Record<number, number[]>; items?: ReturnType<typeof item>[];
  pageCap?: number; intercept?: (url: URL, init: RequestInit) => Response | undefined;
} = {}) {
  const prs = options.prs ?? defaultPrs, links = options.links ?? defaultLinks;
  const items = new Map((options.items ?? defaultItems).map((w) => [w.id, w]));
  const urls: URL[] = [], batches: number[][] = [], linkRequests: number[] = [];
  const fetcher: typeof fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    urls.push(url);
    const overridden = options.intercept?.(url, init);
    if (overridden) return overridden;
    if (url.origin !== "https://dev.azure.com" || !url.pathname.startsWith("/demo/") || init.redirect !== "manual") {
      return new Response(null, { status: 400 });
    }
    if (new Headers(init.headers).get("authorization") !== `Basic ${Buffer.from(`:${testPat}`).toString("base64")}`) {
      return new Response("Fixture sign-in failure", { status: 401 });
    }
    const token = url.searchParams.get("continuationToken");
    if (url.pathname.endsWith("/_apis/projects")) return token ? ok([{ id: secondProject, name: "Other project" }]) : ok([{ id: project, name: "Platform" }], "1");
    if (url.pathname.endsWith("/_apis/git/repositories")) return ok([{ id: repository, name: "Web" }]);
    if (url.pathname.endsWith("/refs")) return token ? ok([{ name: "refs/heads/main" }]) :
      ok([{ name: "refs/heads/release/v1" }, { name: "refs/tags/not-a-branch" }], "next-refs");
    if (url.pathname.endsWith("/pullrequests")) {
      const skip = Number(url.searchParams.get("$skip"));
      return ok(prs.slice(skip, skip + Math.min(Number(url.searchParams.get("$top")), options.pageCap ?? 100)));
    }
    const refMatch = /\/pullRequests\/(\d+)\/workitems$/.exec(url.pathname);
    if (refMatch) {
      const id = Number(refMatch[1]); linkRequests.push(id);
      return ok((links[id] ?? []).map((i) => ({ id: String(i) })));
    }
    if (url.pathname.endsWith("/workitemsbatch")) {
      const { ids }: { ids: number[] } = JSON.parse(String(init.body));
      batches.push(ids);
      return ok(ids.flatMap((id) => items.has(id) ? [items.get(id)] : []));
    }
    return new Response(null, { status: 404 });
  };
  return { fetcher, urls, batches, linkRequests };
}
