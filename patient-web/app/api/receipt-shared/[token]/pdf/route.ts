import { getSharedInvoicePdf, isShareToken } from "@/lib/api/billing-server";

export const dynamic = "force-dynamic";

/** The PDF behind a share link (GET /billing/shared/:token/pdf). Public: the link is the credential. Never cached, never indexed. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };
  if (!isShareToken(token)) return new Response(null, { status: 404, headers });
  const upstream = await getSharedInvoicePdf(token);
  // W-23: every upstream status passes through as itself (a 401/403/500 is not a 502).
  if (!upstream.ok) return new Response(null, { status: upstream.status, headers });
  return new Response(upstream.body, { status: 200, headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="receipt.pdf"' } });
}
