import { NextResponse } from "next/server";
import { locales } from "@/lib/i18n";
import { SITEMAP_NS, hreflangLinks, localizedUrl } from "@/lib/seo";
import { getDisabledModules } from "@/lib/api/public-config-server";
import { visibleItems } from "@/lib/modules";
import { FEATURE_PAGES } from "@/lib/seo/feature-pages";

// 5 minutes (was a day): a module switched off in the admin leaves the sitemap within minutes (#953)
export const revalidate = 300;

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Static, indexable site entry points (per locale). */
export async function GET() {
  const all: Array<{ path: string; changefreq: string; priority: string; gate?: string }> = [
    { path: "", changefreq: "weekly", priority: "1.0" },
    { path: "/articles", changefreq: "daily", priority: "0.8" },
    { path: "/c", changefreq: "daily", priority: "0.9" },
    // W-28: indexable entry points that were missing from every sitemap.
    { path: "/map", changefreq: "weekly", priority: "0.7" },
    { path: "/medicine-catalog", changefreq: "daily", priority: "0.8" },
    { path: "/consultations/doctors", changefreq: "daily", priority: "0.8" },
    { path: "/diagnostics/labs", changefreq: "daily", priority: "0.8" },
    { path: "/diagnostics/radiology", changefreq: "daily", priority: "0.8" },
    { path: "/nursing/catalog", changefreq: "daily", priority: "0.7" },
    { path: "/consultations/specialties", changefreq: "weekly", priority: "0.7" },
    { path: "/diagnostics/packages", changefreq: "weekly", priority: "0.7" },
    { path: "/medicines/compare", changefreq: "monthly", priority: "0.5" },
    // Trust & legal pages (Phase 4 / G-7): public, indexable entry points that were in no sitemap.
    { path: "/about", changefreq: "monthly", priority: "0.5" },
    { path: "/contact", changefreq: "monthly", priority: "0.5" },
    { path: "/data-sources", changefreq: "monthly", priority: "0.5" },
    { path: "/methodology", changefreq: "monthly", priority: "0.5" },
    { path: "/editorial-policy", changefreq: "monthly", priority: "0.5" },
    { path: "/provider-info", changefreq: "monthly", priority: "0.5" },
    { path: "/terms", changefreq: "monthly", priority: "0.5" },
    { path: "/privacy", changefreq: "monthly", priority: "0.5" },
    { path: "/refund-policy", changefreq: "monthly", priority: "0.5" },
    { path: "/telehealth-consent", changefreq: "monthly", priority: "0.5" },
    // Only public, indexable pages: the signed-in hubs (/health, /family, /maternity, /nutrition,
    // /mental-health) answer noindex and /health, /family are disallowed in robots.ts.
    // The public feature pages; one leaves the sitemap when the module of its signed-in screen is switched off
    ...FEATURE_PAGES.map((feature) => ({ path: `/features/${feature.slug}`, changefreq: "monthly", priority: "0.6", gate: feature.cta })),
  ];
  const rows = visibleItems(all, (r) => r.gate ?? r.path, await getDisabledModules());
  const urls = locales.flatMap((locale) =>
    rows.map(
      (r) => `  <url><loc>${esc(localizedUrl(locale, r.path))}</loc>${hreflangLinks(r.path)}<changefreq>${r.changefreq}</changefreq><priority>${r.priority}</priority></url>`,
    ),
  );
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset ${SITEMAP_NS}>\n${urls.join("\n")}\n</urlset>`;
  return new NextResponse(xml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
