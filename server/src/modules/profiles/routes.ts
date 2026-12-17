import { Router } from "express";
import { z } from "zod";
import { ah } from "../../lib/async.js";
import { prisma } from "../../lib/db.js";
import { notFound } from "../../lib/errors.js";
import { requireAuth } from "../../middleware/auth.js";

export const profilesRouter = Router();
profilesRouter.use(requireAuth);

const lowerList = z.array(z.string().trim().min(1).max(80).transform((s) => s.toLowerCase())).max(30);

const profileSchema = z.object({
  name: z.string().trim().min(1).max(80),
  relation: z.string().trim().max(40).optional(),
  dateOfBirth: z.coerce.date().max(new Date(), "Date of birth cannot be in the future").optional(),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]).optional(),
  allergies: lowerList.default([]),
  conditions: lowerList.default([]),
  currentMedicines: lowerList.default([]),
  pregnant: z.boolean().default(false),
  healthDataConsent: z.boolean().default(false),
});

async function ownProfile(userId: string, id: string) {
  const profile = await prisma.profile.findFirst({ where: { id, userId } });
  if (!profile) throw notFound("Profile");
  return profile;
}

// FR-3: list the account's profiles (self and family).
profilesRouter.get(
  "/",
  ah(async (req, res) => {
    res.json(
      await prisma.profile.findMany({
        where: { userId: req.user!.id },
        orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
      }),
    );
  }),
);

profilesRouter.post(
  "/",
  ah(async (req, res) => {
    const data = profileSchema.parse(req.body);
    const hasPrimary = await prisma.profile.count({ where: { userId: req.user!.id, isPrimary: true } });
    // NFR-6: health details are only kept with consent.
    const health = data.healthDataConsent
      ? {}
      : { allergies: [], conditions: [], currentMedicines: [], pregnant: false };
    const profile = await prisma.profile.create({
      data: { ...data, ...health, userId: req.user!.id, isPrimary: hasPrimary === 0 },
    });
    res.status(201).json(profile);
  }),
);

profilesRouter.patch(
  "/:id",
  ah(async (req, res) => {
    const existing = await ownProfile(req.user!.id, req.params.id);
    const data = profileSchema.partial().parse(req.body);
    const consent = data.healthDataConsent ?? existing.healthDataConsent;
    const health = consent
      ? {}
      : { allergies: [], conditions: [], currentMedicines: [], pregnant: false };
    res.json(await prisma.profile.update({ where: { id: existing.id }, data: { ...data, ...health } }));
  }),
);

// NFR-6: health data is deletable on request.
profilesRouter.delete(
  "/:id/health-data",
  ah(async (req, res) => {
    const existing = await ownProfile(req.user!.id, req.params.id);
    await prisma.$transaction([
      prisma.profile.update({
        where: { id: existing.id },
        data: { allergies: [], conditions: [], currentMedicines: [], pregnant: false, healthDataConsent: false },
      }),
      prisma.symptomCheck.deleteMany({ where: { profileId: existing.id } }),
    ]);
    res.status(204).end();
  }),
);

profilesRouter.delete(
  "/:id",
  ah(async (req, res) => {
    const existing = await ownProfile(req.user!.id, req.params.id);
    await prisma.profile.delete({ where: { id: existing.id } });
    res.status(204).end();
  }),
);

// FR-4: saved delivery addresses.
export const addressesRouter = Router();
addressesRouter.use(requireAuth);

const addressSchema = z.object({
  label: z.string().trim().min(1).max(30),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(1).max(80),
  state: z.string().trim().min(1).max(80),
  pincode: z.string().regex(/^[1-9]\d{5}$/, "Enter a 6-digit PIN code"),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  isDefault: z.boolean().default(false),
});

addressesRouter.get(
  "/",
  ah(async (req, res) => {
    res.json(
      await prisma.address.findMany({
        where: { userId: req.user!.id },
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      }),
    );
  }),
);

addressesRouter.post(
  "/",
  ah(async (req, res) => {
    const data = addressSchema.parse(req.body);
    const userId = req.user!.id;
    const count = await prisma.address.count({ where: { userId } });
    const isDefault = data.isDefault || count === 0;
    const address = await prisma.$transaction(async (tx) => {
      if (isDefault) {
        await tx.address.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      }
      return tx.address.create({ data: { ...data, isDefault, userId } });
    });
    res.status(201).json(address);
  }),
);

addressesRouter.delete(
  "/:id",
  ah(async (req, res) => {
    const { count } = await prisma.address.deleteMany({ where: { id: req.params.id, userId: req.user!.id } });
    if (count === 0) throw notFound("Address");
    res.status(204).end();
  }),
);
