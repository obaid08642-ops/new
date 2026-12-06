import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// No DOM here: effects run at once during a server render (the pattern of
// tests/anonymous-no-401-fetch.test.tsx), which is enough to capture the
// tools the provider registers and invoke them against a stubbed fetch.
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), useEffect: (effect: () => void) => { effect(); } }));

import { WebMcpProvider } from "@/components-next/web-mcp-provider";

/**
 * D-2: the WebMCP tools run in the browser and used to fetch same-origin
 * relative `/api/v1/...` URLs — the web origin serves no such rewrite, so
 * all five tools 404'd. They must call the public backend origin
 * (NEXT_PUBLIC_API_URL, default https://api.nabd.plus) with the /api/v1
 * prefix, where the routes exist on the backend.
 */
describe("WebMCP tools call the backend origin, not the web origin", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let nav: Record<string, unknown>;

  beforeEach(() => {
    fetchMock = vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    nav = {};
    vi.stubGlobal("window", { navigator: nav });
  });
  afterEach(() => vi.unstubAllGlobals());

  async function toolsByName() {
    renderToStaticMarkup(<WebMcpProvider locale="en" />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const modelContext = (nav as any).modelContext;
    expect(modelContext).toBeTruthy();
    const tools = modelContext.getTools() as Array<{ name: string; execute: (input: any) => Promise<unknown> }>;
    return new Map(tools.map((t) => [t.name, t]));
  }

  it("registers all five tools", async () => {
    const tools = await toolsByName();
    expect([...tools.keys()].sort()).toEqual([
      "browse_categories",
      "find_doctors",
      "get_diagnostics_tests",
      "get_nursing_services",
      "search_medicines",
    ]);
  });

  it.each([
    ["search_medicines", { query: "panadol" }, "https://api.nabd.plus/api/v1/public/products/search?q=panadol&locale=en"],
    ["browse_categories", {}, "https://api.nabd.plus/api/v1/public/categories/en"],
    ["find_doctors", {}, "https://api.nabd.plus/api/v1/doctors?locale=en"],
    ["get_diagnostics_tests", {}, "https://api.nabd.plus/api/v1/labs/services?locale=en"],
    ["get_nursing_services", {}, "https://api.nabd.plus/api/v1/home-care/services?locale=en"],
  ])("%s fetches %s", async (name, input, expectedUrl) => {
    const tools = await toolsByName();
    fetchMock.mockClear();
    const result = (await tools.get(name)!.execute(input)) as { success: boolean };
    expect(result.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toBe(expectedUrl);
    expect(url.startsWith("/api/v1")).toBe(false);
  });
});
