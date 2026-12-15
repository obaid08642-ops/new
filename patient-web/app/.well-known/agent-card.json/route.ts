import { NextResponse } from "next/server";
import { saudiAgentDocumentClosedForHost } from "@/lib/seo/agent-discovery-gate";

const origin = (process.env.NEXT_PUBLIC_SITE_ORIGIN || "https://nabd.plus").replace(/\/$/, "");
const mcp = (process.env.NEXT_PUBLIC_MCP_URL || "https://mcp.nabd.plus").replace(/\/$/, "");

/**
 * A2A Protocol Agent Card (RFC / A2A Protocol Specification)
 * Defines agent identity, supported interfaces, capabilities, and skills.
 */
const agentCard = {
  $schema: "https://a2a-protocol.org/schemas/v1/agent-card.json",
  name: "Nabd Plus AI Health Assistant",
  version: "1.0.0",
  // i18n-ok: machine-readable discovery metadata for agents and API clients (English by design), not shown to patients
  description: "Accredited Saudi digital healthcare discovery and booking agent assistant providing verified medicine search, consultation booking, lab diagnostics, and home nursing services.",
  provider: {
    name: "Nabd Plus",
    url: origin,
  },
  supportedInterfaces: [
    {
      protocol: "https",
      url: `${mcp}/api/v1/mcp`,
      transport: "json-rpc",
    },
    {
      protocol: "https",
      url: `${origin}/.well-known/ai-catalog.json`,
      transport: "rest",
    }
  ],
  capabilities: [
    "medicine_search",
    "doctor_search",
    "diagnostics_booking",
    "home_nursing_booking"
  ],
  skills: [
    {
      id: "urn:air:nabd.plus:skill:medicine-ordering",
      name: "Medicine Ordering and Availability",
      // i18n-ok: machine-readable discovery metadata for agents and API clients (English by design), not shown to patients
      description: "Search SFDA-compliant pharmaceutical products, therapeutic alternatives, and public pricing ceilings.",
      url: `${origin}/agent-skills/ordering/skill.md`
    },
    {
      id: "urn:air:nabd.plus:skill:healthcare-booking",
      name: "Healthcare Service Booking",
      // i18n-ok: machine-readable discovery metadata for agents and API clients (English by design), not shown to patients
      description: "Discover verified doctors, schedule clinic and teleconsultation appointments, and reserve home nursing visits.",
      url: `${origin}/agent-skills/booking/skill.md`
    },
    {
      id: "urn:air:nabd.plus:skill:public-content",
      name: "Public Content Discovery",
      // i18n-ok: machine-readable discovery metadata for agents and API clients (English by design), not shown to patients
      description: "Read published medical articles, healthcare catalogs, and verified clinic network boundaries.",
      url: `${origin}/agent-skills/public-content/skill.md`
    }
  ],
  documentation: `${origin}/auth.md`,
  privacyPolicy: `${origin}/ar/privacy`
} as const;

export function GET(req?: Request) {
  const closed = saudiAgentDocumentClosedForHost(req);
  if (closed) return closed;
  return NextResponse.json(agentCard, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Cache-Control": "public, max-age=900, stale-while-revalidate=3600",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
