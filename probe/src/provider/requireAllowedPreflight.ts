import { readFileSync } from "node:fs";

import { defaultProviderQuotaPolicies } from "./providerQuotaPolicies.js";

type ProviderPlan = {
  preflightPath?: string;
  providerId: string;
  model: string;
  geminiModelRotation?: readonly string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sameQuotaWindow(window: unknown, issued: Date, now: Date): boolean {
  if (window === "pacific_day") {
    const day = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles" });
    return day.format(issued) === day.format(now);
  }
  // Minute-only policies have no daily or monthly reset window in the preflight schema.
  if (window !== undefined && window !== "calendar_month_utc" && window !== "utc_day") {
    return false;
  }
  const length = window === "calendar_month_utc" ? 7 : window === "utc_day" ? 10 : 16;
  return issued.toISOString().slice(0, length) === now.toISOString().slice(0, length);
}

/** Reject the whole plan before starting a live run, including rotated or fallback models. */
export function requireAllowedPreflight(plan: ProviderPlan, now = new Date()): void {
  if (!plan.preflightPath) {
    throw new Error("Provider-backed runs require --preflight <json>");
  }
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(plan.preflightPath, "utf8"));
  } catch {
    throw new Error("Cannot read the provider preflight JSON");
  }
  if (!isRecord(data) || data.schema !== "provider-quota-preflight/v1") {
    throw new Error("Expected a provider-quota-preflight/v1 artifact");
  }
  if (data.final_status !== "allowed") {
    throw new Error(`Provider preflight is ${data.final_status ?? "missing final_status"}`);
  }
  const results: unknown = data.results;
  if (!Array.isArray(results) || results.length === 0 ||
    results.some((row) => !isRecord(row) || row.status !== "allowed")) {
    throw new Error("Provider preflight requires an allowed result for every candidate");
  }
  const issued = typeof data.generated_at === "string" ? new Date(data.generated_at) : null;
  if (!issued || !Number.isFinite(issued.getTime()) || issued > now) {
    throw new Error("Invalid provider preflight timestamp");
  }
  const models = new Set([plan.model]);
  if (plan.providerId === "gemini-api") {
    for (const model of plan.geminiModelRotation ?? []) {
      if (model.trim()) models.add(model.trim());
    }
  }
  const policies = defaultProviderQuotaPolicies();
  for (const model of models) {
    const result = results.find((row) => row.providerId === plan.providerId && row.model === model);
    if (!result) {
      throw new Error(`Provider preflight does not include ${plan.providerId}:${model}`);
    }
    if (!Array.isArray(result.quota_checks) || !result.quota_checks.length) {
      throw new Error("Provider preflight lacks quota checks");
    }
    for (const check of result.quota_checks) {
      if (!isRecord(check) || check.mode !== "enforce" || check.status !== "allowed") {
        throw new Error("Every quota check must be enforced and allowed");
      }
      if (!sameQuotaWindow(check.reset_window, issued, now)) {
        throw new Error("Refresh the provider preflight for the current quota window");
      }
    }
    const requiresApproval = plan.providerId === "openai-api" || policies.some((policy) =>
      policy.provider_id === plan.providerId && policy.model === model && policy.requires_operator_approval
    );
    if (requiresApproval && (!isRecord(data.approval) || data.approval.operator_approved !== true ||
      typeof data.approval.approval_note !== "string" || !data.approval.approval_note.trim())) {
      throw new Error("Provider preflight lacks the required operator approval");
    }
  }
}
