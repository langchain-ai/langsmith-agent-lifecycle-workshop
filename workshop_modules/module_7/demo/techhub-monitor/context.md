# techhub-monitor: context

## What it does
A one-page monitor for the Module 7 TechHub demo. For the project `techhub-deep-agent-production` (last 7 days) it shows traces, error rate, runs flagged by the `wrong_return_window` online evaluator, and open items in the review queue `techhub-deep-agent-return-window-review`, then two tables: by `metadata.app_version` and by Insights category. A group with flags but no errors is marked "Silent failure". Audience: workshop presenters and attendees, shown live in Demo 5 of `../DEMO_GUIDE.md`.

## Files
- `src/lib/api.ts`: the only module that calls `window.langsmith.call`. Finds the project by name, pages `POST /v2/runs/query` (root runs, selects ID, STATUS, METADATA, FEEDBACK_STATS, page size 500, at most 10 pages), and reads the queue's open count.
- `src/lib/monitor.ts`: pure counting, no React, no bridge. Checked in node against captured rows (see below).
- `src/App.tsx`: Macaw UI. Loading, error, missing-project, truncated and ready states.

## Data notes
- Run status is `error` or `success`. `app_version` is in `metadata` (1.4.0 and 1.5.0 in the seed).
- The evaluator writes feedback `wrong_return_window`: `feedback_stats.wrong_return_window.avg` is 1 for a flagged run.
- Insights writes the category as feedback `langsmith:insights:category`, with the name as the single key of `values`. Runs outside the Insights sample have no category ("Not categorized by Insights").
- `GET /api/v1/platform/annotation-queues/{id}/items/count` requires `status`; `open` works.
- The project path uses the session's `tenant_id` as the workspace id: `/o/{tenant_id}/projects/p/{id}`.

## Verified
- On 1 Dec 2026, on the seeded day plus 8 fresh traces (268 root runs): the app's totals matched `POST /api/v1/runs/stats` exactly (268 runs, 13 errors, 264 scored, 13 flagged) and the per-category counts matched the server's Insights category counts.
- `api.ts` was run in node with a stand-in bridge that calls the REST API directly: project found, 268 rows, queue open count 13.
- `npm run typecheck` and `npm run build` pass. The `MIXED_EXPORTS` build warning comes from the scaffold's `entry.tsx` and is expected.
- Not verified: the rendered UI in the LangSmith sandbox (light and dark), which needs a browser.

## Decisions
- Row paging instead of `runs/stats` for the tables, because the per-version and per-category split needs each run's metadata and feedback together. The headline numbers match `runs/stats` anyway.
- No hard-coded hosts or workspace ids: links are built from the project record.
