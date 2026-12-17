import type { OrderStatus } from "@prisma/client";
import { prisma } from "../../lib/db.js";
import { HttpError, notFound } from "../../lib/errors.js";
import { checkCoupon, loadCart, normaliseCode } from "../cart/service.js";
import { gateway } from "../payments/gateway.js";
import { checkPrescription } from "./rx.js";

export interface CheckoutInput {
  userId: string;
  addressId: string;
  paymentMode: "UPI" | "CARD" | "NETBANKING" | "COD";
  couponCode?: string;
  prescriptionId?: string;
}

/** FR-28: orders can be cancelled until they are packed. */
export const CANCELLABLE: OrderStatus[] = ["PLACED", "VERIFIED"];

/** How long an unpaid online order holds its stock. */
export const UNPAID_HOLD_MINUTES = 30;

class StockConflict extends Error {
  constructor(public medicineName: string) {
    super(medicineName);
  }
}

export async function checkout(input: CheckoutInput) {
  const { userId } = input;

  const address = await prisma.address.findFirst({ where: { id: input.addressId, userId } });
  if (!address) throw notFound("Address");

  const cart = await loadCart(userId);
  if (cart.lines.length === 0) throw new HttpError(400, "Your cart is empty", "CART_EMPTY");
  if (!cart.orderable) {
    throw new HttpError(409, "Some items in your cart are not available in that quantity", "CART_NOT_ORDERABLE");
  }

  // FR-18: block Rx checkout without a verified prescription.
  const prescription = input.prescriptionId
    ? await prisma.prescription.findUnique({ where: { id: input.prescriptionId } })
    : null;
  const rx = checkPrescription(cart.lines, userId, prescription);
  if (!rx.ok) throw new HttpError(403, rx.message + (rx.missing ? `: ${rx.missing.join(", ")}` : ""), rx.code);

  let discountPaise = 0;
  let couponId: string | null = null;
  if (input.couponCode) {
    const { coupon, result } = await checkCoupon(input.couponCode, cart.subtotalPaise);
    if (!result.ok) throw new HttpError(400, result.reason, "COUPON_INVALID");
    discountPaise = result.discountPaise;
    couponId = coupon!.id;
  }
  const totalPaise = cart.subtotalPaise - discountPaise;
  const isCod = input.paymentMode === "COD";

  let order;
  try {
    order = await prisma.$transaction(async (tx) => {
      // Reserve stock; the conditional update fails if someone else bought it first.
      for (const line of cart.lines) {
        const { count } = await tx.medicine.updateMany({
          where: { id: line.medicineId, active: true, stock: { gte: line.quantity }, pricePaise: line.unitPricePaise },
          data: { stock: { decrement: line.quantity } },
        });
        if (count !== 1) throw new StockConflict(line.name);
      }
      if (couponId) {
        const used = await tx.$executeRaw`
          UPDATE "Coupon" SET "usedCount" = "usedCount" + 1
          WHERE id = ${couponId} AND ("usageLimit" IS NULL OR "usedCount" < "usageLimit")`;
        if (used !== 1) throw new HttpError(400, "This coupon has been fully used", "COUPON_INVALID");
      }
      const created = await tx.order.create({
        data: {
          userId,
          addressId: address.id,
          shippingAddress: {
            label: address.label,
            line1: address.line1,
            line2: address.line2,
            city: address.city,
            state: address.state,
            pincode: address.pincode,
          },
          paymentMode: input.paymentMode,
          paymentStatus: isCod ? "COD" : "PENDING",
          subtotalPaise: cart.subtotalPaise,
          discountPaise,
          totalPaise,
          couponCode: input.couponCode ? normaliseCode(input.couponCode) : null,
          prescriptionId: prescription?.id,
          items: {
            create: cart.lines.map((l) => ({
              medicineId: l.medicineId,
              name: l.name,
              pricePaise: l.unitPricePaise,
              quantity: l.quantity,
            })),
          },
          events: { create: { status: "PLACED", actorId: userId } },
        },
        include: { items: true },
      });
      await tx.cartItem.deleteMany({ where: { userId } });
      return created;
    });
  } catch (err) {
    if (err instanceof StockConflict) {
      throw new HttpError(409, `${err.medicineName} just went out of stock or changed price. Please review your cart.`, "STOCK_CHANGED");
    }
    throw err;
  }

  if (isCod) return { order, payment: null };

  // Online payment: open a gateway order. If that fails, give the stock back.
  try {
    const g = gateway();
    const gatewayOrder = await g.createOrder(totalPaise, order.id);
    const updated = await prisma.order.update({
      where: { id: order.id },
      data: { gatewayOrderId: gatewayOrder.gatewayOrderId },
      include: { items: true },
    });
    return {
      order: updated,
      payment: { gateway: g.name, keyId: g.publicKey, ...gatewayOrder },
    };
  } catch (err) {
    await cancelOrder(order.id, null, "Payment could not be started");
    throw new HttpError(502, "We could not start the payment. Please try again.", "PAYMENT_START_FAILED");
  }
}

