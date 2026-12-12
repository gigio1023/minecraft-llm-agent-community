import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function findRepositoryRoot(startDir: string): string | null {
  let current = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(current, "SPEC.md")) &&
      fs.existsSync(path.join(current, "project-docs"))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

export function resolveRepositoryRef(repoRoot: string | null, ref: unknown) {
  if (!repoRoot || typeof ref !== "string" || ref.length === 0 || path.isAbsolute(ref)) {
    return null;
  }
  const resolved = path.resolve(repoRoot, ref);
  const relative = path.relative(repoRoot, resolved);
  if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
    return resolved;
  }
  return null;
}

function sha256File(filePath: string) {
  return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

type Report = { actor_workspace_root_dir?: string; run_id?: string; actor_id?: string };

function readArchiveRelocation(reportPath: string, report: Report, repoRoot: string | null) {
  const sidecarPath = path.join(path.dirname(reportPath), "report-archive-relocation.json");
  if (!fs.existsSync(sidecarPath)) {
    return {
      present: false,
      sidecar_path: sidecarPath,
      valid: true,
      errors: [],
      archived_actor_workspace_root: null,
      approved_preflight_path: null,
      value: null
    };
  }
  const errors: string[] = [];
  let value: unknown = null;
  try {
    value = JSON.parse(fs.readFileSync(sidecarPath, "utf8"));
  } catch (error) {
    errors.push(`cannot parse sidecar: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(value)) {
    errors.push("sidecar must be a JSON object");
  } else {
    const allowedKeys = new Set([
      "schema",
      "created_at",
      "report_ref",
      "report_sha256",
      "original_actor_workspace_root",
      "archived_actor_workspace_root_ref",
      "approved_preflight_ref"
    ]);
    const extraKeys = Object.keys(value).filter((key) => !allowedKeys.has(key));
    if (extraKeys.length > 0) {
      errors.push(`unknown sidecar fields: ${extraKeys.join(", ")}`);
    }
    if (value.schema !== "report-archive-relocation/v1") {
      errors.push("schema must be report-archive-relocation/v1");
    }
    if (typeof value.created_at !== "string" || !Number.isFinite(Date.parse(value.created_at))) {
      errors.push("created_at must be an ISO date-time");
    }
  }
  const reportRefPath = isRecord(value)
    ? resolveRepositoryRef(repoRoot, value.report_ref)
    : null;
  const archivedActorWorkspaceRoot = isRecord(value)
    ? resolveRepositoryRef(repoRoot, value.archived_actor_workspace_root_ref)
    : null;
  const approvedPreflightPath = isRecord(value)
    ? resolveRepositoryRef(repoRoot, value.approved_preflight_ref)
    : null;
  if (!repoRoot) {
    errors.push("repository root could not be found");
  }
  if (!reportRefPath || path.resolve(reportRefPath) !== path.resolve(reportPath)) {
    errors.push("report_ref must resolve to the checked report inside the repository");
  }
  if (!archivedActorWorkspaceRoot) {
    errors.push("archived_actor_workspace_root_ref must be a repository-relative path");
  }
  if (!approvedPreflightPath) {
    errors.push("approved_preflight_ref must be a repository-relative path");
  }
  if (isRecord(value) && value.original_actor_workspace_root !== report.actor_workspace_root_dir) {
    errors.push("original_actor_workspace_root must match the raw report");
  }
  if (isRecord(value) &&
    (typeof value.report_sha256 !== "string" || value.report_sha256 !== sha256File(reportPath))) {
    errors.push("report_sha256 does not match the raw report bytes");
  }
  return {
    present: true,
    sidecar_path: sidecarPath,
    valid: errors.length === 0,
    errors,
    archived_actor_workspace_root: archivedActorWorkspaceRoot,
    approved_preflight_path: approvedPreflightPath,
    value
  };
}

/** Resolve both agent skills against the same bytes and the same archived workspace. */
export function resolveReportWorkspace(reportPath: string, report: Report, root?: string) {
  const reportDir = path.dirname(reportPath);
  const repoRoot = root ?? findRepositoryRoot(reportDir);
  const archiveRelocation = readArchiveRelocation(reportPath, report, repoRoot);
  const originalActorWorkspaceRoot = path.resolve(
    reportDir,
    report.actor_workspace_root_dir ?? path.join("..", "data", "actors", "social-runs", report.run_id ?? "")
  );
  // A present but invalid sidecar must never send reviewers back to a stale workspace.
  const actorWorkspaceRoot = archiveRelocation.present
    ? archiveRelocation.valid ? archiveRelocation.archived_actor_workspace_root : null
    : originalActorWorkspaceRoot;
  const actorDir = actorWorkspaceRoot ? path.join(actorWorkspaceRoot, report.actor_id ?? "") : null;
  return { repoRoot, archiveRelocation, originalActorWorkspaceRoot, actorWorkspaceRoot, actorDir };
}
