import { Router } from "express";
import { z } from "zod";
import { ah } from "../../lib/async.js";
import { prisma } from "../../lib/db.js";
import { notFound } from "../../lib/errors.js";
import { requireAuth } from "../../middleware/auth.js";
import { MAX_QTY_PER_ITEM } from "./pricing.js";
import { checkCoupon, loadCart } from "./service.js";

export const cartRouter = Router();
cartRouter.use(requireAuth);

/** Cart with prices, stock problems and an optional coupon preview (FR-16). */
async function cartView(userId: string, couponCode?: string) {
  const cart = await loadCart(userId);
  let coupon = null;
  let discountPaise = 0;
  if (couponCode) {
    const { result } = await checkCoupon(couponCode, cart.subtotalPaise);
    coupon = result.ok
      ? { code: couponCode.toUpperCase(), valid: true, discountPaise: result.discountPaise }
      : { code: couponCode.toUpperCase(), valid: false, reason: result.reason };
    if (result.ok) discountPaise = result.discountPaise;
  }
  return {
    ...cart,
    coupon,
    discountPaise,
    totalPaise: cart.subtotalPaise - discountPaise,
    // FR-18: shown up front so the user is not surprised at checkout.
    prescriptionRequired: cart.hasRx,
  };
}

cartRouter.get(
  "/",
  ah(async (req, res) => {
    const { coupon } = z.object({ coupon: z.string().max(40).optional() }).parse(req.query);
    res.json(await cartView(req.user!.id, coupon));
  }),
);

// Set the quantity of one medicine; 0 removes it.
cartRouter.put(
  "/items/:medicineId",
  ah(async (req, res) => {
    const { quantity } = z
      .object({ quantity: z.number().int().min(0).max(MAX_QTY_PER_ITEM, `At most ${MAX_QTY_PER_ITEM} of one medicine`) })
      .parse(req.body);
    const userId = req.user!.id;
    const { medicineId } = req.params;

    if (quantity === 0) {
      await prisma.cartItem.deleteMany({ where: { userId, medicineId } });
    } else {
      const medicine = await prisma.medicine.findFirst({ where: { id: medicineId, active: true } });
      if (!medicine) throw notFound("Medicine");
      await prisma.cartItem.upsert({
        where: { userId_medicineId: { userId, medicineId } },
        create: { userId, medicineId, quantity },
        update: { quantity },
      });
    }
    res.json(await cartView(userId));
  }),
);

cartRouter.delete(
  "/items/:medicineId",
  ah(async (req, res) => {
    await prisma.cartItem.deleteMany({ where: { userId: req.user!.id, medicineId: req.params.medicineId } });
    res.json(await cartView(req.user!.id));
  }),
);

cartRouter.delete(
  "/",
  ah(async (req, res) => {
    await prisma.cartItem.deleteMany({ where: { userId: req.user!.id } });
    res.status(204).end();
  }),
);
