import { seoMarketForHost } from "@/lib/seo-market";

/**
 * Market gate for the Saudi commerce/catalogue discovery documents
 * (.well-known/api-catalog, openapi.json, acp.json, ucp).
 *
 * These documents advertise the Saudi API surface by name — api.nabd.plus
 * catalogue endpoints, the nabd.plus origin, and (acp.json) checkout
 * confirmation on Nabd Plus itself via Moyasar. They have no Egypt
 * rendering: serving them on the Egypt host would publish the Saudi
 * catalogue/commerce surface as Egypt's, the leak the EG-5/EG-9 host
 * gates and the agent-discovery gate exist to prevent, while Egypt is
 * draft/unserved.
 *
 * So the Egypt host answers 404 noindex (the llms.txt closed answer),
 * fail-closed: even the served + feeds-ready flip does not open them,
 * because that flip does not make Saudi API/commerce claims Egyptian.
 * Egypt versions are authored in their own slice when Egypt's agent
 * commerce surface is real; the gate lifts per document then. Every
 * other host — the Saudi surface — is untouched byte-for-byte.
 *
 * OAuth metadata (.well-known/oauth-*) is deliberately NOT gated here:
 * it is backend-issued and load-bearing for the MCP sign-in flow, and
 * needs its own market decision.
 */
export function saudiCommerceDocumentClosedForHost(req?: Request): Response | null {
  if (seoMarketForHost(req?.headers.get("host")) !== "EG") return null;
  return new Response("Not found", {
    status: 404,
    headers: {
      "X-Robots-Tag": "noindex",
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