/** Mark an online order paid after checking the gateway's signature. */
export async function confirmPayment(userId: string, orderId: string, paymentId: string, signature: string) {
  const order = await prisma.order.findFirst({ where: { id: orderId, userId } });
  if (!order) throw notFound("Order");
  if (order.paymentStatus === "PAID") return order; // idempotent retry from the app
  if (!order.gatewayOrderId) {
    throw new HttpError(409, "This order is not waiting for payment", "PAYMENT_NOT_PENDING");
  }
  if (!gateway().verifySignature(order.gatewayOrderId, paymentId, signature)) {
    throw new HttpError(400, "Payment could not be verified", "PAYMENT_SIGNATURE_INVALID");
  }
  // Paid after the order was released for non-payment: give the money back.
  if (order.status === "CANCELLED") {
    await gateway().refund(paymentId, order.totalPaise);
    await prisma.order.update({ where: { id: order.id }, data: { paymentStatus: "REFUNDED", gatewayPaymentId: paymentId } });
    throw new HttpError(409, "This order was cancelled before payment arrived. Your money will be refunded.", "ORDER_CANCELLED_REFUNDED");
  }
  return prisma.order.update({
    where: { id: order.id },
    data: { paymentStatus: "PAID", gatewayPaymentId: paymentId, paidAt: new Date() },
  });
}

/**
 * Cancel an order, return its stock and refund online payments (FR-28).
 * `actorId` is null for system cancellations.
 */
export async function cancelOrder(orderId: string, actorId: string | null, note: string) {
  const order = await prisma.$transaction(async (tx) => {
    const current = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!current) throw notFound("Order");
    if (!CANCELLABLE.includes(current.status)) {
      throw new HttpError(409, "This order can no longer be cancelled because it has been packed", "NOT_CANCELLABLE");
    }
    // Guard against a concurrent status change between read and write.
    const { count } = await tx.order.updateMany({
      where: { id: orderId, status: current.status },
      data: {
        status: "CANCELLED",
        paymentStatus: current.paymentStatus === "PAID" ? "REFUNDED" : current.paymentStatus === "PENDING" ? "FAILED" : current.paymentStatus,
      },
    });
    if (count !== 1) throw new HttpError(409, "The order changed. Please refresh.", "ORDER_CHANGED");
    for (const item of current.items) {
      await tx.medicine.update({ where: { id: item.medicineId }, data: { stock: { increment: item.quantity } } });
    }
    if (current.couponCode) {
      await tx.coupon.updateMany({
        where: { code: current.couponCode, usedCount: { gt: 0 } },
        data: { usedCount: { decrement: 1 } },
      });
    }
    await tx.orderEvent.create({ data: { orderId, status: "CANCELLED", actorId, note } });
    return current;
  });

  if (order.paymentStatus === "PAID" && order.gatewayPaymentId) {
    await gateway().refund(order.gatewayPaymentId, order.totalPaise);
  }
  return prisma.order.findUnique({ where: { id: orderId }, include: { items: true, events: true } });
}

/**
 * Release stock held by online orders that were never paid. Meant to run on a
 * schedule (for example every 10 minutes).
 */
export async function releaseUnpaidOrders(now = new Date()) {
  const cutoff = new Date(now.getTime() - UNPAID_HOLD_MINUTES * 60_000);
  const stale = await prisma.order.findMany({
    where: { paymentStatus: "PENDING", status: { in: CANCELLABLE }, createdAt: { lt: cutoff } },
    select: { id: true },
  });
  for (const { id } of stale) {
    await cancelOrder(id, null, "Payment not completed in time").catch(() => undefined);
  }
  return stale.length;
}
