# Merged User Stories Report

A local web app for finding work items explicitly linked to Azure DevOps Services pull requests completed into a selected branch. The story table retains every matching PR link and exports its filtered, sorted rows to CSV. No database or Azure hosting is required.

## Run on Windows

Use Node.js 22.18 or newer. No local certificate, .NET SDK, or TLS passphrase is needed.

From the project directory:

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
```

Open **http://localhost:8443** (use `http`, not `https`). On later launches, just run `npm.cmd start`. To use another port, set `$env:REPORT_PORT` before starting. Stop the service with `Ctrl+C`.

## Generate a report

1. Enter an organization name or its `https://dev.azure.com/{organization}` URL and a PAT with **Code (Read)** and **Work Items (Read)**. If listing projects is denied, check project visibility and **Project and Team (Read)**; full access is not needed.
2. Select project, repository, branch, and UTC start/end dates. `User Story` is selected by default. Choose other types or enter custom process types as needed.
3. Select **Generate report**. The report uses **completion**, not creation, time. Both calendar dates are included; midnight at the start of the following day is excluded. You can cancel a running query.
4. Open PRs and work items directly from the table. Expand the missing-links warning to see which PRs had no qualifying items. Table filters do not change the report summary. **Export CSV** downloads the visible rows in their current order, including PR and work item URLs. Excel and a dedicated PR detail table are not part of v1.

Your browser remembers the project, repository, branch, UTC dates, and included work item types (including custom types) for each organization as you edit them. Refreshing or reconnecting restores those filters without generating a report. **Clear filters** forgets them for the current organization. The PAT and report results are never saved in local storage.

To search a dropdown, type any part of a name. For example, `v1 rel` matches `release/v1`. Search ignores case and works in both the report setup and table filters. Click a match or use the arrow keys and Enter to choose it. Escape cancels the search and keeps the previous selection.

State and assignee reflect the work item **now**, not at merge time. This is branch merge history, not evidence of deployment. It does not infer unlinked work, later merges, cherry-picks, or rollbacks.

## Privacy and failure behavior

Only the browser-to-app connection uses HTTP. The service listens on `127.0.0.1`, not on your network interfaces. Use it directly on your own machine; do not expose it through a proxy or port forwarding. All requests to Azure DevOps still use HTTPS with certificate validation.

The local service uses the PAT only in memory. The browser receives an opaque `HttpOnly`, `SameSite=Strict`, `Secure` session cookie, not the token. Use a browser that supports secure cookies on localhost, such as Edge or Chrome. Disconnect to revoke the session immediately; sessions also expire after 30 minutes of inactivity or a restart. Closing a tab is not the same as disconnecting. No PAT, response bodies, or reports are logged or saved by the app. A CSV is saved only when requested.

Projects, repositories, and branches are cached per session for five minutes. PRs are paged by offset, branch/project lists by continuation token, and distinct work item IDs are hydrated in batches of at most 200. Throttling and transient failures receive bounded retries. An unreadable item or failed lookup produces an error, not a misleading zero or partial export.

## Verify without credentials

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run test:browser
```

The report tests include 1,001 PRs spanning multiple pages, UTC boundaries, permission failures, and work item batching. The browser test uses the built UI over loopback HTTP and a fixture Azure DevOps transport; it never contacts an organization. It uses installed Edge/Chrome on Windows. Set `BROWSER_PATH` to an alternative Chromium executable, or run `npx playwright-core install chromium`.
