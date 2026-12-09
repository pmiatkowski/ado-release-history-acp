import assert from "node:assert/strict";
import test from "node:test";
import { reportData, reportQuery } from "../src/shared/contracts.ts";
import { AppError, DevOps, organizationName } from "../src/server/devops.ts";
import { generateReport } from "../src/server/report.ts";
import { fixture, item, ok, pull, query, testPat } from "./fixture.ts";

const signal = new AbortController().signal;
const client = (f: ReturnType<typeof fixture>) => new DevOps("demo", testPat, f.fetcher);

test("1,001 real report inputs: all pages, unique relationships, bounded batches and missing-link counts", async () => {
  const prs = Array.from({ length: 1001 }, (_, i) => pull(i + 1));
  prs[1000] = pull(1001, "2024-10-02T23:59:59.999Z", "Morgan");
  const links: Record<number, number[]> = Object.fromEntries(prs.slice(0, 998).map((pr) => [pr.pullRequestId, [pr.pullRequestId]]));
  Object.assign(links, { 999: [], 1000: [2000], 1001: [1, 1] });
  const items = [...Array.from({ length: 998 }, (_, i) => item(i + 1)), item(2000, "Bug")];
  for (const [types, expectedRows, missing] of [
    [["User Story"], 998, [999, 1000]], [["User Story", "Bug"], 999, [999]],
  ] as const) {
    const f = fixture({ prs, links, items, pageCap: 73 });
    const report = await generateReport(client(f), { ...query, types: [...types] }, signal);
    assert.ok(reportData.safeParse(report).success);
    assert.equal(report.completedCount, 1001);
    assert.equal(report.rows.length, expectedRows);
    assert.deepEqual(report.withoutMatches.map((p) => p.id), missing);
    assert.deepEqual(report.rows[0]?.prs.map((p) => [p.id, p.author]), [[1, "Avery"], [1001, "Morgan"]]);
    assert.equal(report.rows[0]?.latest, "2024-10-02T23:59:59.999Z");
    assert.equal(new Set(f.linkRequests).size, 1001);
    assert.equal(f.linkRequests.length, 1001);
    assert.deepEqual(f.batches.map((b) => b.length), [200, 200, 200, 200, 199]);
    assert.equal(new Set(f.batches.flat()).size, 999);
    assert.ok(f.urls.some((u) => u.searchParams.get("$skip") === "1001"));
  }
});

test("queries closure, not creation; enforces both UTC boundaries, status, and exact target ref", async () => {
  const prs = [pull(1, "2024-10-01T00:00:00.000Z"), pull(2, "2024-10-02T23:59:59.999999Z"),
    pull(3, "2024-09-30T23:59:59.999Z"), pull(4, "2024-10-03T00:00:00Z"),
    { ...pull(5), targetRefName: "refs/heads/main-fix" }, { ...pull(6), status: "abandoned" }, { ...pull(7), status: "active" }];
  const f = fixture({ prs });
  const result = await generateReport(client(f), query, signal);
  assert.equal(result.completedCount, 2);
  assert.deepEqual(f.linkRequests, [1, 2]);
  const search = f.urls[0]!.searchParams;
  assert.equal(search.get("searchCriteria.queryTimeRangeType"), "closed");
  assert.equal(search.get("searchCriteria.targetRefName"), query.branch);
  assert.equal(search.get("searchCriteria.status"), "completed");
  assert.ok(Date.parse(search.get("searchCriteria.minTime")!) < Date.parse("2024-10-01T00:00:00Z"));
  assert.equal(search.get("searchCriteria.maxTime"), "2024-10-03T00:00:00.000Z");
  assert.ok(!reportQuery.safeParse({ ...query, startDate: "2024-10-04" }).success);
  assert.ok(!reportQuery.safeParse({ ...query, startDate: "2024-09-31" }).success);
});

test("selector continuation tokens are honored and only friendly branch names are returned", async () => {
  const api = client(fixture());
  assert.deepEqual((await api.projects(signal)).map((p) => p.name), ["Platform", "Other project"]);
  assert.deepEqual(await api.branches(query.project, query.repository, signal), [
    { id: "refs/heads/release/v1", name: "release/v1" }, { id: "refs/heads/main", name: "main" },
  ]);
  assert.equal(organizationName("https://dev.azure.com/DEMO/"), "demo");
  assert.throws(() => organizationName("https://example.org/demo"), AppError);
});

test("missing and inaccessible linked items fail the report, never inflate the missing-link count", async () => {
  const absent = fixture({ links: { 1: [77] } });
  await assert.rejects(generateReport(client(absent), query, signal), /Some linked work items could not be read/);
  const denied = fixture({ intercept: (url) => url.pathname.endsWith("/workitems") ? new Response("private upstream body", { status: 403 }) : undefined });
  await assert.rejects(generateReport(client(denied), query, signal), (e) => e instanceof AppError && e.status === 403 && !e.message.includes("private upstream"));
});

test("temporary API errors retry within limits; persistent throttling and permission failures stay explicit", async () => {
  let calls = 0;
  const transient = fixture({ intercept: () => {
    calls++;
    return calls === 1 ? new Response(null, { status: 429, headers: { "Retry-After": "0" } }) :
      calls === 2 ? new Response(null, { status: 503, headers: { "Retry-After": "0" } }) : ok([]);
  } });
  assert.deepEqual(await client(transient).projects(signal), []);
  assert.equal(calls, 3);
  for (const status of [401, 403, 404, 429, 503]) {
    const f = fixture({ intercept: () => new Response("not for display", { status, headers: { "Retry-After": status === 503 ? "0" : "120" } }) });
    await assert.rejects(client(f).projects(signal), (err) => err instanceof AppError && err.status === status && !err.message.includes("not for display"));
    assert.equal(f.urls.length, status === 503 ? 3 : 1);
  }
});
