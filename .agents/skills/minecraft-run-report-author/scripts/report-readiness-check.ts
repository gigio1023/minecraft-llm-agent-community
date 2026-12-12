#!/usr/bin/env bun

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { resolveReportWorkspace, resolveRepositoryRef } from "../../shared/reportWorkspace.ts";
import { joinPredictionsAfterLabelLock } from "../../../../probe/src/legibility/scoring.ts";
import { fileURLToPath } from "node:url";

function usage() {
  return "usage: report-readiness-check.ts <report-or-session.json> [--json] [--publishable]";
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function resolveMaybe(baseDir, ref) {
  if (!baseDir || !ref || typeof ref !== "string") {
    return null;
  }
  if (path.isAbsolute(ref)) {
    return ref;
  }
  return path.resolve(baseDir, ref);
}

function existsMaybe(filePath) {
  return Boolean(filePath && fs.existsSync(filePath));
}

function stringRefs(...values) {
  return values.flatMap((value) => {
    if (typeof value === "string" && value.length > 0) {
      return [value];
    }
    if (Array.isArray(value)) {
      return value.filter((item) => typeof item === "string" && item.length > 0);
    }
    return [];
  });
}

function refExistsInScopes(ref, scopes) {
  return scopes.some((scope) => existsMaybe(resolveMaybe(scope, ref)));
}

function runSummarizer(reportPath) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const script = path.resolve(
    scriptDir,
    "../../minecraft-agent-runtime-review/scripts/summarize-social-cycle-report.ts"
  );
  if (!fs.existsSync(script)) {
    return { status: "missing_script", stdout: "", stderr: "" };
  }
  const result = spawnSync("bun", ["run", script, reportPath], {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024
  });
  return {
    status: result.status === 0 ? "passed" : "failed",
    stdout: result.stdout,
    stderr: result.stderr,
    exit_code: result.status
  };
}

function recursivelyHasKey(value, key) {
  if (!value || typeof value !== "object") {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some((item) => recursivelyHasKey(item, key));
  }
  return Object.prototype.hasOwnProperty.call(value, key)
    || Object.values(value).some((item) => recursivelyHasKey(item, key));
}

function readSiblingJson(baseDir, fileName) {
  const filePath = path.join(baseDir, fileName);
  if (!fs.existsSync(filePath)) {
    return { filePath, value: null };
  }
  return { filePath, value: readJson(filePath) };
}

function isRecord(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function inspectApprovedPreflight(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { path: filePath, valid: false, reason: "missing" };
  }
  try {
    const value = readJson(filePath);
    const valid = value?.schema === "provider-quota-preflight/v1" &&
      value?.final_status === "allowed" &&
      value?.approval?.operator_approved === true;
    return {
      path: filePath,
      valid,
      reason: valid ? "approved" : "preflight is not an operator-approved allowed result"
    };
  } catch (error) {
    return {
      path: filePath,
      valid: false,
      reason: error instanceof Error ? error.message : String(error)
    };
  }
}

function allLeakageChecksPassed(publicHistory) {
  const checks = publicHistory?.leakage_checks;
  if (!checks || typeof checks !== "object") {
    return false;
  }
  return ["identity_permutation", "prompt_shape", "private_field_scan"]
    .every((key) => checks[key]?.status === "passed");
}

function buildOutput({ jsonMode, result, checks, summarizer }) {
  return jsonMode
    ? JSON.stringify(result, null, 2)
    : [
      `Report readiness: ${result.final_status}`,
      ...(result.prediction_comparison ? [`Prediction comparison: ${result.prediction_comparison}`] : []),
      ...checks.map((check) => {
        const detail = Array.isArray(check.detail) && check.detail.length > 0
          ? ` (${check.detail.length} issue(s))`
          : "";
        return `- ${check.status}: ${check.name}${detail}`;
      }),
      ...(summarizer?.stdout ? ["", "Summarizer output:", summarizer.stdout.trim()] : [])
    ].join("\n");
}

