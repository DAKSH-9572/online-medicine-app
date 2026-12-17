import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { ah } from "../../lib/async.js";
import { audit } from "../../lib/audit.js";
import { prisma } from "../../lib/db.js";
import { notFound } from "../../lib/errors.js";
import { requireRole } from "../../middleware/auth.js";
import { matchSymptom } from "../triage/engine.js";

export const medicinesRouter = Router();

/** Fields shown to customers (FR-14); safety metadata stays internal. */
const publicSelect = {
  id: true,
  name: true,
  salt: true,
  strength: true,
  form: true,
  manufacturer: true,
  category: true,
  pricePaise: true,
  uses: true,
  sideEffects: true,
  dosageLabel: true,
  warnings: true,
  isGeneric: true,
  stock: true,
} satisfies Prisma.MedicineSelect;

// FR-13: search by name, salt or symptom.
medicinesRouter.get(
  "/",
  ah(async (req, res) => {
    const { q, category, page, pageSize } = z
      .object({
        q: z.string().trim().max(100).optional(),
        category: z.enum(["OTC", "RX"]).optional(),
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(50).default(20),
      })
      .parse(req.query);

    const or: Prisma.MedicineWhereInput[] = [];
    if (q) {
      or.push({ name: { contains: q, mode: "insensitive" } }, { salt: { contains: q, mode: "insensitive" } });
      const symptoms = await prisma.symptom.findMany({ where: { active: true } });
      const symptom = matchSymptom(q, symptoms);
      if (symptom) or.push({ indications: { has: symptom.key } });
    }
    const where: Prisma.MedicineWhereInput = { active: true, category, ...(or.length ? { OR: or } : {}) };

    const [items, total] = await Promise.all([
      prisma.medicine.findMany({
        where,
        select: publicSelect,
        orderBy: [{ name: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.medicine.count({ where }),
    ]);
    res.json({ items, total, page, pageSize });
  }),
);

// FR-14 and FR-15: details plus cheaper generics with the same salt.
medicinesRouter.get(
  "/:id",
  ah(async (req, res) => {
    const medicine = await prisma.medicine.findFirst({
      where: { id: req.params.id, active: true },
      select: publicSelect,
    });
    if (!medicine) throw notFound("Medicine");
    const alternatives = await prisma.medicine.findMany({
      where: {
        active: true,
        id: { not: medicine.id },
        salt: { equals: medicine.salt, mode: "insensitive" },
        strength: medicine.strength,
        pricePaise: { lt: medicine.pricePaise },
      },
      select: publicSelect,
      orderBy: { pricePaise: "asc" },
      take: 5,
    });
    res.json({ ...medicine, cheaperAlternatives: alternatives });
  }),
);

// FR-32, NFR-5: only admins add, edit or remove medicines, stock and prices.
const lowerList = z.array(z.string().trim().min(1).transform((s) => s.toLowerCase())).default([]);
const medicineSchema = z.object({
  name: z.string().trim().min(1).max(120),
  salt: z.string().trim().min(1).max(200).transform((s) => s.toLowerCase()),
  strength: z.string().trim().max(40).optional(),
  form: z.string().trim().max(40).optional(),
  manufacturer: z.string().trim().min(1).max(120),
  category: z.enum(["OTC", "RX"]),
  pricePaise: z.number().int().positive(),
  stock: z.number().int().min(0).default(0),
  uses: z.string().trim().min(1),
  sideEffects: z.string().trim().min(1),
  dosageLabel: z.string().trim().optional(),
  warnings: z.string().trim().optional(),
  isGeneric: z.boolean().default(false),
  indications: lowerList,
  minAgeYears: z.number().int().min(0).max(120).default(0),
  pregnancySafe: z.boolean().default(false),
  interactsWith: lowerList,
});

export const adminMedicinesRouter = Router();
adminMedicinesRouter.use(requireRole("ADMIN"));

adminMedicinesRouter.get(
  "/",
  ah(async (_req, res) => {
    res.json(await prisma.medicine.findMany({ orderBy: { name: "asc" } }));
  }),
);

adminMedicinesRouter.post(
  "/",
  ah(async (req, res) => {
    const data = medicineSchema.parse(req.body);
    const medicine = await prisma.medicine.create({ data });
    await audit(req.user!.id, "medicine.create", "Medicine", medicine.id);
    res.status(201).json(medicine);
  }),
);

adminMedicinesRouter.patch(
  "/:id",
  ah(async (req, res) => {
    const data = medicineSchema.partial().parse(req.body);
    const before = await prisma.medicine.findUnique({ where: { id: req.params.id } });
    if (!before) throw notFound("Medicine");
    const medicine = await prisma.medicine.update({ where: { id: before.id }, data });
    await audit(req.user!.id, "medicine.update", "Medicine", medicine.id, {
      changed: Object.keys(data),
      ...(data.pricePaise !== undefined && { pricePaise: { from: before.pricePaise, to: data.pricePaise } }),
    });
    res.json(medicine);
  }),
);

// Soft delete, so past orders keep their medicine reference.
adminMedicinesRouter.delete(
  "/:id",
  ah(async (req, res) => {
    const { count } = await prisma.medicine.updateMany({ where: { id: req.params.id }, data: { active: false } });
    if (count === 0) throw notFound("Medicine");
    await audit(req.user!.id, "medicine.remove", "Medicine", req.params.id);
    res.status(204).end();
  }),
);
