import { prisma } from "../../lib/db.js";
import { applyCoupon, priceCart, type CouponResult } from "./pricing.js";

export const normaliseCode = (code: string) => code.trim().toUpperCase();

export async function loadCart(userId: string) {
  const items = await prisma.cartItem.findMany({
    where: { userId },
    include: { medicine: true },
    orderBy: { createdAt: "asc" },
  });
  return priceCart(items.map((i) => ({ medicine: i.medicine, quantity: i.quantity })));
}

export async function checkCoupon(code: string, subtotalPaise: number) {
  const coupon = await prisma.coupon.findUnique({ where: { code: normaliseCode(code) } });
  const result: CouponResult = coupon
    ? applyCoupon(coupon, subtotalPaise)
    : { ok: false, reason: "We could not find that coupon" };
  return { coupon, result };
}
