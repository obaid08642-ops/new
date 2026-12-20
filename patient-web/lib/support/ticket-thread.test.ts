import { describe, expect, it } from "vitest";

import { parseTicketThread } from "./ticket-thread";

describe("parseTicketThread (audit5 F-08)", () => {
  it("maps the ticket thread: admin lines are the agent side, the patient's are the user side", () => {
    const out = parseTicketThread({
      subject: "Refund for order 12",
      status: "OPEN",
      thread: [
        { by: "patient-1", role: "patient", message: "Where is my refund?", at: "2026-12-01T10:00:00.000Z" },
        { by: "admin-9", role: "admin", message: "It lands in 3 days.", at: "2026-12-01T11:00:00.000Z" },
      ],
    });
    expect(out?.subject).toBe("Refund for order 12");
    expect(out?.status).toBe("OPEN");
    expect(out?.messages.map((m) => [m.from, m.text])).toEqual([["user", "Where is my refund?"], ["agent", "It lands in 3 days."]]);
    expect(out?.messages[0].time).toMatch(/^\d{2}:\d{2}$/);
  });

  it("unwraps a data envelope and skips empty or malformed lines", () => {
    const out = parseTicketThread({ data: { subject: "X", thread: [{ role: "patient", message: "" }, { role: "patient", message: "hi" }, null] } });
    expect(out?.messages).toHaveLength(1);
    expect(out?.messages[0].text).toBe("hi");
  });

  it("returns null for a payload that is not a ticket", () => {
    expect(parseTicketThread(null)).toBeNull();
    expect(parseTicketThread("nope")).toBeNull();
  });
});
