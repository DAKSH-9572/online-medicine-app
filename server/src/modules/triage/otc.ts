/**
 * OTC suggestions for mild cases (SRS FR-10, FR-11).
 *
 * Only OTC medicines are ever suggested. Each candidate is checked against
 * the profile; anything unsafe is hidden, and the reason is kept so the
 * user can see why something was left out.
 */

export interface MedicineForSafety {
  id: string;
  name: string;
  salt: string;
  category: "OTC" | "RX";
  indications: string[];
  minAgeYears: number;
  pregnancySafe: boolean;
  interactsWith: string[];
  stock: number;
  active: boolean;
  dosageLabel?: string | null;
  warnings?: string | null;
  pricePaise: number;
}

export interface SafetyProfile {
  ageYears: number;
  pregnant?: boolean;
  allergies: string[];
  currentMedicines: string[];
}

export interface OtcSuggestion {
  suggested: MedicineForSafety[];
  hidden: { medicine: MedicineForSafety; reason: string }[];
}

const norm = (s: string) => s.toLowerCase().trim();

/** Salts in a medicine, e.g. "paracetamol + caffeine" gives ["paracetamol", "caffeine"]. */
export const saltsOf = (salt: string) =>
  salt.split(/[+,/]/).map(norm).filter(Boolean);

/** Return why this medicine is unsafe for the profile, or null if it is safe. */
export function unsafeReason(med: MedicineForSafety, profile: SafetyProfile): string | null {
  const salts = saltsOf(med.salt);
  const allergies = profile.allergies.map(norm).filter(Boolean);
  const current = profile.currentMedicines.flatMap(saltsOf);

  const allergen = allergies.find((a) => salts.some((s) => s.includes(a) || a.includes(s)));
  if (allergen) return `Contains ${allergen}, which is in your allergies`;

  if (profile.ageYears < med.minAgeYears) {
    return `Not for anyone under ${med.minAgeYears} years`;
  }
  if (profile.pregnant && !med.pregnancySafe) {
    return "Not marked safe in pregnancy";
  }
  const duplicate = salts.find((s) => current.includes(s));
  if (duplicate) {
    return `You already take ${duplicate}; a second dose could be too much`;
  }
  const clash = med.interactsWith.map(norm).find((i) => current.some((c) => c.includes(i)));
  if (clash) return `May interact with ${clash}, which you take`;

  return null;
}

export function suggestOtc(
  symptomKeys: string[],
  profile: SafetyProfile,
  medicines: MedicineForSafety[],
  limit = 5,
): OtcSuggestion {
  const wanted = new Set(symptomKeys);
  const candidates = medicines.filter(
    (m) =>
      m.category === "OTC" && // FR-10: never Rx
      m.active &&
      m.stock > 0 &&
      m.indications.some((i) => wanted.has(i)),
  );

  const suggested: MedicineForSafety[] = [];
  const hidden: OtcSuggestion["hidden"] = [];

  for (const medicine of candidates) {
    const reason = unsafeReason(medicine, profile);
    if (reason) hidden.push({ medicine, reason });
    else suggested.push(medicine);
  }

  // Cover more symptoms first, then the cheaper option.
  const coverage = (m: MedicineForSafety) => m.indications.filter((i) => wanted.has(i)).length;
  suggested.sort((a, b) => coverage(b) - coverage(a) || a.pricePaise - b.pricePaise);

  return { suggested: suggested.slice(0, limit), hidden };
}