function checkLegibilitySessionReadiness({ artifactPath, artifactDir, session, jsonMode, publishableMode, now }) {
  const rows = Array.isArray(session.transition_rows) ? session.transition_rows : [];
  const publicHistory = readSiblingJson(artifactDir, "public-history.json");
  const declaration = readSiblingJson(artifactDir, "experiment-declaration.json");
  const predictions = readSiblingJson(artifactDir, "predictions.json");
  const scoreReport = readSiblingJson(artifactDir, "score-report.json");
  const missingLabelLocks = rows
    .filter((row) => !Number.isFinite(Date.parse(row?.timestamps?.label_locked_at)))
    .map((row) => row?.row_id ?? "<missing-row-id>");
  const rowsWithPredictedDelta = rows
    .filter((row) => recursivelyHasKey(row, "predicted_delta"))
    .map((row) => row?.row_id ?? "<missing-row-id>");
  const unclosedWindows = rows
    .filter((row) => row?.observed_delta?.social_response?.response_window?.status !== "closed")
    .map((row) => row?.row_id ?? "<missing-row-id>");
  const rowsMissingLayerEvidence = rows
    .filter((row) =>
      !row?.observed_delta?.social_response?.classes
      || !row?.observed_delta?.material?.classes
      || !row?.observed_delta?.physical?.classes
    )
    .map((row) => row?.row_id ?? "<missing-row-id>");
  // Recheck every archived prediction against the same lock and row rules as the scorer.
  let joinError = null;
  if (predictions.value && !Array.isArray(predictions.value)) {
    joinError = "predictions.json must contain an array";
  } else if (predictions.value?.length) {
    try {
      const joined = joinPredictionsAfterLabelLock({
        declaration: declaration.value,
        publicHistory: publicHistory.value,
        rows,
        predictions: predictions.value
      });
      if (scoreReport.value) {
        const scoredAt = Date.parse(scoreReport.value.scored_at);
        if (joined.length !== scoreReport.value.joined_prediction_count) {
          joinError = "joined_prediction_count differs from the archived predictions";
        } else if (!Number.isFinite(scoredAt) || joined.some((row) => scoredAt < Date.parse(row.created_at))) {
          joinError = "score time must cover every joined prediction";
        }
      }
    } catch (error) {
      joinError = error instanceof Error ? error.message : String(error);
    }
  }
  const actorRoutes = Array.isArray(session.actor_routes) ? session.actor_routes : [];
  const providerBacked = actorRoutes.some((route) => {
    const providerId = route?.provider_id ?? "";
    return providerId
      && !providerId.startsWith("deterministic")
      && providerId !== "scripted-social"
      && providerId !== "builtin-planner";
  });
  const checks = [
    {
      name: "legibility_session_schema",
      status: session.schema === "legibility-session/v1" ? "passed" : "failed",
      detail: session.schema ?? "missing"
    },
    {
      name: "transition_rows_present",
      status: rows.length > 0 ? "passed" : "failed",
      detail: rows.length
    },
    {
      name: "transition_rows_no_predicted_delta",
      status: rowsWithPredictedDelta.length === 0 ? "passed" : "failed",
      detail: rowsWithPredictedDelta
    },
    {
      name: "transition_rows_label_locked",
      status: missingLabelLocks.length === 0 ? "passed" : "failed",
      detail: missingLabelLocks
    },
    {
      name: "transition_rows_layered_observed_delta",
      status: rowsMissingLayerEvidence.length === 0 ? "passed" : "failed",
      detail: rowsMissingLayerEvidence
    },
    {
      name: "response_windows_closed",
      status: unclosedWindows.length === 0 ? "passed" : "failed",
      detail: unclosedWindows
    },
    {
      name: "public_history_exists",
      status: publicHistory.value ? "passed" : "failed",
      detail: path.basename(publicHistory.filePath)
    },
    {
      name: "public_history_leakage_checks_passed",
      status: publicHistory.value
        ? allLeakageChecksPassed(publicHistory.value) ? "passed" : "failed"
        : "failed",
      detail: publicHistory.value?.leakage_checks ?? "missing"
    },
    {
      name: "experiment_declaration_exists",
      status: declaration.value ? "passed" : "failed",
      detail: path.basename(declaration.filePath)
    },
    {
      name: "predictions_exist",
      status: predictions.value ? "passed" : publishableMode ? "failed" : "warning",
      detail: path.basename(predictions.filePath)
    },
    {
      name: "score_report_exists",
      status: scoreReport.value ? "passed" : publishableMode ? "failed" : "warning",
      detail: path.basename(scoreReport.filePath)
    },
    {
      name: "score_report_row_count_matches",
      status: scoreReport.value
        ? scoreReport.value.row_count === rows.length ? "passed" : "failed"
        : "not_applicable",
      detail: scoreReport.value?.row_count ?? "missing"
    },
    {
      name: "predictions_after_label_lock",
      status: joinError ? (publishableMode ? "failed" : "warning")
        : predictions.value?.length ? "passed" : "not_applicable",
      detail: joinError ?? predictions.value?.length ?? 0
    },
    {
      name: "score_report_joined_predictions",
      status: scoreReport.value
        ? scoreReport.value.joined_prediction_count > 0 ? "passed" : "warning"
        : "not_applicable",
      detail: scoreReport.value?.joined_prediction_count ?? "missing"
    },
    {
      name: "provider_preflight_present",
      status: providerBacked
        ? Array.isArray(session.preflight_refs) && session.preflight_refs.length > 0
          ? "passed"
          : publishableMode ? "failed" : "warning"
        : "not_applicable",
      detail: session.preflight_refs ?? []
    }
  ];
  const failed = checks.filter((check) => check.status === "failed");
  const warnings = checks.filter((check) => check.status === "warning");
  const result = {
    schema: "minecraft-run-report-readiness/v1",
    report_path: artifactPath,
    prediction_comparison: predictions.value?.length && !failed.length && !warnings.length
      ? "ready_for_review" : "withhold",
    generated_at: (now ?? new Date()).toISOString(),
    provider_backed: Boolean(providerBacked),
    publishable_mode: publishableMode,
    checks,
    final_status: failed.length > 0 ? "failed" : warnings.length > 0 ? "warning" : "passed",
    report_claim_requirements: [
      "state this is a legibility-session bundle, not a live Minecraft proof unless live evidence exists",
      "separate transition-row observed_delta from predictor outputs",
      "mention public-history leakage checks before claiming predictor fairness",
      "report support counts before lift, AUC, or RER claims",
      "state provider-free fixture limitations explicitly"
    ]
  };
  return {
    result,
    outputText: buildOutput({ jsonMode, result, checks, summarizer: null }),
    exitCode: failed.length > 0 ? 1 : 0
  };
}

