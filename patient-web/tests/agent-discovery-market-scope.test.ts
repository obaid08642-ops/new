import { describe, expect, it } from "vitest";
import { GET as aiTxt } from "@/app/ai.txt/route";
import { GET as authMd } from "@/app/auth.md/route";
import { GET as bookingSkill } from "@/app/agent-skills/booking/skill.md/route";
import { GET as orderingSkill } from "@/app/agent-skills/ordering/skill.md/route";
import { GET as publicContentSkill } from "@/app/agent-skills/public-content/skill.md/route";
import { GET as agentCard } from "@/app/.well-known/agent-card.json/route";
import { GET as aiCatalog } from "@/app/.well-known/ai-catalog.json/route";
import { GET as serverCard } from "@/app/.well-known/mcp/server-card.json/route";
import { GET as skillsIndex } from "@/app/.well-known/agent-skills/index.json/route";

/**
 * The Saudi agent-discovery documents have no Egypt rendering (SFDA /
 * SAR / Moyasar / PDPL claims, nabd.plus URLs), so the Egypt host must
 * never serve them — 404 noindex, the llms.txt closed answer — while
 * the Saudi host keeps the shipped documents byte-for-byte.
 */
const docs: Array<[string, (req?: Request) => Response | Promise<Response>, string]> = [
  ["ai.txt", aiTxt, "/llms.txt"],
  ["auth.md", authMd, "Moyasar"],
  ["agent-skills/booking", bookingSkill, "SAR"],
  ["agent-skills/ordering", orderingSkill, "SFDA"],
  ["agent-skills/public-content", publicContentSkill, "nabd.plus/llms.txt"],
  [".well-known/agent-card.json", agentCard, "Saudi"],
  [".well-known/ai-catalog.json", aiCatalog, "Saudi"],
  [".well-known/mcp/server-card.json", serverCard, "Saudi"],
  [".well-known/agent-skills/index.json", skillsIndex, "SFDA"],
];

const req = (host: string) => new Request(`https://${host}/`, { headers: { host } });

describe("agent-discovery documents market scope", () => {
  it.each(docs)("%s: Egypt host is closed, never the Saudi document", async (_name, get) => {
    const res = await get(req("eg.nabd.plus"));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    const body = await res.text();
    expect(body).not.toMatch(/Saudi|SFDA|Moyasar|SAR|PDPL|nabd\.plus/);
  });

  it.each(docs)("%s: Saudi host stays the shipped document", async (_name, get, marker) => {
    const res = await get(req("nabd.plus"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(marker);
  });

  it("Egypt stays closed even if the served/feeds flags flip (no Egypt rendering exists yet)", async () => {
    const prevServed = process.env.NEXT_PUBLIC_SERVED_SEO_MARKETS;
    const prevFeeds = process.env.NEXT_PUBLIC_EG_SEO_FEEDS_READY;
    process.env.NEXT_PUBLIC_SERVED_SEO_MARKETS = "SA,EG";
    process.env.NEXT_PUBLIC_EG_SEO_FEEDS_READY = "yes";
    try {
      for (const [, get] of docs) {
        expect((await get(req("eg.nabd.plus"))).status).toBe(404);
      }
    } finally {
      if (prevServed === undefined) delete process.env.NEXT_PUBLIC_SERVED_SEO_MARKETS;
      else process.env.NEXT_PUBLIC_SERVED_SEO_MARKETS = prevServed;
      if (prevFeeds === undefined) delete process.env.NEXT_PUBLIC_EG_SEO_FEEDS_READY;
      else process.env.NEXT_PUBLIC_EG_SEO_FEEDS_READY = prevFeeds;
    }
  });
});
