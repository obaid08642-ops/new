import { describe, expect, it } from "vitest";
import { parseSecuritySettings, parseSessions, parseStorageSummary } from "./settings";

describe("settings response guards", () => {
  it("keeps the biometric boolean only; a legacy two_factor is dropped, never surfaced", () => {
    expect(parseSecuritySettings({ biometric: true, two_factor: true, secret: "private" })).toEqual({ biometric: true });
  });
  it("drops session ids while keeping device and expiry metadata", () => {
    expect(parseSessions([{ id: "private-jti", device: "web", expires_in_seconds: 86400, access_token: "private" }])).toEqual([{ device: "web", expiresInSeconds: 86400 }]);
  });
  it("keeps storage metadata and drops unknown fields", () => {
    expect(parseStorageSummary({ used: "1 MB", total: "5 GB", items: [{ key: "medical_reports", val: "1 MB", pct: 2, base64: "private" }], patient_id: "private" })).toEqual({ used: "1 MB", total: "5 GB", items: [{ key: "medical_reports", value: "1 MB", percent: 2 }] });
  });
  it("issue 1585: keeps storage items by stable key and drops unknown or label-only rows", () => {
    expect(parseStorageSummary({ items: [{ key: "uploaded_prescriptions", val: "0.0 MB", pct: 0 }, { label: "الوصفات المرفوعة", val: "1 MB", pct: 1 }, { key: "other", val: "1 MB", pct: 1 }] }).items).toEqual([{ key: "uploaded_prescriptions", value: "0.0 MB", percent: 0 }]);
  });
});
