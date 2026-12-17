/**
 * Triage engine (SRS FR-5 to FR-12).
 *
 * Pure functions with no database access, so the safety rules can be unit
 * tested in isolation. The rules themselves (which symptoms are emergencies,
 * how many days a mild symptom may last, which specialty to see) come from
 * the Symptom table and are editable from the admin panel (NFR-11).
 *
 * Design principle: when in doubt, escalate. The engine never diagnoses; it
 * only sorts a case into MILD, DOCTOR or EMERGENCY (SRS 2.5).
 */

export type Severity = "mild" | "moderate" | "severe";
export type Level = "MILD" | "DOCTOR" | "EMERGENCY";

export interface SymptomRule {
  key: string;
  name: string;
  aliases: string[];
  isEmergency: boolean;
  specialty: string;
  maxMildDays: number;
  allowSevere: boolean;
}

export interface ReportedSymptom {
  /** Key of a known symptom, picked from the list. */
  key?: string;
  /** Free text typed by the user, used when no key is given. */
  text?: string;
  days: number;
  severity: Severity;
}

export interface FollowUpAnswers {
  ageYears: number;
  pregnant?: boolean;
  /** Highest measured temperature in °F, if the user has a fever. */
  feverTempF?: number;
  /** Long-term conditions such as diabetes, heart disease, asthma. */
  conditions?: string[];
}

export interface TriageInput {
  symptoms: ReportedSymptom[];
  answers: FollowUpAnswers;
}

export interface TriageResult {
  level: Level;
  reasons: string[];
  /** Specialty to look for when level is DOCTOR. */
  specialty: string | null;
  /** Known symptom keys, for the OTC suggestion step when level is MILD. */
  symptomKeys: string[];
  emergencyNumbers: { label: string; number: string }[] | null;
  disclaimer: string;
}

export const DISCLAIMER =
  "This is guidance, not a diagnosis. If you feel unsure or your symptoms get worse, please see a doctor.";

export const EMERGENCY_NUMBERS = [
  { label: "National emergency", number: "112" },
  { label: "Ambulance", number: "108" },
];

/** Phrases that always mean emergency, even if they are not in the rule table. */
const BUILT_IN_RED_FLAGS = [
  "chest pain",
  "can't breathe",
  "cannot breathe",
  "difficulty breathing",
  "breathing trouble",
  "shortness of breath",
  "unconscious",
  "fainted",
  "not responding",
  "heavy bleeding",
  "severe bleeding",
  "seizure",
  "fits",
  "stroke",
  "face drooping",
  "slurred speech",
  "suicidal",
  "poisoning",
  "overdose",
];

/** Long-term conditions that make even mild symptoms worth a doctor visit. */
const HIGH_RISK_CONDITIONS = [
  "heart disease",
  "kidney disease",
  "liver disease",
  "cancer",
  "hiv",
  "immunocompromised",
  "copd",
];

export const THRESHOLDS = {
  /** °F at or above which a fever needs a doctor. */
  highFeverF: 103,
  /** °F at or above which a fever is an emergency. */
  emergencyFeverF: 105,
  /** Children under this age always go to a doctor (paediatric dosing). */
  minSelfCareAgeYears: 2,
  /** People this age or older go to a doctor for anything above mild intensity. */
  elderlyAgeYears: 65,
};

const normalise = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Match free text to a known symptom by key, name or alias. */
export function matchSymptom(text: string, rules: SymptomRule[]): SymptomRule | undefined {
  const t = normalise(text);
  return rules.find(
    (r) =>
      r.key === t.replace(/ /g, "_") ||
      normalise(r.name) === t ||
      r.aliases.some((a) => {
        const alias = normalise(a);
        return t === alias || t.includes(alias);
      }),
  );
}

function hasRedFlag(text: string): string | undefined {
  const t = normalise(text);
  return BUILT_IN_RED_FLAGS.find((flag) => t.includes(flag));
}

