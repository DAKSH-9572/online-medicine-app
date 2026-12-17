import { Router } from "express";
import { z } from "zod";
import { ah } from "../../lib/async.js";
import { audit } from "../../lib/audit.js";
import { prisma } from "../../lib/db.js";
import { notFound } from "../../lib/errors.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { cancelOrder, checkout, confirmPayment, releaseUnpaidOrders } from "./service.js";

export const ordersRouter = Router();
ordersRouter.use(requireAuth);

// FR-16, FR-17, FR-18: place an order from the cart.
ordersRouter.post(
  "/",
  ah(async (req, res) => {
    const body = z
      .object({
        addressId: z.string().min(1),
        paymentMode: z.enum(["UPI", "CARD", "NETBANKING", "COD"]),
        couponCode: z.string().trim().max(40).optional(),
        prescriptionId: z.string().optional(),
      })
      .parse(req.body);
    const result = await checkout({ ...body, userId: req.user!.id });
    res.status(201).json(result);
  }),
);

ordersRouter.get(
  "/",
  ah(async (req, res) => {
    res.json(
      await prisma.order.findMany({
        where: { userId: req.user!.id },
        include: { items: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    );
  }),
);

ordersRouter.get(
  "/:id",
  ah(async (req, res) => {
    const order = await prisma.order.findFirst({
      where: { id: req.params.id, userId: req.user!.id },
      include: { items: true, events: { orderBy: { createdAt: "asc" } } },
    });
    if (!order) throw notFound("Order");
    res.json(order);
  }),
);

// FR-17: confirm an online payment with the gateway's signature.
ordersRouter.post(
  "/:id/payment/verify",
  ah(async (req, res) => {
    const { paymentId, signature } = z
      .object({ paymentId: z.string().min(1).max(100), signature: z.string().min(1).max(200) })
      .parse(req.body);
    res.json(await confirmPayment(req.user!.id, req.params.id, paymentId, signature));
  }),
);

// FR-28: cancel before packing.
ordersRouter.post(
  "/:id/cancel",
  ah(async (req, res) => {
    const order = await prisma.order.findFirst({ where: { id: req.params.id, userId: req.user!.id } });
    if (!order) throw notFound("Order");
    res.json(await cancelOrder(order.id, req.user!.id, "Cancelled by customer"));
  }),
);

// Admin: coupons (FR-16) and releasing unpaid orders.
export const adminCouponsRouter = Router();
adminCouponsRouter.use(requireRole("ADMIN"));

const couponSchema = z
  .object({
    code: z.string().trim().min(3).max(40).regex(/^[A-Za-z0-9_-]+$/).transform((s) => s.toUpperCase()),
    description: z.string().trim().max(200).optional(),
    percentOff: z.number().int().min(1).max(100).optional(),
    flatOffPaise: z.number().int().positive().optional(),
    maxDiscountPaise: z.number().int().positive().optional(),
    minOrderPaise: z.number().int().min(0).default(0),
    validFrom: z.coerce.date().optional(),
    validUntil: z.coerce.date().optional(),
    usageLimit: z.number().int().positive().optional(),
    active: z.boolean().default(true),
  })
  .refine((c) => Boolean(c.percentOff) !== Boolean(c.flatOffPaise), "Give either percentOff or flatOffPaise");

adminCouponsRouter.get(
  "/",
  ah(async (_req, res) => {
    res.json(await prisma.coupon.findMany({ orderBy: { createdAt: "desc" } }));
  }),
);

adminCouponsRouter.post(
  "/",
  ah(async (req, res) => {
    const coupon = await prisma.coupon.create({ data: couponSchema.parse(req.body) });
    await audit(req.user!.id, "coupon.create", "Coupon", coupon.id);
    res.status(201).json(coupon);
  }),
);

adminCouponsRouter.patch(
  "/:code",
  ah(async (req, res) => {
    const data = z
      .object({ active: z.boolean().optional(), validUntil: z.coerce.date().optional(), usageLimit: z.number().int().positive().optional(), description: z.string().max(200).optional() })
      .parse(req.body);
    const existing = await prisma.coupon.findUnique({ where: { code: req.params.code.toUpperCase() } });
    if (!existing) throw notFound("Coupon");
    const coupon = await prisma.coupon.update({ where: { id: existing.id }, data });
    await audit(req.user!.id, "coupon.update", "Coupon", coupon.id, { changed: Object.keys(data) });
    res.json(coupon);
  }),
);

export const adminOrdersRouter = Router();
adminOrdersRouter.use(requireRole("ADMIN"));

adminOrdersRouter.post(
  "/release-unpaid",
  ah(async (_req, res) => {
    res.json({ released: await releaseUnpaidOrders() });
  }),
);
