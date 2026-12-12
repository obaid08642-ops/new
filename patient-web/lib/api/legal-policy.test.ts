import { afterEach, describe, expect, it, vi } from "vitest";
import { readLegalPolicy } from "./legal-policy";
import { PublicDataUnavailableError } from "./public-unavailable";

/** A-48 web half: an explicit non-launch market reads its own legal text, or none - never the Saudi one. */
function stubFetch(status: number, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("reading a legal policy for an explicit market", () => {
  it("another market: x-market rides along, nothing enters the shared cache, its own text is returned", async () => {
    const fetchMock = stubFetch(200, { content: "نص مصر", version: 1, market_id: "EG" });
    expect(await readLegalPolicy("patient_terms", "ar", "EG")).toEqual({ content: "نص مصر", version: 1, market_id: "EG" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/legal/policy/patient_terms?lang=ar");
    expect(init.headers["x-market"]).toBe("EG");
    expect(init.cache).toBe("no-store");
    expect(init.next).toBeUndefined();
  });

  it("an answer stamped for a different market is refused, not shown", async () => {
    stubFetch(200, { content: "النص السعودي", version: 3, market_id: "SA" });
    expect(await readLegalPolicy("patient_terms", "ar", "EG")).toBeNull();
    stubFetch(200, { content: "unstamped", version: 3 });
    expect(await readLegalPolicy("patient_terms", "ar", "EG")).toBeNull();
  });

  it("a market with no published text (Egypt draft: market_not_available) is an honest null", async () => {
    stubFetch(400, { code: "market_not_available" });
    expect(await readLegalPolicy("patient_terms", "ar", "EG")).toBeNull();
  });

  it("an outage throws, so the page keeps its last good copy instead of caching an empty one", async () => {
    stubFetch(503, null);
    await expect(readLegalPolicy("patient_terms", "ar", "EG")).rejects.toBeInstanceOf(PublicDataUnavailableError);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("down")));
    await expect(readLegalPolicy("patient_terms", "ar", "EG")).rejects.toBeInstanceOf(PublicDataUnavailableError);
  });

  it("no choice and the launch market keep the shared cached read, with no hint sent", async () => {
    for (const market of [undefined, null, "SA", "malformed"]) {
      const fetchMock = stubFetch(200, { content: "النص السعودي", version: 3, market_id: "SA" });
      expect((await readLegalPolicy("patient_terms", "ar", market))?.content).toBe("النص السعودي");
      const [, init] = fetchMock.mock.calls[0];
      expect(init.headers["x-market"]).toBeUndefined();
      expect(init.next).toEqual({ revalidate: 3600 });
      expect(init.cache).toBeUndefined();
    }
  });
});
