# context.md

## What this is
The offline evals custom app, adapted for the langsmith-agent-lifecycle-workshop repo. It's for anyone who wants to run an offline eval from the LangSmith UI without code.

## Three modes (Endpoint.kind)
- **code:** clones a public repo into the run's sandbox and runs `setup` in the background. The setup log is polled and streamed into the run log. Then `/tmp/code_call.py` calls `target(inputs)` once per row. The proxy adds `LC_GATEWAY_KEY` (Authorization and X-Api-Key) on gateway.smith.langchain.com. Provider keys in the sandbox are placeholders. 3 rows run at a time (4 GB sandbox).
- **http:** the original mode. Adds an "API key header" auth option (`auth.header`, for example X-Api-Key, used by Agent Server deployments).
- **existing:** reads `answerField` from the row. A sandbox starts only when evaluators need one.

## Run log
`LiveRun.log` is built in `executeRun`. App.tsx saves the log (last 500 lines), the status and the summary into the RunRecord when the run finishes. `RunLog` in TestRuns.tsx shows it.

## State
App state is stored in the dataset `offline-evals-app-state` (one example, outputs.state). New built-in templates are added to saved endpoints by name on load (`withNewTemplates`). Backups of the state before the 10 Dec rewrites are in the session scratchpad.

## Gotchas
- Never store a key in `code.env`: it's saved in plain text in the state dataset.
- The Agent Server rejects Authorization: Bearer with a LangSmith key (401). Use X-Api-Key.
- A typed credential lives only in the tab. A reload clears it.
- Verify without a browser: bundle a harness with esbuild that shims `window.langsmith.call` to the REST API, then call `executeRun` (see the README's "What has been tested").