export function triage(input: TriageInput, rules: SymptomRule[]): TriageResult {
  const { symptoms, answers } = input;
  const emergency: string[] = [];
  const doctor: string[] = [];
  const matched: { rule: SymptomRule; reported: ReportedSymptom }[] = [];

  if (symptoms.length === 0) {
    throw new Error("At least one symptom is required");
  }

  for (const reported of symptoms) {
    const rule = reported.key
      ? rules.find((r) => r.key === reported.key)
      : reported.text
        ? matchSymptom(reported.text, rules)
        : undefined;

    const label = rule?.name ?? reported.text ?? reported.key ?? "symptom";

    // Free text is always checked for red flags, even when it matched a rule.
    const flag = reported.text ? hasRedFlag(reported.text) : undefined;
    if (flag) emergency.push(`"${flag}" is an emergency sign`);

    if (!rule) {
      // FR-7 / SRS 2.5: when unsure, urge a doctor visit.
      if (!flag) doctor.push(`We could not recognise "${label}", so a doctor should look at it`);
      continue;
    }

    matched.push({ rule, reported });

    if (rule.isEmergency) {
      emergency.push(`${rule.name} needs urgent medical attention`);
      continue;
    }
    if (reported.days > rule.maxMildDays) {
      doctor.push(`${rule.name} has lasted ${reported.days} days (more than ${rule.maxMildDays})`);
    }
    if (reported.severity === "severe" && !rule.allowSevere) {
      doctor.push(`${rule.name} is severe`);
    }
  }

  // Follow-up answers (FR-6).
  const { ageYears, pregnant, feverTempF, conditions = [] } = answers;

  if (feverTempF !== undefined) {
    if (feverTempF >= THRESHOLDS.emergencyFeverF) {
      emergency.push(`A fever of ${feverTempF}°F is dangerously high`);
    } else if (feverTempF >= THRESHOLDS.highFeverF) {
      doctor.push(`A fever of ${feverTempF}°F is high`);
    }
  }
  if (ageYears < THRESHOLDS.minSelfCareAgeYears) {
    doctor.push("Children under 2 should be seen by a doctor");
  }
  if (pregnant) {
    doctor.push("During pregnancy, medicines should be chosen by a doctor");
  }
  if (
    ageYears >= THRESHOLDS.elderlyAgeYears &&
    symptoms.some((s) => s.severity !== "mild")
  ) {
    doctor.push(`At ${ageYears}, symptoms of this intensity should be checked by a doctor`);
  }
  const riskyCondition = conditions.map(normalise).find((c) => HIGH_RISK_CONDITIONS.includes(c));
  if (riskyCondition) {
    doctor.push(`With ${riskyCondition}, a doctor should advise on any symptom`);
  }

  const symptomKeys = matched.map((m) => m.rule.key);
  const base = { symptomKeys, disclaimer: DISCLAIMER };

  if (emergency.length > 0) {
    return {
      ...base,
      level: "EMERGENCY",
      reasons: emergency,
      specialty: "Emergency",
      emergencyNumbers: EMERGENCY_NUMBERS,
    };
  }

  if (doctor.length > 0) {
    return {
      ...base,
      level: "DOCTOR",
      reasons: doctor,
      specialty: pickSpecialty(matched.map((m) => m.rule), ageYears),
      emergencyNumbers: null,
    };
  }

  return {
    ...base,
    level: "MILD",
    reasons: ["Your symptoms look mild and short-lived"],
    specialty: null,
    emergencyNumbers: null,
  };
}

/** One specialty when every symptom agrees, otherwise a general physician. */
function pickSpecialty(rules: SymptomRule[], ageYears: number): string {
  if (ageYears < 14) return "Paediatrician";
  const specialties = [...new Set(rules.map((r) => r.specialty))];
  return specialties.length === 1 ? specialties[0] : "General Physician";
}
