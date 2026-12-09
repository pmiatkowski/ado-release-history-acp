import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright-core";
import { createLocalServer } from "../src/server/app.ts";
import { fixture, ok, project, repository, testPat } from "./fixture.ts";

test("certificate-free localhost: connect, trace, filter, export, empty states and disconnect", { timeout: 100_000 }, async (t) => {
  const prefix = "release/telemetry-integration/customer-notification-pipeline/candidate-";
  const f = fixture({ intercept: (url) => {
    if (url.pathname === "/other-org/_apis/projects") return ok([]);
    if (url.pathname.endsWith("/refs") && url.searchParams.has("continuationToken")) {
      return ok([{ name: "refs/heads/main" }, ...Array.from({ length: 200 }, (_, i) =>
        ({ name: `refs/heads/${prefix}${String(i).padStart(3, "0")}` }))]);
    }
  } });
  const server = createLocalServer({ fetcher: f.fetcher,
    webRoot: fileURLToPath(new URL("../dist/client/", import.meta.url)) });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let browser: Browser | undefined;
  t.after(async () => {
    await browser?.close();
    const closed = once(server, "close"); server.close(); server.closeAllConnections(); await closed;
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://localhost:${address.port}`;
  const executablePath = [process.env.BROWSER_PATH, chromium.executablePath(),
    join(process.env["ProgramFiles(x86)"] ?? "", "Microsoft", "Edge", "Application", "msedge.exe"),
    join(process.env.ProgramFiles ?? "", "Google", "Chrome", "Application", "chrome.exe")].find((path) => path && existsSync(path));
  assert.ok(executablePath, "Set BROWSER_PATH to Edge/Chrome or run npx playwright-core install chromium.");
  browser = await chromium.launch({ executablePath });
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const foreignHost = await context.request.get(`${origin}/api/session`, { headers: { Host: "example.test" } });
  assert.equal(foreignHost.status(), 403);
  const foreignOrigin = await context.request.delete(`${origin}/api/session`, { headers: { Origin: "http://example.test" } });
  assert.equal(foreignOrigin.status(), 403);
  await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const observations: string[] = [], scriptErrors: string[] = [];
  for (const method of ["log", "info", "warn", "error"] as const) {
    t.mock.method(console, method, (...args: unknown[]) => observations.push(args.map(String).join(" ")));
  }
  page.on("console", (log) => observations.push(log.text()));
  page.on("request", (req) => observations.push(req.url()));
  page.on("pageerror", (e) => scriptErrors.push(e.message));
  assert.equal((await page.goto(origin))?.status(), 200);
  await page.getByLabel("Organization", { exact: true }).fill("https://dev.azure.com/demo");
  const patField = page.getByLabel("Personal access token");
  await patField.fill("invalid-fixture-token");
  await page.getByRole("button", { name: "Connect organization" }).click();
  await page.getByRole("alert").filter({ hasText: "did not accept the PAT" }).waitFor();
  assert.equal(await patField.inputValue(), "");
  const sessionReply = page.waitForResponse((r) => r.url().endsWith("/api/session") && r.request().method() === "POST");
  await patField.fill(testPat);
  await page.getByRole("button", { name: "Connect organization" }).click();
  observations.push(await (await sessionReply).text());
  await page.getByRole("heading", { name: "Report filters" }).waitFor();
  const [cookie] = await context.cookies();
  assert.ok(cookie?.secure && cookie.httpOnly && cookie.sameSite === "Strict" && cookie.expires === -1);
  observations.push(cookie.value);
  await page.reload();
  const projectSelect = page.getByRole("combobox", { name: "Project", exact: true });
  const repoSelect = page.getByRole("combobox", { name: "Repository", exact: true });
  const branchSelect = page.getByRole("combobox", { name: "Target branch", exact: true });
  const list = (name: string) => page.getByRole("listbox", { name, exact: true });
  await projectSelect.fill("aTFo");
  assert.deepEqual(await list("Project").getByRole("option").allTextContents(), ["Platform"]);
  await list("Project").getByRole("option", { name: "Platform" }).click();
  await repoSelect.fill("eB");
  await repoSelect.press("Enter");
  await branchSelect.fill("179 NOTIF");
  const candidate = list("Target branch").getByRole("option");
  assert.deepEqual(await candidate.allTextContents(), [`${prefix}179`]);
  assert.ok(await candidate.evaluate((el) => el.scrollWidth <= el.clientWidth), "The complete branch name should fit without horizontal scrolling.");
  await candidate.click();
  assert.equal(await branchSelect.inputValue(), `${prefix}179`);
  await branchSelect.fill("V1 reL");
  assert.deepEqual(await list("Target branch").getByRole("option").allTextContents(), ["release/v1"]);
  await branchSelect.fill("a");
  await branchSelect.press("ArrowDown");
  await branchSelect.press("Enter");
  assert.equal(await branchSelect.inputValue(), "main");
  await page.getByLabel("Start date (UTC)").fill("2024-10-01");
  await page.getByLabel("End date (UTC)").fill("2024-10-02");
  const beforeSearch = await page.evaluate(() => JSON.stringify(localStorage));
  await projectSelect.fill("nonexistent project");
  await projectSelect.press("Enter");
  await page.getByRole("status").filter({ hasText: "No matching options" }).waitFor();
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), beforeSearch);
  await projectSelect.press("Escape");
  assert.deepEqual(await Promise.all([projectSelect.inputValue(), repoSelect.inputValue(), branchSelect.inputValue()]),
    ["Platform", "Web", "main"]);
  const feature = page.getByLabel("Feature", { exact: true });
  const userStory = page.getByLabel("User Story", { exact: true });
  const customTypes = page.getByLabel("Other types (comma-separated)");
  await feature.check();
  await userStory.uncheck();
  await page.getByText("Custom types", { exact: true }).click();
  await customTypes.fill("Epic, Risk");
  await page.reload();
  assert.equal(await page.getByLabel("Start date (UTC)").inputValue(), "2024-10-01");
  assert.equal(await page.getByLabel("End date (UTC)").inputValue(), "2024-10-02");
  await branchSelect.click({ trial: true });
  assert.deepEqual(await Promise.all([projectSelect.inputValue(), repoSelect.inputValue(), branchSelect.inputValue()]),
    ["Platform", "Web", "main"]);
  assert.ok(await feature.isChecked() && !(await userStory.isChecked()));
  await page.getByText("Custom types", { exact: true }).click();
  assert.equal(await customTypes.inputValue(), "Epic, Risk");
  const saved = await page.evaluate(() => JSON.stringify(localStorage));
  assert.ok(saved.includes(project) && saved.includes(repository) && saved.includes("refs/heads/main") && !saved.includes(cookie.value));
  observations.push(saved);
  assert.equal(f.linkRequests.length, 0, "Restoring filters must not generate a report.");
  await userStory.check();
  const run = page.getByRole("button", { name: "Generate report" });
  const reportReply = page.waitForResponse((r) => r.url().endsWith("/api/report"));
  await run.click();
  observations.push(await (await reportReply).text());
  const table = page.getByRole("table");
  await table.waitFor();
  assert.deepEqual(await page.locator(".metrics dd").allTextContents(), ["4", "2", "2"]);
  assert.equal(await table.getByRole("columnheader").count(), 10);
  assert.equal(await table.locator("tbody tr").count(), 2);
  const shared = table.locator("tbody tr").filter({ has: page.getByRole("link", { name: "#101", exact: true }) });
  assert.equal(await shared.getByRole("link", { name: "#2", exact: true }).getAttribute("href"),
    `https://dev.azure.com/demo/${project}/_git/${repository}/pullrequest/2`);
  assert.equal(await shared.getByRole("link", { name: "Open item" }).getAttribute("href"), "https://dev.azure.com/demo/Platform/_workitems/edit/101");
  await page.getByText("2 of 4 completed PRs had no qualifying work item.").click();
  assert.equal(await page.locator(".warning").getByRole("link").count(), 2);
  const sort = table.getByRole("button", { name: "Work item ID" });
  await sort.click(); await sort.click();
  assert.equal(await table.locator("tbody tr:first-child td:first-child").innerText(), "#102");
  for (const [label, part, expected] of [["Work item type", "sto", "User Story"], ["State", "TIV", "Active"], ["Assignee", "ile", "Riley"]] as const) {
    const field = page.getByRole("combobox", { name: label, exact: true });
    await field.fill(part);
    assert.deepEqual(await list(label).getByRole("option").allTextContents(), [expected]);
    await field.press("Escape");
  }
  const author = page.getByRole("combobox", { name: "PR author", exact: true });
  await author.fill("oRG");
  assert.equal(await table.locator("tbody tr").count(), 2);
  await list("PR author").getByRole("option", { name: "Morgan" }).click();
  assert.equal(await table.locator("tbody tr").count(), 1);
  assert.deepEqual(await page.locator(".metrics dd").allTextContents(), ["4", "2", "2"]);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "Page should fit a phone; only the table scrolls horizontally.");
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const download = await downloadEvent;
  assert.equal(download.suggestedFilename(), "merged-stories_2024-10-01_2024-10-02.csv");
  const csv = await text(await download.createReadStream());
  assert.ok(csv.includes(`"101","'=Plan, ""scope""\nfollow-up","User Story","Done","Riley","2","1; 2","2024-10-02 18:24:00 UTC","Avery; Morgan"`));
  assert.ok(csv.includes(`pullrequest/1; https://dev.azure.com/demo/${project}/_git/${repository}/pullrequest/2`));
  assert.ok(!csv.includes("Release notes")); observations.push(csv);
  await author.fill("all");
  await author.press("Enter");
  assert.equal(await table.locator("tbody tr").count(), 2);
  await page.getByLabel("Feature", { exact: true }).check();
  await page.getByLabel("User Story", { exact: true }).uncheck();
  await run.click();
  await page.getByRole("heading", { name: "No qualifying work items" }).waitFor();
  assert.deepEqual(await page.locator(".metrics dd").allTextContents(), ["4", "0", "4"]);
  await page.getByLabel("Start date (UTC)").fill("2024-11-01");
  await page.getByLabel("End date (UTC)").fill("2024-11-01");
  await run.click();
  await page.getByRole("heading", { name: "No matching pull requests" }).waitFor();
  await projectSelect.fill("HER pro");
  await projectSelect.press("Enter");
  assert.equal(await repoSelect.inputValue(), "");
  assert.ok(await branchSelect.isDisabled());
  await t.test("clearing another organization's filters preserves the original draft", async () => {
    async function reconnect(org: string) {
      await page.getByRole("button", { name: "Disconnect" }).click();
      await page.getByLabel("Organization", { exact: true }).fill(org);
      await patField.fill(testPat);
      await page.getByRole("button", { name: "Connect organization" }).click();
      await page.getByRole("heading", { name: "Report filters" }).waitFor();
    }
    await reconnect("other-org");
    assert.equal(await page.getByLabel("Start date (UTC)").inputValue(), "");
    assert.ok(await userStory.isChecked() && !(await feature.isChecked()));
    await page.getByRole("button", { name: "Clear filters" }).click();
    await reconnect("demo");
    await projectSelect.click({ trial: true });
    assert.equal(await projectSelect.inputValue(), "Other project");
    assert.equal(await repoSelect.inputValue(), "");
    assert.equal(await page.getByLabel("Start date (UTC)").inputValue(), "2024-11-01");
    assert.ok(await feature.isChecked() && !(await userStory.isChecked()));
  });
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.reload();
  assert.equal(await projectSelect.inputValue(), "");
  assert.ok(await repoSelect.isDisabled() && await branchSelect.isDisabled());
  assert.equal(await page.getByLabel("Start date (UTC)").inputValue(), "");
  assert.equal(await page.getByLabel("End date (UTC)").inputValue(), "");
  assert.ok(await userStory.isChecked() && !(await feature.isChecked()));
  assert.equal(await customTypes.inputValue(), "");
  observations.push(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie, document.body.innerText])));
  await page.getByRole("button", { name: "Disconnect" }).click();
  await page.getByRole("heading", { name: "Connect to Azure DevOps" }).waitFor();
  assert.equal((await context.cookies()).length, 0);
  for (const value of [testPat, Buffer.from(`:${testPat}`).toString("base64")]) {
    assert.ok(!observations.some((s) => s.includes(value)) && !f.urls.some((u) => u.href.includes(value)), "Credentials leaked into an observable output.");
  }
  assert.deepEqual(scriptErrors, []);
});