export function checkReportReadiness(argv, options = {}) {
  const args = argv;
  if (args.includes("--help") || args.includes("-h")) {
    return { result: null, outputText: usage(), exitCode: 0 };
  }
  const reportArg = args.find((arg) => !arg.startsWith("--"));
  const jsonMode = args.includes("--json");
  const publishableMode = args.includes("--publishable");

  if (!reportArg) {
    return { result: null, outputText: usage(), exitCode: 2 };
  }

  const cwd = options.cwd ?? process.cwd();
  const reportPath = path.resolve(cwd, reportArg);
  const reportDir = path.dirname(reportPath);
  const report = readJson(reportPath);

  if (report.schema === "legibility-session/v1") {
    return checkLegibilitySessionReadiness({
      artifactPath: reportPath,
      artifactDir: reportDir,
      session: report,
      jsonMode,
      publishableMode,
      now: options.now
    });
  }

  const { repoRoot, archiveRelocation, originalActorWorkspaceRoot, actorWorkspaceRoot, actorDir } =
    resolveReportWorkspace(reportPath, report, options.repoRoot);

  const cycles = Array.isArray(report.cycles) ? report.cycles : [];
  const actions = cycles.flatMap((cycle) => [
    cycle, ...(Array.isArray(cycle.action_attempts) ? cycle.action_attempts : [])
  ]);
  const evidenceRefs = actions.flatMap((action) => stringRefs(action?.action_ref, action?.evidence_refs));
  const providerInputRefs = actions.flatMap((action) => stringRefs(action?.provider_input_refs));
  const providerOutputRefs = actions.flatMap((action) => stringRefs(action?.provider_output_refs));
  const visualCaptures = Array.isArray(report.visual_evidence?.captures)
    ? report.visual_evidence.captures
    : [];
  const transitionRowRefs = actions.flatMap((action) =>
    stringRefs(action?.transition_row_ref, action?.transition_row_refs)
  );
  const transitionBatchAuditRefs = stringRefs(
    report.transition_row_batch_audit_ref,
    report.transition_row_batch_audit_refs,
    report.transition_row_batch_ref,
    report.transition_row_batch_refs,
    report.batch_audit_ref,
    report.batch_audit_refs
  );
  const researchDeclarationRefs = stringRefs(
    report.no_regret_run_declaration_ref,
    report.no_regret_run_declaration_refs,
    report.experiment_declaration_ref,
    report.experiment_declaration_refs,
    report.seed_reset_record_ref,
    report.seed_reset_record_refs,
    report.seed_reset_records_ref,
    report.seed_reset_records_refs
  );
  const usageStatuses = Array.isArray(report.provider_usage?.budget_status)
    ? report.provider_usage.budget_status.map((status) => status?.status).filter(Boolean)
    : [];

  const missingEvidenceRefs = evidenceRefs.filter((ref) => !existsMaybe(resolveMaybe(actorDir, ref)));
  const missingProviderInputRefs = providerInputRefs.filter((ref) => !existsMaybe(resolveMaybe(actorDir, ref)));
  const missingProviderOutputRefs = providerOutputRefs.filter((ref) => !existsMaybe(resolveMaybe(actorDir, ref)));
  const missingVisualRefs = visualCaptures
    .flatMap((capture) => [capture?.image_ref, capture?.artifact_ref].filter(Boolean))
    .filter((ref) => !existsMaybe(resolveMaybe(actorDir, ref)) && !existsMaybe(resolveMaybe(reportDir, ref)));
  const refScopes = [actorDir, reportDir].filter(Boolean);
  const missingTransitionRowRefs = transitionRowRefs.filter((ref) => !refExistsInScopes(ref, refScopes));
  const missingTransitionBatchAuditRefs = transitionBatchAuditRefs.filter((ref) => !refExistsInScopes(ref, refScopes));
  const missingResearchDeclarationRefs = researchDeclarationRefs.filter((ref) => !refExistsInScopes(ref, refScopes));

  const providerId = report.provider?.provider_id ?? "";
  const providerBacked = providerId && !providerId.startsWith("deterministic") && providerId !== "builtin-planner" && providerId !== "scripted-social";
  const reportPreflightRefs = [
    ...(Array.isArray(report.preflight_refs) ? report.preflight_refs : []),
    ...(Array.isArray(report.provider_preflight_refs) ? report.provider_preflight_refs : []),
    ...(Array.isArray(report.artifact_refs?.preflight) ? report.artifact_refs.preflight : [])
  ];
  const preflightRefs = [
    ...reportPreflightRefs,
    ...(archiveRelocation.present && isRecord(archiveRelocation.value)
      ? [archiveRelocation.value.approved_preflight_ref]
      : [])
  ].filter((ref) => typeof ref === "string" && ref.length > 0);
  const resolvedReportPreflights = reportPreflightRefs.map((ref) => {
    const candidates = [resolveMaybe(reportDir, ref), resolveRepositoryRef(repoRoot, ref)].filter(Boolean);
    return candidates.find((candidate) => existsMaybe(candidate)) ?? candidates[0] ?? null;
  });
  const resolvedPreflightPaths = [
    ...resolvedReportPreflights,
    ...(archiveRelocation.valid && archiveRelocation.approved_preflight_path
      ? [archiveRelocation.approved_preflight_path]
      : [])
  ];
  const missingPreflightRefs = resolvedPreflightPaths.filter((ref) => !existsMaybe(ref));
  const approvedPreflightInspections = [...new Set(resolvedPreflightPaths)]
    .filter((ref) => existsMaybe(ref))
    .map(inspectApprovedPreflight);
  const hasApprovedPreflight = approvedPreflightInspections.some((inspection) => inspection.valid);
  const hasPreflightRef = preflightRefs.length > 0;
  const hasProviderUsage = Boolean(report.provider_usage);

  const checks = [
    {
      name: "report_schema",
      status: typeof report.schema === "string" ? "passed" : "failed",
      detail: report.schema ?? "missing"
    },
    {
      name: "actor_workspace_root",
      status: existsMaybe(actorWorkspaceRoot) ? "passed" : "warning",
      detail: {
        selected: actorWorkspaceRoot,
        source: !archiveRelocation.valid ? "invalid_relocation"
          : archiveRelocation.present ? "archive_relocation" : "raw_report",
        original: originalActorWorkspaceRoot
      }
    },
    {
      name: "archive_relocation_valid",
      status: archiveRelocation.present
        ? archiveRelocation.valid ? "passed" : "failed"
        : "not_applicable",
      detail: archiveRelocation.present
        ? { sidecar_path: archiveRelocation.sidecar_path, errors: archiveRelocation.errors }
        : "missing"
    },
    {
      name: "evidence_refs_exist",
      status: missingEvidenceRefs.length === 0 ? "passed" : "failed",
      detail: missingEvidenceRefs
    },
    {
      name: "provider_input_refs_exist",
      status: missingProviderInputRefs.length === 0 ? "passed" : "failed",
      detail: missingProviderInputRefs
    },
    {
      name: "provider_output_refs_exist",
      status: missingProviderOutputRefs.length === 0 ? "passed" : "failed",
      detail: missingProviderOutputRefs
    },
    {
      name: "visual_refs_exist",
      status: missingVisualRefs.length === 0 ? "passed" : "warning",
      detail: missingVisualRefs
    },
    {
      name: "provider_usage_present",
      status: providerBacked ? (hasProviderUsage ? "passed" : "failed") : "not_applicable",
      detail: usageStatuses
    },
    {
      name: "preflight_ref_present",
      status: providerBacked ? (hasPreflightRef ? "passed" : publishableMode ? "failed" : "warning") : "not_applicable",
      detail: preflightRefs
    },
    {
      name: "preflight_refs_exist",
      status: providerBacked
        ? !hasPreflightRef
          ? "not_applicable"
          : missingPreflightRefs.length === 0 ? "passed" : "failed"
        : "not_applicable",
      detail: missingPreflightRefs
    },
    {
      name: "approved_preflight_valid",
      status: providerBacked
        ? hasApprovedPreflight
          ? "passed"
          : publishableMode ? "failed" : "warning"
        : "not_applicable",
      detail: approvedPreflightInspections
    },
    {
      name: "transition_row_refs_exist",
      status: transitionRowRefs.length === 0
        ? "not_applicable"
        : missingTransitionRowRefs.length === 0 ? "passed" : "failed",
      detail: missingTransitionRowRefs
    },
    {
      name: "transition_row_batch_audit_ref_present",
      status: transitionRowRefs.length === 0
        ? "not_applicable"
        : transitionBatchAuditRefs.length > 0 ? "passed" : publishableMode ? "failed" : "warning",
      detail: transitionBatchAuditRefs
    },
    {
      name: "transition_row_batch_audit_refs_exist",
      status: transitionBatchAuditRefs.length === 0
        ? "not_applicable"
        : missingTransitionBatchAuditRefs.length === 0 ? "passed" : "failed",
      detail: missingTransitionBatchAuditRefs
    },
    {
      name: "research_declaration_refs_exist",
      status: researchDeclarationRefs.length === 0
        ? "not_applicable"
        : missingResearchDeclarationRefs.length === 0 ? "passed" : "failed",
      detail: missingResearchDeclarationRefs
    }
  ];

  const summarizer = report.schema === "social-cycle-run-report/v1"
    ? runSummarizer(reportPath)
    : { status: "not_applicable" };
  checks.push({
    name: "runtime_review_summarizer",
    status: summarizer.status === "passed" || summarizer.status === "not_applicable" ? summarizer.status : "failed",
    detail: summarizer.exit_code ?? ""
  });

  const failed = checks.filter((check) => check.status === "failed");
  const warnings = checks.filter((check) => check.status === "warning");
  const result = {
    schema: "minecraft-run-report-readiness/v1",
    report_path: reportPath,
    generated_at: (options.now ?? new Date()).toISOString(),
    provider_backed: Boolean(providerBacked),
    publishable_mode: publishableMode,
    checks,
    final_status: failed.length > 0 ? "failed" : warnings.length > 0 ? "warning" : "passed",
    report_claim_requirements: [
      "separate Recording verdict from Experiment verdict",
      "include a claim table with artifact refs",
      "for transition-row reports, separate observed_delta evidence from actor expected_outcome",
      "state whether transition-row-batch-audit/v1 or legibility-session scoring passed the relevant active-plan gate",
      "treat screenshots as review-only evidence",
      "state unsupported research, leaderboard, sociality, and budget claims explicitly"
    ]
  };

  const outputText = buildOutput({ jsonMode, result, checks, summarizer });

  return {
    result,
    outputText,
    exitCode: failed.length > 0 ? 1 : 0
  };
}

function isDirectRun() {
  return Boolean(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url));
}

if (isDirectRun()) {
  const { outputText, exitCode } = checkReportReadiness(process.argv.slice(2));
  console.log(outputText);
  process.exit(exitCode);
}
