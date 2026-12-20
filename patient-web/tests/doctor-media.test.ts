import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/doctor-media/[doctorId]/[mediaId]/route";

const ctx = { params: Promise.resolve({ doctorId: "doc-1", mediaId: "med-1" }) };
const req = () => new Request("https://nabd.plus/api/doctor-media/doc-1/med-1", { headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.7, 198.51.100.9" } });

describe("doctor-media BFF redirect hardening (SEC-5 F4)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("never follows a redirect to a non-allowlisted or non-https host", async () => {
    for (const location of ["http://169.254.169.254/latest/meta-data/", "https://evil.example/x.jpg", "http://cdn.nabd.plus/x.jpg"]) {
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location } }));
      vi.stubGlobal("fetch", fetchMock);
      const res = await GET(req(), ctx);
      expect(res.status).toBe(404);
      expect(fetchMock).toHaveBeenCalledTimes(1); // the target was never fetched
    }
  });

  it("follows an allowlisted https image host with a timeout and passes the bytes on", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://cdn.nabd.plus/doc.jpg" } }))
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await GET(req(), ctx);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(fetchMock.mock.calls[1][1].redirect).toBe("manual");
    expect(fetchMock.mock.calls[1][1].signal).toBeInstanceOf(AbortSignal);
    // the backend call carries the proven client IP, not the spoofed prefix
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get("x-forwarded-for")).toBe("203.0.113.7");
  });

  it("forwards the explicit market choice cookie as x-market", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(new Uint8Array([1]), { status: 200, headers: { "content-type": "image/png" } }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await GET(new Request("https://nabd.plus/api/doctor-media/doc-1/med-1", { headers: { cookie: "nabd.market=EG" } }), ctx);
    expect(res.status).toBe(200);
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get("x-market")).toBe("EG");
  });

  it("refuses an oversized image body instead of buffering it", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(new Uint8Array([1]), {
      status: 200, headers: { "content-type": "image/jpeg", "content-length": String(16 * 1024 * 1024) },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await GET(req(), ctx);
    expect(res.status).toBe(502);
  });
});
