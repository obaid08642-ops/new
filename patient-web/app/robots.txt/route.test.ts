import { describe, expect, it } from "vitest";
import { GET, renderRobots } from "./route";

describe("robots.txt", () => {
  it("allows search and AI crawlers on public pages and keeps signed-in areas and /api out", async () => {
    const res = GET();
    expect(res.headers.get("content-type")).toContain("text/plain");
    const txt = await res.text();
    expect(txt).toBe(renderRobots());
    for (const bot of ["GPTBot", "ClaudeBot", "Google-Extended", "Applebot-Extended", "Amazonbot", "CCBot", "meta-externalagent", "PerplexityBot"]) {
      expect(txt).toContain(`User-agent: ${bot}`);
    }
    expect(txt).toContain("Content-Signal: search=yes, ai-input=yes, ai-train=yes");
    expect(txt).not.toMatch(/ai-train=no|search=no|ai-input=no|use=reference/);
    expect(txt).not.toMatch(/^Disallow: \/$/m);
    expect(txt).toMatch(/^Disallow: \/api\/$/m);
    expect(txt).toContain("Disallow: /ar/dashboard");
    expect(txt).toContain("Sitemap: https://nabd.plus/sitemap.xml");
    // every group of the file carries the signal
    const groups = txt.split(/\n\n/).filter((g) => g.includes("User-agent:"));
    for (const g of groups) expect(g).toContain("Content-Signal:");
  });

  it("Egypt host while unserved: disallow-all, never the Saudi allow policy or sitemap", async () => {
    const res = GET(new Request("https://eg.nabd.plus/robots.txt", { headers: { host: "eg.nabd.plus" } }));
    expect(res.status).toBe(200);
    const txt = await res.text();
    expect(txt).toMatch(/^User-agent: \*$/m);
    expect(txt).toMatch(/^Disallow: \/$/m);
    expect(txt).not.toMatch(/^Allow:/m);
    expect(txt).not.toContain("Sitemap:");
    expect(txt).not.toContain("nabd.plus/sitemap.xml");
    expect(txt).not.toContain("Content-Signal:");
  });

  it("Egypt host once served + feeds-ready: Egypt sitemap and ar/en trees only", () => {
    const txt = renderRobots("EG", {
      NEXT_PUBLIC_SERVED_SEO_MARKETS: "SA,EG",
      NEXT_PUBLIC_EG_SEO_FEEDS_READY: "yes",
    });
    expect(txt).toContain("Sitemap: https://eg.nabd.plus/sitemap.xml");
    expect(txt).not.toContain("Sitemap: https://nabd.plus/sitemap.xml");
    expect(txt).toContain("Disallow: /ar/dashboard");
    expect(txt).toContain("Disallow: /en/dashboard");
    expect(txt).not.toContain("/ur/");
    expect(txt).not.toContain("/hi/");
    expect(txt).not.toMatch(/^Disallow: \/$/m);
  });

  it("Saudi host stays the shipped document", async () => {
    const res = GET(new Request("https://nabd.plus/robots.txt", { headers: { host: "nabd.plus" } }));
    const txt = await res.text();
    expect(txt).toBe(renderRobots());
    expect(txt).toContain("Sitemap: https://nabd.plus/sitemap.xml");
    expect(txt).toContain("Disallow: /ur/dashboard");
  });
});
