import { describe, expect, it } from "vitest";

import { PATCH } from "./route";

const request = (body: unknown) => new Request("https://web.test", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("security settings BFF (tombstone, owner decision 2026-12-11)", () => {
  it("the removed two-factor switch is gone: every PATCH is 410, nothing is forwarded", async () => {
    for (const body of [{ two_factor: true }, { two_factor: false }, { biometric: true }, {}]) {
      const response = await PATCH(request(body));
      expect(response.status).toBe(410);
      expect(await response.json()).toEqual({ message: "security_switch_removed" });
    }
  });
});
