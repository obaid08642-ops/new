import { seoMarketForHost } from "@/lib/seo-market";

/**
 * Market gate for the Saudi agent-discovery documents (ai.txt, auth.md,
 * agent-skills/*, .well-known/agent-card.json, ai-catalog.json,
 * agent-skills/index.json, mcp/server-card.json).
 *
 * Unlike llms.txt and robots.txt, these documents have no Egypt
 * rendering: they describe the Saudi service by name — SFDA prescription
 * and pricing rules, SAR reference prices, Moyasar payment, Saudi PDPL,
 * six-language catalogue queries, nabd.plus URLs. Serving them on the
 * Egypt host would publish Saudi regulatory and payment claims as the
 * Egypt surface, which the EG-5/EG-9 host gates exist to prevent.
 *
 * So the Egypt host answers 404 noindex (the llms.txt closed answer),
 * fail-closed: even the served + feeds-ready flip does not open them,
 * because that flip does not make Saudi claims Egyptian. Egypt versions
 * are authored in their own slice when Egypt's agent surface is real;
 * the gate lifts per document then. Every other host — the Saudi
 * surface — is untouched byte-for-byte.
 */
export function saudiAgentDocumentClosedForHost(req?: Request): Response | null {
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
