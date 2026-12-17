import { describe, expect, it } from "vitest";
import { saltsOf, suggestOtc, type MedicineForSafety } from "../src/modules/triage/otc.js";

const med = (m: Partial<MedicineForSafety> & { id: string; salt: string }): MedicineForSafety => ({
  name: m.id, category: "OTC", indications: ["fever"], minAgeYears: 0, pregnancySafe: true,
  interactsWith: [], stock: 10, active: true, pricePaise: 1000, ...m,
});
const profile = { ageYears: 30, allergies: [], currentMedicines: [] };

describe("suggestOtc", () => {
  it("never suggests Rx medicines (FR-10)", () => {
    const r = suggestOtc(["fever"], profile, [med({ id: "rx", salt: "amoxicillin", category: "RX" }), med({ id: "pcm", salt: "paracetamol" })]);
    expect(r.suggested.map((m) => m.id)).toEqual(["pcm"]);
  });

  it("hides medicines the person is allergic to (FR-11)", () => {
    const r = suggestOtc(["fever"], { ...profile, allergies: ["Ibuprofen"] }, [med({ id: "ibu", salt: "ibuprofen" }), med({ id: "pcm", salt: "paracetamol" })]);
    expect(r.suggested.map((m) => m.id)).toEqual(["pcm"]);
    expect(r.hidden[0].reason).toMatch(/allergies/);
  });

  it("checks every salt in a combination", () => {
    const r = suggestOtc(["fever"], { ...profile, allergies: ["caffeine"] }, [med({ id: "combo", salt: "paracetamol + caffeine" })]);
    expect(r.suggested).toHaveLength(0);
  });

  it("hides medicines below the minimum age", () => {
    const r = suggestOtc(["fever"], { ...profile, ageYears: 8 }, [med({ id: "adult", salt: "x", minAgeYears: 12 })]);
    expect(r.hidden[0].reason).toMatch(/under 12/);
  });

  it("hides medicines not safe in pregnancy", () => {
    const r = suggestOtc(["fever"], { ...profile, pregnant: true }, [med({ id: "ibu", salt: "ibuprofen", pregnancySafe: false })]);
    expect(r.suggested).toHaveLength(0);
  });

  it("hides a duplicate of a salt already taken, and interactions", () => {
    const r = suggestOtc(["fever"], { ...profile, currentMedicines: ["paracetamol", "warfarin"] }, [
      med({ id: "pcm", salt: "paracetamol" }),
      med({ id: "ibu", salt: "ibuprofen", interactsWith: ["warfarin"] }),
    ]);
    expect(r.suggested).toHaveLength(0);
    expect(r.hidden.map((h) => h.reason)).toEqual([expect.stringMatching(/already take/), expect.stringMatching(/interact/)]);
  });

  it("skips out-of-stock, inactive and irrelevant medicines; ranks by coverage then price", () => {
    const r = suggestOtc(["fever", "headache"], profile, [
      med({ id: "oos", salt: "a", stock: 0 }),
      med({ id: "off", salt: "b", active: false }),
      med({ id: "cough", salt: "c", indications: ["cough"] }),
      med({ id: "cheap", salt: "d", pricePaise: 500 }),
      med({ id: "both", salt: "e", indications: ["fever", "headache"], pricePaise: 3000 }),
    ]);
    expect(r.suggested.map((m) => m.id)).toEqual(["both", "cheap"]);
  });
});

describe("saltsOf", () => {
  it("splits combinations", () => {
    expect(saltsOf("Paracetamol + Caffeine")).toEqual(["paracetamol", "caffeine"]);
  });
});
