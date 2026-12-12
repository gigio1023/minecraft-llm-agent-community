---
name: minecraft-run-report-author
description: >
  Check whether Minecraft run artifacts support a report, public release,
  HTML summary or model comparison. Use for run reports, publication
  readiness, 실험 보고서 and 모델 비교. Use minecraft-agent-runtime-review
  to diagnose the cause of a failed action.
---

# Minecraft Run Report Author

Start with two decisions. Can a reviewer reconstruct the run? Which claims
survive inspection of the evidence? Complete files can still contain an
invalid comparison.

## Artifact checks

Identify the exact run, command, scenario, seed, actor, provider and model,
cycle count, visual profile and date. Locate the preflight that preceded the
run. A new check cannot reconstruct earlier approval. Use
`provider-quota-preflight` before a provider-backed rerun.

For `social-cycle-run-report/v1`, reconstruct the action evidence first.

```bash
bun run .agents/skills/minecraft-agent-runtime-review/scripts/summarize-social-cycle-report.ts "$report"
```

For a moved run, preserve the original bytes. Place
`report-archive-relocation.json` beside the report. The
`report-archive-relocation/v1` record must match the report SHA-256 and
original workspace, with repository-relative references to the report,
archived actor workspace and approved preflight. Both tools use that record.

Check the raw report or `legibility-session/v1` file. Use `--publishable` for
public, HTML or comparative claims. Omit it for internal diagnosis.

```bash
bun run .agents/skills/minecraft-run-report-author/scripts/report-readiness-check.ts "$report" --publishable --json
```

For public or comparative social-cycle reports, also run the relevant audit
and scoring commands from `probe` with the same report.

```bash
bun run probe:social-cycle-audit -- "$report" --audit-report "$audit"
bun run probe:social-cycle-review -- "$report" --markdown "$review"
bun run probe:social-cycle-benchmark-metrics -- --report "$report" --out "$metrics" --html "$metrics_html"
bun run probe:social-cycle-benchmark-score -- --metrics "$metrics" --out "$score" --html "$score_html"
```

## Evidence and publication decision

- **Recording verdict**. Identify missing or stale files, actor workspace,
  provider snapshots, usage ledger, preflight, retry records and visual
  captures. Report provider fallback, budget blockers and unresolved paths.
- **Experiment verdict**. List verified changes, outcome counts, repeated
  attempts and absent observations. Give each claim its strongest evidence,
  remaining ambiguity and publication decision.

| Claim | Required source | Reason to withhold |
| --- | --- | --- |
| Physical change | Before and after state, verifier | Tool status alone |
| Social response | Other actor's turn, closed window | Intent alone |
| Visual observation | Frame and same-run runtime record | Ambiguous rendering |
| Provider usage | Prior preflight and usage records | Missing scope or approval |
| Prediction quality | Label locks, joined rows and support | Leakage or invalid order |

For transition rows and scored sessions, follow the
[legibility reporting guide](references/legibility-session-reporting.md).
Check seed/reset records, scenario coverage, exclusions, support by layer,
public history and the experiment declaration. Require labels locked before
the prediction join by `row_id`. A missing, empty or premature prediction
set requires `prediction_comparison: withhold` even when file checks pass.
A `ready_for_review` result still needs human interpretation of support. Keep `observed_delta` independent of `expected_outcome`.

Use `results-report` when available for paired model comparisons. Otherwise
show matched rows, changes in each direction, exclusions and denominators.
Use `copydesk` for language edits. Keep evidence references and limitations
attached to each claim. Name one next observation or repair. Consult
`minecraft-research-value-harness` before making a research claim.
