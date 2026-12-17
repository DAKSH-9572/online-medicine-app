import { describe, expect, it } from "vitest";
import { generateOtp, hashOtp, normalisePhone, otpMatches } from "../src/modules/auth/otp.js";

describe("phone numbers", () => {
  it.each(["9876543210", "+91 98765 43210", "09876543210", "919876543210"])("accepts %s", (p) => {
    expect(normalisePhone(p)).toBe("+919876543210");
  });
  it.each(["12345", "5876543210", "abcdefghij"])("rejects %s", (p) => {
    expect(normalisePhone(p)).toBeNull();
  });
});

describe("otp", () => {
  it("is six digits and stored only as a hash (NFR-3)", () => {
    const code = generateOtp();
    expect(code).toMatch(/^\d{6}$/);
    const hash = hashOtp("+919876543210", code);
    expect(hash).not.toContain(code);
    expect(otpMatches("+919876543210", code, hash)).toBe(true);
    expect(otpMatches("+919876543211", code, hash)).toBe(false);
  });
});
