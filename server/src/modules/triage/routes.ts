import { Router } from "express";
import { z } from "zod";
import { ah } from "../../lib/async.js";
import { ageInYears } from "../../lib/age.js";
import { audit } from "../../lib/audit.js";
import { prisma } from "../../lib/db.js";
import { HttpError, notFound } from "../../lib/errors.js";
import { optionalAuth, requireRole } from "../../middleware/auth.js";
import { triage, type FollowUpAnswers } from "./engine.js";
import { suggestOtc } from "./otc.js";

export const triageRouter = Router();

/** FR-6: follow-up questions, asked one per screen (SRS 4.1). */
export const FOLLOW_UP_QUESTIONS = {
  age: { text: "How old is the person with these symptoms?", type: "number", unit: "years" },
  pregnancy: { text: "Is she pregnant or could she be?", type: "boolean" },
  fever_temp: { text: "What is the highest temperature you measured?", type: "number", unit: "°F" },
  conditions: {
    text: "Any long-term conditions?",
    type: "multi",
    options: ["diabetes", "high blood pressure", "asthma", "heart disease", "kidney disease", "liver disease", "copd", "cancer", "none"],
  },
} as const;

// List of symptoms for the picker (FR-5), with the questions each needs.
triageRouter.get(
  "/symptoms",
  ah(async (_req, res) => {
    const symptoms = await prisma.symptom.findMany({
      where: { active: true },
      select: { key: true, name: true, isEmergency: true, followUps: true },
      orderBy: { name: "asc" },
    });
    res.json({ symptoms, questions: FOLLOW_UP_QUESTIONS });
  }),
);

const checkSchema = z.object({
  profileId: z.string().optional(),
  symptoms: z
    .array(
      z
        .object({
          key: z.string().max(60).optional(),
          text: z.string().trim().max(200).optional(),
          days: z.number().min(0).max(365),
          severity: z.enum(["mild", "moderate", "severe"]),
        })
        .refine((s) => s.key || s.text, "Pick or type a symptom"),
    )
    .min(1)
    .max(10),
  answers: z
    .object({
      ageYears: z.number().min(0).max(120).optional(),
      pregnant: z.boolean().optional(),
      feverTempF: z.number().min(90).max(110).optional(),
      conditions: z.array(z.string().max(60)).max(20).optional(),
    })
    .default({}),
});

// FR-5 to FR-12: run a symptom check.
triageRouter.post(
  "/check",
  optionalAuth,
  ah(async (req, res) => {
    const body = checkSchema.parse(req.body);

    let profile = null;
    if (body.profileId) {
      if (!req.user) throw new HttpError(401, "Log in to use a saved profile", "UNAUTHENTICATED");
      profile = await prisma.profile.findFirst({ where: { id: body.profileId, userId: req.user.id } });
      if (!profile) throw notFound("Profile");
    }

    // Answers given now win over the saved profile.
    const ageYears = body.answers.ageYears ?? ageInYears(profile?.dateOfBirth);
    if (ageYears === undefined) {
      throw new HttpError(400, "Please tell us the age of the person", "AGE_REQUIRED");
    }
    const answers: FollowUpAnswers = {
      ageYears,
      pregnant: body.answers.pregnant ?? profile?.pregnant ?? false,
      feverTempF: body.answers.feverTempF,
      conditions: [...(body.answers.conditions ?? []), ...(profile?.conditions ?? [])],
    };

    const rules = await prisma.symptom.findMany({ where: { active: true } });
    const result = triage({ symptoms: body.symptoms, answers }, rules);

    let otc = null;
    if (result.level === "MILD") {
      const medicines = await prisma.medicine.findMany({
        where: { active: true, category: "OTC", indications: { hasSome: result.symptomKeys } },
      });
      const suggestion = suggestOtc(
        result.symptomKeys,
        {
          ageYears,
          pregnant: answers.pregnant,
          allergies: profile?.allergies ?? [],
          currentMedicines: profile?.currentMedicines ?? [],
        },
        medicines,
      );
      otc = {
        suggested: suggestion.suggested.map((m) => ({
          id: m.id,
          name: m.name,
          salt: m.salt,
          pricePaise: m.pricePaise,
          dosageLabel: m.dosageLabel,
          warnings: m.warnings,
        })),
        hiddenCount: suggestion.hidden.length,
        hiddenReasons: suggestion.hidden.map((h) => ({ name: h.medicine.name, reason: h.reason })),
        // Without a profile we cannot check allergies or current medicines.
        profileChecked: Boolean(profile),
      };
    }

    // Keep history only for signed-in users who consented (NFR-6).
    if (req.user && (!profile || profile.healthDataConsent)) {
      await prisma.symptomCheck.create({
        data: {
          userId: req.user.id,
          profileId: profile?.id,
          input: body,
          result: result.level,
          reasons: result.reasons,
        },
      });
    }

    res.json({ ...result, otc });
  }),
);

// NFR-10, NFR-11: admins edit triage rules; a doctor review is recorded.
const symptomSchema = z.object({
  key: z.string().regex(/^[a-z0-9_]+$/, "Use lower-case letters, digits and _"),
  name: z.string().trim().min(1).max(80),
  aliases: z.array(z.string().trim().min(1).transform((s) => s.toLowerCase())).default([]),
  isEmergency: z.boolean().default(false),
  specialty: z.string().trim().min(1).default("General Physician"),
  maxMildDays: z.number().int().min(0).max(60).default(3),
  allowSevere: z.boolean().default(false),
  followUps: z.array(z.enum(Object.keys(FOLLOW_UP_QUESTIONS) as [string, ...string[]])).default([]),
  active: z.boolean().default(true),
});
const reviewSchema = z.object({ reviewedBy: z.string().trim().min(3, "Name the reviewing doctor") });

export const adminSymptomsRouter = Router();
adminSymptomsRouter.use(requireRole("ADMIN"));

adminSymptomsRouter.get(
  "/",
  ah(async (_req, res) => {
    res.json(await prisma.symptom.findMany({ orderBy: { name: "asc" } }));
  }),
);

adminSymptomsRouter.post(
  "/",
  ah(async (req, res) => {
    const data = symptomSchema.merge(reviewSchema).parse(req.body);
    const symptom = await prisma.symptom.create({ data: { ...data, reviewedAt: new Date() } });
    await audit(req.user!.id, "symptom.create", "Symptom", symptom.id, { reviewedBy: data.reviewedBy });
    res.status(201).json(symptom);
  }),
);

// Every change must name the doctor who reviewed it (NFR-10).
adminSymptomsRouter.patch(
  "/:key",
  ah(async (req, res) => {
    const data = symptomSchema.partial().merge(reviewSchema).parse(req.body);
    const existing = await prisma.symptom.findUnique({ where: { key: req.params.key } });
    if (!existing) throw notFound("Symptom");
    const symptom = await prisma.symptom.update({
      where: { id: existing.id },
      data: { ...data, reviewedAt: new Date() },
    });
    await audit(req.user!.id, "symptom.update", "Symptom", symptom.id, {
      changed: Object.keys(data),
      reviewedBy: data.reviewedBy,
    });
    res.json(symptom);
  }),
);
