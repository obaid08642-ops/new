import { saudiAgentDocumentClosedForHost } from "@/lib/seo/agent-discovery-gate";

export async function GET(req?: Request) {
  const closed = saudiAgentDocumentClosedForHost(req);
  if (closed) return closed;
  const body = [
    "# Nabd Plus — AI usage",
    "Preferred machine-readable catalog: /llms.txt",
    "Agent discovery: /.well-known/ai-catalog.json, /.well-known/agent-card.json, /.well-known/openapi.json",
    "Public indexable surfaces are listed in /llms.txt and /sitemap.xml.",
    "MCP: public catalogue tools are anonymous; ordering/booking tools require patient OAuth sign-in (PKCE) and the patient confirms and pays on Nabd Plus. Private patient APIs require session cookies.",
  ].join("\n");
  return new Response(`${body}\n`, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  });
}
