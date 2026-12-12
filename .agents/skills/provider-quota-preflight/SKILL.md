---
name: provider-quota-preflight
description: >
  Check exact provider and model budgets before live runs, comparisons,
  smoke checks and reruns. Explain quota windows, blocked requests,
  model availability, 할당량 확인 and 실행 가능 여부. Use
  minecraft-run-report-author for existing run evidence.
---

# Provider Quota Preflight

Every live candidate needs a budget for the complete planned run. Read
`probe/src/provider/providerQuotaPolicies.ts` for the dated local policy
snapshot, matching scope, reset windows and approval conditions. Confirm
current provider eligibility separately. Neither a reset nor unused local
capacity establishes billing eligibility.

## Inputs

Use the exact provider ID and model alias from the command. Include all
candidates, rotation models and fallbacks in one preflight. Estimate whole-run
requests and tokens over all lanes, retries and repeats. Separately estimate
peak requests and tokens in one minute. Account for input, output and
thinking tokens. For a social-cycle estimate, inspect the generated
`provider_quota_preflight_args` before use.

```bash
bun run .agents/skills/provider-quota-preflight/scripts/estimate-social-cycle-usage.ts \
  --provider "$provider" --model "$model" --cycles "$cycles" \
  --lanes "$lanes" --max-actions-per-cycle "$actions"
```

From the repository root, repeat `--candidate` for each provider and model.
Save the result beside the run. Keep the preflight path distinct from the
run report.

```bash
bun run .agents/skills/provider-quota-preflight/scripts/provider-quota-preflight.ts \
  --candidate "$provider:$model" --estimate-requests "$requests" \
  --estimate-total-tokens "$tokens" --estimate-requests-per-minute "$peak_requests" \
  --estimate-total-tokens-per-minute "$peak_tokens" --out "$preflight"
```

## Decisions

- Read `final_status` and each candidate's `status`, `reason` and quota
  checks. A single `unbudgeted` or `blocked` candidate blocks the whole run.
  The CLI writes the JSON and exits 2 for a non-allowed decision. An input
  error exits 1. Stop on either outcome.
- For `needs_dashboard_approval`, follow the exact approval reason. OpenAI
  requires dashboard eligibility and explicit approval. Check tool traffic
  separately before treating it as complimentary. Other policies may
  require explicit acknowledgement of billing uncertainty. Record an actual
  decision with `--operator-approved --approval-note-file "$note"` and rerun.
  Keep approvals and account details local.
- Use `--external-already-used "$observation"` for structured
  `provider-external-already-used/v1` records. Only confirmed current UTC-day
  observations contribute to OpenAI daily usage. Choose `disjoint` only
  for usage known to exclude the local ledger. Otherwise use `unknown` or
  `includes_local` for conservative maximum accounting.
- Only an `allowed` plan may proceed. Pass `--preflight "$preflight"` to
  `probe:social-cycle` or `probe:capability` with a path relative to the
  runner's working directory or a resolved path. Both check the saved
  decision before a live call. Deterministic and scripted runs need no
  preflight. Other provider commands still require this manual check.
- Keep enforcement and local brakes active. Refresh the check when the plan,
  usage or applicable quota window changes. Report the blocking reason or
  compare actual usage with the preflight estimate after the run.

See `project-docs/operations/setup/provider-setup.md` and
`project-docs/operations/setup/provider-free-tier-reset-windows.md` for
provider-specific operating procedures.
