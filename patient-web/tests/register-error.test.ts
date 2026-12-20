import { describe, expect, it } from "vitest";
import { convertGuestErrorMessage, convertOtpRequestErrorMessage, normalizeOtpCode, registerErrorMessage } from "@/components-next/register-form";
const t = (key: string) => key;
describe("registerErrorMessage", () => {
  it("names the password rule on a 400 caused by the password length", () => expect(registerErrorMessage(t, 400, true)).toBe("errPassword"));
  it("keeps the generic text for other 400s", () => expect(registerErrorMessage(t, 400)).toBe("invalid"));
});
describe("convert-guest OTP leg (SEC-3b)", () => {
  it("normalizes Arabic-Indic digits and strips everything else", () => {
    expect(normalizeOtpCode("١٢٣٤٥٦")).toBe("123456");
    expect(normalizeOtpCode("code: 482-913")).toBe("482913");
    expect(normalizeOtpCode("1234567")).toBe("123456");
    expect(normalizeOtpCode("")).toBe("");
  });
  it("names why the code was not sent", () => {
    expect(convertOtpRequestErrorMessage(t, 503, "otp_no_channel")).toBe("otpNoChannel");
    expect(convertOtpRequestErrorMessage(t, 409, "identifier_already_registered")).toBe("alreadyRegistered");
    expect(convertOtpRequestErrorMessage(t, 429)).toBe("rateLimited");
    expect(convertOtpRequestErrorMessage(t, 502)).toBe("unavailable");
    expect(convertOtpRequestErrorMessage(t, 400)).toBe("otpSendFailed");
  });
  it("names why conversion refused, otp_required first", () => {
    expect(convertGuestErrorMessage(t, 400, "otp_required")).toBe("otpWrong");
    expect(convertGuestErrorMessage(t, 401)).toBe("otpSessionExpired");
    expect(convertGuestErrorMessage(t, 409)).toBe("alreadyRegistered");
    expect(convertGuestErrorMessage(t, 429)).toBe("rateLimited");
    expect(convertGuestErrorMessage(t, 400, "password_compromised")).toBe("errPasswordCompromised");
  });
});
