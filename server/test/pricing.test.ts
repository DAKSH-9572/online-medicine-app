import { describe, expect, it } from "vitest";
import { applyCoupon, priceCart, type CouponRule, type PricedMedicine } from "../src/modules/cart/pricing.js";
import { checkPrescription } from "../src/modules/orders/rx.js";
import { devGateway, signPayment } from "../src/modules/payments/gateway.js";

const med = (m: Partial<PricedMedicine> & { id: string }): PricedMedicine => ({
  name: m.id, salt: m.id, category: "OTC", pricePaise: 1000, stock: 50, active: true, ...m,
});

describe("priceCart", () => {
  it("totals buyable lines and flags problems", () => {
    const cart = priceCart([
      { medicine: med({ id: "a", pricePaise: 3000 }), quantity: 2 },
      { medicine: med({ id: "b", stock: 1 }), quantity: 3 },
      { medicine: med({ id: "c", stock: 0 }), quantity: 1 },
      { medicine: med({ id: "d", active: false }), quantity: 1 },
      { medicine: med({ id: "e" }), quantity: 11 },
    ]);
    expect(cart.lines.map((l) => l.issue)).toEqual([null, "NOT_ENOUGH_STOCK", "OUT_OF_STOCK", "UNAVAILABLE", "TOO_MANY"]);
    expect(cart.subtotalPaise).toBe(6000);
    expect(cart.itemCount).toBe(2);
    expect(cart.orderable).toBe(false);
  });

  it("marks Rx carts and treats an empty cart as not orderable", () => {
    expect(priceCart([{ medicine: med({ id: "rx", category: "RX" }), quantity: 1 }]).hasRx).toBe(true);
    expect(priceCart([]).orderable).toBe(false);
  });
});

describe("applyCoupon", () => {
  const base: CouponRule = {
    code: "X", percentOff: 10, flatOffPaise: null, maxDiscountPaise: 10000, minOrderPaise: 19900,
    validFrom: null, validUntil: null, usageLimit: null, usedCount: 0, active: true,
  };
  it("applies a capped percentage", () => {
    expect(applyCoupon(base, 50000)).toEqual({ ok: true, discountPaise: 5000 });
    expect(applyCoupon(base, 500000)).toEqual({ ok: true, discountPaise: 10000 });
  });
  it("never discounts below zero", () => {
    expect(applyCoupon({ ...base, percentOff: null, flatOffPaise: 99999, minOrderPaise: 0 }, 5000)).toEqual({ ok: true, discountPaise: 5000 });
  });
  it.each([
    ["inactive", { active: false }, 50000, /no longer active/],
    ["not started", { validFrom: new Date(Date.now() + 86400000) }, 50000, /not valid yet/],
    ["expired", { validUntil: new Date(Date.now() - 1000) }, 50000, /expired/],
    ["used up", { usageLimit: 5, usedCount: 5 }, 50000, /fully used/],
    ["below minimum", {}, 10000, /99 more/],
  ])("rejects a coupon that is %s", (_l, patch, subtotal, reason) => {
    const r = applyCoupon({ ...base, ...patch }, subtotal as number);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(reason as RegExp);
  });
});

describe("checkPrescription (FR-18)", () => {
  const lines = [
    { name: "Mox 500", salt: "amoxicillin", category: "RX" as const },
    { name: "Crocin", salt: "paracetamol", category: "OTC" as const },
  ];
  const rx = { userId: "u1", status: "APPROVED" as const, expiresOn: null, medicines: ["Amoxicillin"] };

  it("passes OTC-only carts with no prescription", () => {
    expect(checkPrescription([lines[1]], "u1", null).ok).toBe(true);
  });
  it("passes when an approved prescription lists the salt", () => {
    expect(checkPrescription(lines, "u1", rx).ok).toBe(true);
  });
  it.each([
    ["missing", null, "RX_PRESCRIPTION_REQUIRED"],
    ["someone else's", { ...rx, userId: "u2" }, "RX_PRESCRIPTION_REQUIRED"],
    ["pending", { ...rx, status: "PENDING" as const }, "RX_NOT_APPROVED"],
    ["rejected", { ...rx, status: "REJECTED" as const }, "RX_NOT_APPROVED"],
    ["expired", { ...rx, expiresOn: new Date(Date.now() - 1000) }, "RX_EXPIRED"],
    ["for other medicines", { ...rx, medicines: ["azithromycin"] }, "RX_NOT_COVERED"],
  ])("blocks a prescription that is %s", (_l, p, code) => {
    const r = checkPrescription(lines, "u1", p);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe(code);
  });
});

describe("dev payment gateway", () => {
  it("verifies Razorpay-style signatures", async () => {
    const g = devGateway("s3cret");
    const { gatewayOrderId } = await g.createOrder(1000, "r1");
    expect(g.verifySignature(gatewayOrderId, "pay_1", signPayment("s3cret", gatewayOrderId, "pay_1"))).toBe(true);
    expect(g.verifySignature(gatewayOrderId, "pay_2", signPayment("s3cret", gatewayOrderId, "pay_1"))).toBe(false);
    expect(g.verifySignature(gatewayOrderId, "pay_1", "not-hex")).toBe(false);
  });
});
