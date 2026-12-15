import { describe, expect, it } from "vitest";
import { GET as apiCatalog, HEAD as apiCatalogHead } from "@/app/.well-known/api-catalog/route";
import { GET as openApi } from "@/app/.well-known/openapi.json/route";
import { GET as acp } from "@/app/.well-known/acp.json/route";
import { GET as ucp } from "@/app/.well-known/ucp/route";

/**
 * The Saudi commerce/catalogue discovery documents have no Egypt
 * rendering (api.nabd.plus catalogue endpoints, nabd.plus origin,
 * Moyasar checkout claim), so the Egypt host must never serve them —
 * 404 noindex, the llms.txt closed answer — while the Saudi host keeps
 * the shipped documents byte-for-byte.
 */
const docs: Array<[string, (req?: Request) => Response | Promise<Response>, string]> = [
  [".well-known/api-catalog", apiCatalog, "api.nabd.plus"],
  [".well-known/openapi.json", openApi, "api.nabd.plus"],
  [".well-known/acp.json", acp, "api.nabd.plus"],
  [".well-known/ucp", ucp, "nabd.plus"],
];

const req = (host: string) => new Request(`https://${host}/`, { headers: { host } });

describe("commerce discovery documents market scope", () => {
  it.each(docs)("%s: Egypt host is closed, never the Saudi document", async (_name, get) => {
    const res = await get(req("eg.nabd.plus"));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    const body = await res.text();
    expect(body).not.toMatch(/Moyasar|nabd\.plus/);
  });

  it.each(docs)("%s: Saudi host keeps the shipped document", async (_name, get, marker) => {
    const res = await get(req("nabd.plus"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(marker);
  });

  it.each(docs)("%s: no request (existing callers) keeps the shipped document", async (_name, get, marker) => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(marker);
  });

  it("api-catalog HEAD: Egypt host is closed, Saudi host answers", async () => {
    expect((await apiCatalogHead(req("eg.nabd.plus"))).status).toBe(404);
    expect((await apiCatalogHead(req("nabd.plus"))).status).toBe(200);
  });
});
