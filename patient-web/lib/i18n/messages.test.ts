import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import ar from "@/messages/ar.json";
import bn from "@/messages/bn.json";
import en from "@/messages/en.json";
import fil from "@/messages/fil.json";
import hi from "@/messages/hi.json";
import ur from "@/messages/ur.json";
import { getGlobalNotFoundCopy } from "./global-notfound";

describe("patient web messages", () => {
  it("keeps Arabic and English namespaces aligned for the web core", () => {
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
    for (const namespace of ["Shared", "Home", "Login", "Dashboard", "Metadata", "NotFound"] as const) {
      expect(Object.keys(ar[namespace]).sort()).toEqual(Object.keys(en[namespace]).sort());
    }
  });

  it("provides translated core namespaces for every supported mobile locale", () => {
    for (const messages of [ur, hi, bn, fil]) {
      for (const namespace of ["Shared", "Home", "Login", "Dashboard", "Metadata", "NotFound", "RouteState"] as const) {
        expect(Object.keys(messages[namespace]).sort()).toEqual(Object.keys(en[namespace]).sort());
      }
    }
  });

  it("keeps every private patient-page namespace structurally translated in the four additional locales", () => {
    const privateNamespaces = [
      "Orders",
      "Appointments",
      "Medicines",
      "Diagnostics",
      "HomeCare",
      "FamilyWeb",
      "Notifications",
      "Health",
      "Prescriptions",
      "Reminders",
      "Profile"
    ] as const;

    for (const messages of [ur, hi, bn, fil]) {
      for (const namespace of privateNamespaces) {
        expect(Object.keys(messages[namespace]).sort()).toEqual(Object.keys(en[namespace]).sort());
      }
    }
  });

  it("keeps the public catalogue namespace structurally translated in the four additional locales", () => {
    for (const messages of [ur, hi, bn, fil]) {
      expect(Object.keys(messages.PublicMedicines).sort()).toEqual(Object.keys(en.PublicMedicines).sort());
    }
  });

  it("keeps EVERY namespace at full leaf-key parity in all six locales (W-24)", () => {
    // The named-namespace checks above covered ~19 of 82 namespaces: a key added anywhere else in ar/en
    // only would have passed and rendered the raw key for ur/hi/bn/fil patients. This is the whole
    // catalogue: identical leaf-key sets everywhere, and no empty string values.
    const flatten = (value: unknown, prefix = "", out = new Map<string, unknown>()) => {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
      } else {
        out.set(prefix, value);
      }
      return out;
    };
    const reference = flatten(en);
    const referenceKeys = [...reference.keys()].sort();
    for (const [name, messages] of Object.entries({ ar, ur, hi, bn, fil })) {
      const flat = flatten(messages);
      expect([...flat.keys()].sort(), name).toEqual(referenceKeys);
      for (const [key, value] of flat) {
        if (typeof value === "string") expect(value.trim().length, `${name}:${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("does not leave raw loading labels or backend messages in the visible core", async () => {
    const [loading, loginForm] = await Promise.all([
      readFile(new URL("../../app/[locale]/dashboard/loading.tsx", import.meta.url), "utf8"),
      readFile(new URL("../../components-next/login-form.tsx", import.meta.url), "utf8")
    ]);
    expect(loading).not.toContain('aria-label="Loading"');
    expect(loginForm).not.toContain("setMessage(payload.message");
    expect(loginForm).toContain("onChange={(event) => setPassword(event.target.value)}");
  });

  it("uses a deliberate Arabic-safe default for global 404 and honors the English locale header", () => {
    expect(getGlobalNotFoundCopy("en")).toEqual({ locale: "en", copy: en.NotFound, dir: "ltr" });
    expect(getGlobalNotFoundCopy("ar")).toEqual({ locale: "ar", copy: ar.NotFound, dir: "rtl" });
    expect(getGlobalNotFoundCopy("ur")).toEqual({ locale: "ur", copy: ur.NotFound, dir: "rtl" });
    expect(getGlobalNotFoundCopy(null)).toEqual({ locale: "ar", copy: ar.NotFound, dir: "rtl" });
  });
});
