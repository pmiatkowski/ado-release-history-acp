# Merged User Stories Report

Find Azure DevOps work items linked to pull requests merged into a branch during a date range. Each work item appears once, with links to all its matching PRs.

## Quick start

With Node.js 22.18 or newer, run these commands from the project directory:

```bash
npm install
npm start
```

Open [http://localhost:8443](http://localhost:8443). `npm start` builds and launches the app. Press `Ctrl+C` to stop.

## Generate a report

1. Connect with your Azure DevOps organization and a personal access token (PAT) with **Code (Read)** and **Work Items (Read)**. If project listing is denied, check project access and **Project and Team (Read)**.
2. Choose a project, repository, target branch, work item types, and dates. Both dates are inclusive and use PR **completion time in UTC**.
3. Select **Generate report**. Open linked PRs and work items, expand the warning to see PRs without qualifying items, or use **Export CSV** to download the filtered rows in their current order.

Search any dropdown by typing part of a name: `v1 rel` matches `release/v1`. Report filters are remembered per organization; **Clear filters** forgets them.

Work item state and assignee are current values. The report shows merges, not deployments.

## Privacy

The app listens only on your machine; do not expose it through port forwarding. The PAT stays in service memory until you disconnect, stop the app, or the session expires after 30 minutes of inactivity. Neither the PAT nor report results are saved in browser storage.
