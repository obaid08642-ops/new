import test from "node:test";
import assert from "node:assert/strict";
import { parseAuditReport } from "./audit_gate.mjs";

// Phase 1 item 13 (2026-12-12): a refused registry audit must never read as clean.
test("npm registry error payload throws instead of reading as 0 vulnerabilities", () => {
  const refused = {
    message: "403 Forbidden - POST https://registry.npmjs.org/-/npm/v1/security/audits/quick - policy_denied",
    statusCode: 403,
    error: { summary: "", detail: "" },
  };
  assert.throws(() => parseAuditReport(refused, false), /no vulnerabilities section.*403 Forbidden/);
});

test("missing or malformed sections throw for npm and pnpm", () => {
  assert.throws(() => parseAuditReport({}, false), /no vulnerabilities section/);
  assert.throws(() => parseAuditReport({ vulnerabilities: [] }, false), /no vulnerabilities section/);
  assert.throws(() => parseAuditReport({ vulnerabilities: { x: "high" } }, false), /malformed npm vulnerability entry: x/);
  assert.throws(() => parseAuditReport(null, false), /not a JSON object/);
  assert.throws(() => parseAuditReport({ error: { code: "ERR_PNPM_AUDIT_BAD_RESPONSE" } }, true), /no advisories section/);
  assert.throws(() => parseAuditReport({ advisories: { 1: { severity: "high" } } }, true), /malformed pnpm advisory entry/);
});

test("a well-formed clean npm report is an empty map, not an error", () => {
  const clean = { vulnerabilities: {}, metadata: { vulnerabilities: { total: 0 } } };
  assert.deepEqual([...parseAuditReport(clean, false)], []);
});

test("high/critical are kept at the worst severity; lower severities are ignored", () => {
  const report = {
    vulnerabilities: {
      nodemailer: { severity: "high" },
      mongoose: { severity: "critical" },
      mongodb: { severity: "critical" },
      minor: { severity: "moderate" },
      low: { severity: "low" },
    },
  };
  assert.deepEqual(Object.fromEntries(parseAuditReport(report, false)), {
    nodemailer: "high",
    mongoose: "critical",
    mongodb: "critical",
  });
  const pnpmReport = {
    advisories: {
      1: { module_name: "next", severity: "high" },
      2: { module_name: "next", severity: "critical" },
      3: { module_name: "other", severity: "low" },
    },
  };
  assert.deepEqual(Object.fromEntries(parseAuditReport(pnpmReport, true)), { next: "critical" });
});
