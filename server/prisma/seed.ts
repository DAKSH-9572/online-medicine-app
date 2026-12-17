/**
 * Development seed data. Medicine details are sample data for testing only,
 * not medical advice; real data must come from a licensed source and the
 * triage rules must be reviewed by a doctor before release (NFR-10).
 */
import { PrismaClient, type Prisma } from "@prisma/client";

const prisma = new PrismaClient();

const symptoms: Prisma.SymptomCreateInput[] = [
  { key: "fever", name: "Fever", aliases: ["temperature", "bukhar", "high temperature"], specialty: "General Physician", maxMildDays: 3, followUps: ["fever_temp", "age"] },
  { key: "headache", name: "Headache", aliases: ["head pain", "sir dard"], specialty: "General Physician", maxMildDays: 3, followUps: ["age"] },
  { key: "common_cold", name: "Common cold", aliases: ["cold", "runny nose", "blocked nose", "sneezing", "zukam"], specialty: "General Physician", maxMildDays: 7, followUps: ["age"] },
  { key: "cough", name: "Cough", aliases: ["dry cough", "khansi"], specialty: "General Physician", maxMildDays: 7, followUps: ["age", "fever_temp"] },
  { key: "sore_throat", name: "Sore throat", aliases: ["throat pain", "gala dard"], specialty: "ENT Specialist", maxMildDays: 5, followUps: ["age", "fever_temp"] },
  { key: "acidity", name: "Acidity", aliases: ["heartburn", "gas", "indigestion", "acid reflux"], specialty: "Gastroenterologist", maxMildDays: 3, followUps: ["age", "pregnancy"] },
  { key: "loose_motion", name: "Loose motions", aliases: ["diarrhoea", "diarrhea", "loose stools", "dast"], specialty: "Gastroenterologist", maxMildDays: 2, followUps: ["age"] },
  { key: "body_ache", name: "Body ache", aliases: ["body pain", "muscle pain"], specialty: "General Physician", maxMildDays: 3, followUps: ["age"] },
  { key: "allergy", name: "Skin allergy or itching", aliases: ["itching", "rash", "hives"], specialty: "Dermatologist", maxMildDays: 3, followUps: ["age"] },
  { key: "vomiting", name: "Vomiting", aliases: ["throwing up", "ulti", "nausea"], specialty: "General Physician", maxMildDays: 1, followUps: ["age", "pregnancy"] },
  // Emergency signs (SRS 2.5)
  { key: "chest_pain", name: "Chest pain", aliases: ["chest tightness", "pain in chest"], isEmergency: true, specialty: "Cardiologist" },
  { key: "breathing_trouble", name: "Breathing trouble", aliases: ["breathlessness", "can't breathe", "short of breath"], isEmergency: true, specialty: "Pulmonologist" },
  { key: "unconscious", name: "Unconsciousness", aliases: ["fainting", "passed out", "not waking up"], isEmergency: true, specialty: "Emergency" },
  { key: "heavy_bleeding", name: "Heavy bleeding", aliases: ["bleeding a lot", "won't stop bleeding"], isEmergency: true, specialty: "Emergency" },
];

