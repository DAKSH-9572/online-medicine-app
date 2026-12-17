/**
 * FR-18, NFR-12: an Rx medicine can only be ordered against the user's own
 * approved, unexpired prescription that lists it (by salt or by name).
 */
import { saltsOf } from "../triage/otc.js";

export interface RxLine {
  name: string;
  salt: string;
  category: "OTC" | "RX";
}

export interface RxPrescription {
  userId: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  expiresOn: Date | null;
  medicines: string[];
}

export type RxCheck = { ok: true } | { ok: false; code: string; message: string; missing?: string[] };

export function checkPrescription(
  lines: RxLine[],
  userId: string,
  prescription: RxPrescription | null,
  now = new Date(),
): RxCheck {
  const rxLines = lines.filter((l) => l.category === "RX");
  if (rxLines.length === 0) return { ok: true };

  if (!prescription || prescription.userId !== userId) {
    return { ok: false, code: "RX_PRESCRIPTION_REQUIRED", message: "Upload a prescription to order prescription medicines" };
  }
  if (prescription.status !== "APPROVED") {
    return {
      ok: false,
      code: "RX_NOT_APPROVED",
      message:
        prescription.status === "PENDING"
          ? "Your prescription is waiting for a pharmacist to verify it"
          : "This prescription was rejected",
    };
  }
  if (prescription.expiresOn && prescription.expiresOn < now) {
    return { ok: false, code: "RX_EXPIRED", message: "This prescription has expired. Please upload a new one." };
  }

  const listed = prescription.medicines.map((m) => m.toLowerCase().trim());
  const covered = (line: RxLine) =>
    listed.includes(line.name.toLowerCase().trim()) ||
    saltsOf(line.salt).every((salt) => listed.some((m) => m === salt || saltsOf(m).includes(salt)));
  const missing = rxLines.filter((l) => !covered(l)).map((l) => l.name);
  if (missing.length > 0) {
    return { ok: false, code: "RX_NOT_COVERED", message: "Your prescription does not include some medicines in your cart", missing };
  }
  return { ok: true };
}
