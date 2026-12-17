import { describe, expect, it } from "vitest";
import { matchSymptom, triage, type SymptomRule } from "../src/modules/triage/engine.js";

const rule = (r: Partial<SymptomRule> & { key: string }): SymptomRule => ({
  name: r.key, aliases: [], isEmergency: false, specialty: "General Physician", maxMildDays: 3, allowSevere: false, ...r,
});
const rules = [
  rule({ key: "fever", name: "Fever", aliases: ["bukhar", "temperature"] }),
  rule({ key: "headache", name: "Headache", aliases: ["head pain"] }),
  rule({ key: "acidity", name: "Acidity", specialty: "Gastroenterologist" }),
  rule({ key: "sore_throat", name: "Sore throat", specialty: "ENT Specialist" }),
  rule({ key: "chest_pain", name: "Chest pain", isEmergency: true, specialty: "Cardiologist" }),
];
const adult = { ageYears: 30 };

describe("triage", () => {
  it("classifies a short, mild symptom as MILD", () => {
    const r = triage({ symptoms: [{ key: "fever", days: 1, severity: "mild" }], answers: { ...adult, feverTempF: 100 } }, rules);
    expect(r.level).toBe("MILD");
    expect(r.symptomKeys).toEqual(["fever"]);
    expect(r.disclaimer).toMatch(/not a diagnosis/); // FR-12
  });

  it("treats an emergency symptom as EMERGENCY with 112 and 108 (FR-8)", () => {
    const r = triage({ symptoms: [{ key: "headache", days: 1, severity: "mild" }, { key: "chest_pain", days: 0, severity: "mild" }], answers: adult }, rules);
    expect(r.level).toBe("EMERGENCY");
    expect(r.emergencyNumbers?.map((n) => n.number)).toEqual(["112", "108"]);
  });

  it("catches red-flag phrases in free text even when unknown", () => {
    const r = triage({ symptoms: [{ text: "I have difficulty breathing since morning", days: 0, severity: "moderate" }], answers: adult }, rules);
    expect(r.level).toBe("EMERGENCY");
  });

  it("emergency wins over doctor reasons", () => {
    const r = triage({ symptoms: [{ key: "fever", days: 10, severity: "severe" }, { text: "heavy bleeding", days: 0, severity: "severe" }], answers: adult }, rules);
    expect(r.level).toBe("EMERGENCY");
  });

  it.each([
    ["symptom lasting too long", { symptoms: [{ key: "fever", days: 4, severity: "mild" as const }], answers: adult }],
    ["severe intensity", { symptoms: [{ key: "headache", days: 1, severity: "severe" as const }], answers: adult }],
    ["high fever", { symptoms: [{ key: "fever", days: 1, severity: "mild" as const }], answers: { ...adult, feverTempF: 103 } }],
    ["child under 2", { symptoms: [{ key: "fever", days: 1, severity: "mild" as const }], answers: { ageYears: 1 } }],
    ["pregnancy", { symptoms: [{ key: "headache", days: 1, severity: "mild" as const }], answers: { ...adult, pregnant: true } }],
    ["elderly with moderate symptoms", { symptoms: [{ key: "headache", days: 1, severity: "moderate" as const }], answers: { ageYears: 70 } }],
    ["high-risk condition", { symptoms: [{ key: "headache", days: 1, severity: "mild" as const }], answers: { ...adult, conditions: ["Heart Disease"] } }],
    ["unrecognised symptom", { symptoms: [{ text: "strange tingling in left toe", days: 1, severity: "mild" as const }], answers: adult }],
  ])("sends to a DOCTOR for %s", (_label, input) => {
    expect(triage(input, rules).level).toBe("DOCTOR");
  });

  it("makes a dangerously high fever an EMERGENCY", () => {
    const r = triage({ symptoms: [{ key: "fever", days: 1, severity: "mild" }], answers: { ...adult, feverTempF: 105 } }, rules);
    expect(r.level).toBe("EMERGENCY");
  });

  it("picks the specialty for DOCTOR cases (FR-9)", () => {
    const one = triage({ symptoms: [{ key: "acidity", days: 5, severity: "mild" }], answers: adult }, rules);
    expect(one.specialty).toBe("Gastroenterologist");
    const mixed = triage({ symptoms: [{ key: "acidity", days: 5, severity: "mild" }, { key: "sore_throat", days: 6, severity: "mild" }], answers: adult }, rules);
    expect(mixed.specialty).toBe("General Physician");
    const child = triage({ symptoms: [{ key: "acidity", days: 5, severity: "mild" }], answers: { ageYears: 8 } }, rules);
    expect(child.specialty).toBe("Paediatrician");
  });

  it("rejects an empty symptom list", () => {
    expect(() => triage({ symptoms: [], answers: adult }, rules)).toThrow();
  });
});

describe("matchSymptom", () => {
  it("matches name, key and aliases in any case", () => {
    expect(matchSymptom("FEVER", rules)?.key).toBe("fever");
    expect(matchSymptom("sore throat", rules)?.key).toBe("sore_throat");
    expect(matchSymptom("I have bukhar", rules)?.key).toBe("fever");
    expect(matchSymptom("knee pain", rules)).toBeUndefined();
  });
});