const medicines: Prisma.MedicineCreateInput[] = [
  { name: "Crocin 500", salt: "paracetamol", strength: "500 mg", form: "tablet", manufacturer: "GSK", category: "OTC", pricePaise: 3000, stock: 200, uses: "Fever and mild to moderate pain", sideEffects: "Rare at label doses; liver damage in overdose", dosageLabel: "Adults: 1 tablet every 4 to 6 hours as needed. Do not exceed 8 tablets in 24 hours.", warnings: "Do not take with other paracetamol products. Avoid alcohol.", indications: ["fever", "headache", "body_ache", "common_cold"], minAgeYears: 12, pregnancySafe: true },
  { name: "Paracetamol 500 (generic)", salt: "paracetamol", strength: "500 mg", form: "tablet", manufacturer: "Jan Aushadhi", category: "OTC", pricePaise: 1200, stock: 500, isGeneric: true, uses: "Fever and mild to moderate pain", sideEffects: "Rare at label doses; liver damage in overdose", dosageLabel: "Adults: 1 tablet every 4 to 6 hours as needed. Do not exceed 8 tablets in 24 hours.", warnings: "Do not take with other paracetamol products. Avoid alcohol.", indications: ["fever", "headache", "body_ache", "common_cold"], minAgeYears: 12, pregnancySafe: true },
  { name: "Brufen 400", salt: "ibuprofen", strength: "400 mg", form: "tablet", manufacturer: "Abbott", category: "OTC", pricePaise: 3500, stock: 150, uses: "Pain, fever and inflammation", sideEffects: "Stomach upset, acidity", dosageLabel: "Adults: 1 tablet up to 3 times a day after food.", warnings: "Take after food. Avoid with stomach ulcers, kidney disease or in pregnancy.", indications: ["fever", "headache", "body_ache"], minAgeYears: 12, pregnancySafe: false, interactsWith: ["aspirin", "warfarin", "diclofenac"] },
  { name: "Cetzine 10", salt: "cetirizine", strength: "10 mg", form: "tablet", manufacturer: "Dr. Reddy's", category: "OTC", pricePaise: 2000, stock: 300, uses: "Sneezing, runny nose, itching and skin allergy", sideEffects: "Drowsiness, dry mouth", dosageLabel: "Adults: 1 tablet once a day.", warnings: "May cause drowsiness. Do not drive after taking.", indications: ["common_cold", "allergy"], minAgeYears: 6, pregnancySafe: false },
  { name: "Electral ORS", salt: "oral rehydration salts", form: "powder", manufacturer: "FDC", category: "OTC", pricePaise: 2200, stock: 400, uses: "Replaces fluids lost in loose motions and vomiting", sideEffects: "None at label doses", dosageLabel: "Dissolve 1 sachet in 1 litre of clean drinking water. Sip often.", warnings: "Use within 24 hours of mixing.", indications: ["loose_motion", "vomiting"], minAgeYears: 0, pregnancySafe: true },
  { name: "Digene Gel", salt: "magnesium hydroxide + aluminium hydroxide + simethicone", form: "syrup", manufacturer: "Abbott", category: "OTC", pricePaise: 15000, stock: 80, uses: "Acidity, heartburn and gas", sideEffects: "Constipation or loose stools", dosageLabel: "Adults: 2 teaspoons after meals and at bedtime.", warnings: "Avoid with kidney disease. Keep 2 hours apart from other medicines.", indications: ["acidity"], minAgeYears: 12, pregnancySafe: false },
  { name: "Strepsils", salt: "amylmetacresol + dichlorobenzyl alcohol", form: "lozenge", manufacturer: "Reckitt", category: "OTC", pricePaise: 4000, stock: 250, uses: "Sore throat relief", sideEffects: "Rare", dosageLabel: "Dissolve 1 lozenge slowly in the mouth every 2 to 3 hours. Max 12 in 24 hours.", indications: ["sore_throat", "cough"], minAgeYears: 6, pregnancySafe: true },
  { name: "Benadryl DR", salt: "dextromethorphan", form: "syrup", manufacturer: "Johnson & Johnson", category: "OTC", pricePaise: 12000, stock: 90, uses: "Dry cough", sideEffects: "Drowsiness, dizziness", dosageLabel: "Adults: 10 ml up to 3 times a day.", warnings: "May cause drowsiness. Not for wet cough.", indications: ["cough"], minAgeYears: 12, pregnancySafe: false, interactsWith: ["fluoxetine", "sertraline", "escitalopram"] },
  // Prescription-only (never suggested by the symptom checker)
  { name: "Mox 500", salt: "amoxicillin", strength: "500 mg", form: "capsule", manufacturer: "Sun Pharma", category: "RX", pricePaise: 9000, stock: 120, uses: "Bacterial infections", sideEffects: "Loose stools, rash", dosageLabel: "As prescribed by your doctor.", warnings: "Complete the full course. Tell your doctor about penicillin allergy." },
  { name: "Azithral 500", salt: "azithromycin", strength: "500 mg", form: "tablet", manufacturer: "Alembic", category: "RX", pricePaise: 11900, stock: 100, uses: "Bacterial infections", sideEffects: "Nausea, stomach pain", dosageLabel: "As prescribed by your doctor." },
  { name: "Glycomet 500", salt: "metformin", strength: "500 mg", form: "tablet", manufacturer: "USV", category: "RX", pricePaise: 3500, stock: 300, uses: "Type 2 diabetes", sideEffects: "Stomach upset", dosageLabel: "As prescribed by your doctor." },
  { name: "Metformin 500 (generic)", salt: "metformin", strength: "500 mg", form: "tablet", manufacturer: "Jan Aushadhi", category: "RX", pricePaise: 1000, stock: 300, isGeneric: true, uses: "Type 2 diabetes", sideEffects: "Stomach upset", dosageLabel: "As prescribed by your doctor." },
];

async function main() {
  for (const s of symptoms) {
    await prisma.symptom.upsert({
      where: { key: s.key },
      update: s,
      create: { ...s, reviewedBy: "SEED DATA - needs doctor review" },
    });
  }
  if ((await prisma.medicine.count()) === 0) {
    await prisma.medicine.createMany({ data: medicines as Prisma.MedicineCreateManyInput[] });
  }
  await prisma.coupon.upsert({
    where: { code: "WELCOME10" },
    update: {},
    create: { code: "WELCOME10", description: "10% off, up to ₹100, on orders above ₹199", percentOff: 10, maxDiscountPaise: 10000, minOrderPaise: 19900 },
  });
  // Staff accounts for development. They log in with OTP like everyone else.
  await prisma.user.upsert({ where: { phone: "+919000000001" }, update: { role: "ADMIN" }, create: { phone: "+919000000001", role: "ADMIN" } });
  await prisma.user.upsert({ where: { phone: "+919000000002" }, update: { role: "PHARMACIST" }, create: { phone: "+919000000002", role: "PHARMACIST" } });
  console.log(`Seeded ${symptoms.length} symptoms, ${medicines.length} medicines, 2 staff users.`);
}

main().finally(() => prisma.$disconnect());
