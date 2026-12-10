export async function GET() {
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
