import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { config } from "../../config.js";

/** NFR-3: OTPs are stored only as a keyed hash, bound to the phone number. */
export function hashOtp(phone: string, code: string): string {
  return createHmac("sha256", config.otpSecret).update(`${phone}:${code}`).digest("hex");
}

export function otpMatches(phone: string, code: string, storedHash: string): boolean {
  const a = Buffer.from(hashOtp(phone, code), "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function generateOtp(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/** Accept Indian mobile numbers in common formats and return +91XXXXXXXXXX. */
export function normalisePhone(input: string): string | null {
  const digits = input.replace(/[\s()-]/g, "").replace(/^\+?91(?=\d{10}$)/, "").replace(/^0(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}
