import { afterEach, describe, expect, it, vi } from "vitest";

const hint = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/lib/auth/session-hint", () => ({ readSessionHintFromDocument: () => hint.value }));

import { syncProfileLocale } from "./sync-locale";

describe("syncProfileLocale (audit6 W-15)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    hint.value = null;
  });

  it("PATCHes the display profile with the chosen locale when a session exists", () => {
    hint.value = { kind: "user", id: "patient-1", isGuest: false };
    const doFetch = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", doFetch);
    syncProfileLocale("ur");
    expect(doFetch).toHaveBeenCalledTimes(1);
    const [url, init] = doFetch.mock.calls[0];
    expect(url).toBe("/api/patient/users/me");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ locale: "ur" });
  });

  it("sends nothing for an anonymous visitor or when the hint is absent", () => {
    const doFetch = vi.fn();
    vi.stubGlobal("fetch", doFetch);
    hint.value = { kind: "anonymous" };
    syncProfileLocale("en");
    hint.value = null;
    syncProfileLocale("en");
    expect(doFetch).not.toHaveBeenCalled();
  });

  it("never throws when the write fails", async () => {
    hint.value = { kind: "user", id: "patient-1", isGuest: true };
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(() => syncProfileLocale("hi")).not.toThrow();
    await Promise.resolve();
  });
});
