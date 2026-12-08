import { describe, expect, it } from "vitest";
import { MAX_PASSWORD_BYTES, MIN_PASSWORD_LENGTH, passwordByteLength, registerProblem, validIdentifier } from "@/lib/auth/password-rule";

const ok = { name: "Sara", identifier: "sara@example.com", password: "long-enough-1", confirm: "long-enough-1" };
describe("registerProblem", () => {
  it("accepts a complete form", () => expect(registerProblem(ok, true)).toBeNull());
  it("the password minimum is 8 (owner decision 2026-10-24)", () => {
    expect(registerProblem({ ...ok, password: "Ab1!xyz", confirm: "Ab1!xyz" }, true)).toBe("errPassword");
    expect(registerProblem({ ...ok, password: "Ab1!xyzq", confirm: "Ab1!xyzq" }, true)).toBeNull();
  });
  it("names the first broken rule", () => {
    expect(registerProblem({ ...ok, name: "S" }, true)).toBe("errName");
    expect(registerProblem({ ...ok, identifier: "ab" }, true)).toBe("errIdentifier");
    expect(registerProblem({ ...ok, password: "short", confirm: "short" }, true)).toBe("errPassword");
    expect(registerProblem({ ...ok, confirm: "different-pass" }, true)).toBe("errMismatch");
    expect(registerProblem(ok, false)).toBe("errAgree");
  });
  it("uses a minimum of 8 (owner decision 2026-10-24), the same everywhere", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(8);
    expect(registerProblem({ ...ok, password: "1234567", confirm: "1234567" }, true)).toBe("errPassword");
    expect(registerProblem({ ...ok, password: "12345678", confirm: "12345678" }, true)).toBeNull();
  });
  it("mirrors the backend's 72-BYTE password ceiling (W-12), not a character count", () => {
    expect(MAX_PASSWORD_BYTES).toBe(72);
    const at72 = "a".repeat(72);
    expect(registerProblem({ ...ok, password: at72, confirm: at72 }, true)).toBeNull();
    const at73 = "a".repeat(73);
    expect(registerProblem({ ...ok, password: at73, confirm: at73 }, true)).toBe("errPasswordLong");
    // 40 Arabic characters are 80 UTF-8 bytes: under any character cap, over the backend's byte cap.
    const arabic = "ك".repeat(40);
    expect(passwordByteLength(arabic)).toBe(80);
    expect(registerProblem({ ...ok, password: arabic, confirm: arabic }, true)).toBe("errPasswordLong");
  });
  it("refuses identifiers that can never be verified (W-16)", () => {
    expect(validIdentifier("sara@example.com")).toBe(true);
    expect(validIdentifier("+966 55 123 4567")).toBe(true);
    expect(validIdentifier("0551234567")).toBe(true);
    expect(validIdentifier("abc")).toBe(false);
    expect(validIdentifier("sara@")).toBe(false);
    expect(validIdentifier("sara@example")).toBe(false);
    expect(validIdentifier("12")).toBe(false);
    expect(registerProblem({ ...ok, identifier: "abc" }, true)).toBe("errIdentifier");
  });
});
