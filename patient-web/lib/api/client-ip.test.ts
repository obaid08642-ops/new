import { describe, expect, it } from "vitest";
import { clientIpHeaders, trustedClientIp, trustedProxyHops } from "./client-ip";

describe("trusted client IP (SEC-5 F6)", () => {
  it("takes the address our proxies appended, not the client-supplied prefix", () => {
    // client sent "1.2.3.4", Cloudflare appended the real client, nginx appended the CF edge.
    expect(trustedClientIp("1.2.3.4, 203.0.113.7, 198.51.100.9", 2)).toBe("203.0.113.7");
    // rotating the spoofed prefix does not change the bucket
    expect(trustedClientIp("9.9.9.9, 203.0.113.7, 198.51.100.9", 2)).toBe("203.0.113.7");
    expect(trustedClientIp("203.0.113.7, 198.51.100.9", 2)).toBe("203.0.113.7");
  });

  it("forwards nothing when the chain is shorter than the trusted hops (unprovable)", () => {
    expect(trustedClientIp("203.0.113.7", 2)).toBeNull();
    expect(trustedClientIp("", 2)).toBeNull();
    expect(trustedClientIp(null, 2)).toBeNull();
    expect(clientIpHeaders("203.0.113.7", 2)).toEqual({});
  });

  it("rejects a non-IP in the trusted window and honours IPv6", () => {
    expect(trustedClientIp("not-an-ip, 198.51.100.9", 2)).toBeNull();
    expect(trustedClientIp("2001:db8::1, 198.51.100.9", 2)).toBe("2001:db8::1");
    expect(trustedClientIp("999.1.1.1, 198.51.100.9", 2)).toBeNull();
  });

  it("one trusted hop takes the last entry; zero hops forwards nothing", () => {
    expect(trustedClientIp("1.2.3.4, 203.0.113.7", 1)).toBe("203.0.113.7");
    expect(trustedClientIp("203.0.113.7", 0)).toBeNull();
  });

  it("hop count defaults to 2 (Cloudflare + nginx) and is clamped", () => {
    expect(trustedProxyHops({})).toBe(2);
    expect(trustedProxyHops({ PATIENT_WEB_TRUSTED_PROXY_HOPS: "1" })).toBe(1);
    expect(trustedProxyHops({ PATIENT_WEB_TRUSTED_PROXY_HOPS: "99" })).toBe(5);
    expect(trustedProxyHops({ PATIENT_WEB_TRUSTED_PROXY_HOPS: "x" })).toBe(2);
  });

  it("emits a single-entry X-Forwarded-For for the backend", () => {
    expect(clientIpHeaders("1.2.3.4, 203.0.113.7, 198.51.100.9", 2)).toEqual({ "x-forwarded-for": "203.0.113.7" });
  });
});
