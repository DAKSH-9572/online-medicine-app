/**
 * Cart pricing and coupon rules (SRS FR-16). Pure functions, all money in paise.
 */

export const MAX_QTY_PER_ITEM = 10;

export interface PricedMedicine {
  id: string;
  name: string;
  salt: string;
  category: "OTC" | "RX";
  pricePaise: number;
  stock: number;
  active: boolean;
}

export interface CartLineInput {
  medicine: PricedMedicine;
  quantity: number;
}

export type LineIssue = "UNAVAILABLE" | "OUT_OF_STOCK" | "NOT_ENOUGH_STOCK" | "TOO_MANY";

export interface PricedLine {
  medicineId: string;
  name: string;
  salt: string;
  category: "OTC" | "RX";
  unitPricePaise: number;
  quantity: number;
  lineTotalPaise: number;
  issue: LineIssue | null;
  stock: number;
}

export interface PricedCart {
  lines: PricedLine[];
  subtotalPaise: number;
  itemCount: number;
  hasRx: boolean;
  /** True when every line can be ordered as it is. */
  orderable: boolean;
}

function lineIssue({ medicine, quantity }: CartLineInput): LineIssue | null {
  if (!medicine.active) return "UNAVAILABLE";
  if (medicine.stock <= 0) return "OUT_OF_STOCK";
  if (quantity > MAX_QTY_PER_ITEM) return "TOO_MANY";
  if (quantity > medicine.stock) return "NOT_ENOUGH_STOCK";
  return null;
}

export function priceCart(input: CartLineInput[]): PricedCart {
  const lines = input.map((line): PricedLine => {
    const { medicine, quantity } = line;
    return {
      medicineId: medicine.id,
      name: medicine.name,
      salt: medicine.salt,
      category: medicine.category,
      unitPricePaise: medicine.pricePaise,
      quantity,
      lineTotalPaise: medicine.pricePaise * quantity,
      issue: lineIssue(line),
      stock: medicine.stock,
    };
  });
  // Lines that cannot be bought do not count toward the total.
  const buyable = lines.filter((l) => l.issue === null);
  return {
    lines,
    subtotalPaise: buyable.reduce((sum, l) => sum + l.lineTotalPaise, 0),
    itemCount: buyable.reduce((sum, l) => sum + l.quantity, 0),
    hasRx: lines.some((l) => l.category === "RX"),
    orderable: lines.length > 0 && lines.every((l) => l.issue === null),
  };
}

export interface CouponRule {
  code: string;
  percentOff: number | null;
  flatOffPaise: number | null;
  maxDiscountPaise: number | null;
  minOrderPaise: number;
  validFrom: Date | null;
  validUntil: Date | null;
  usageLimit: number | null;
  usedCount: number;
  active: boolean;
}

export type CouponResult =
  | { ok: true; discountPaise: number }
  | { ok: false; reason: string };

export function applyCoupon(coupon: CouponRule, subtotalPaise: number, now = new Date()): CouponResult {
  if (!coupon.active) return { ok: false, reason: "This coupon is no longer active" };
  if (coupon.validFrom && now < coupon.validFrom) return { ok: false, reason: "This coupon is not valid yet" };
  if (coupon.validUntil && now > coupon.validUntil) return { ok: false, reason: "This coupon has expired" };
  if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
    return { ok: false, reason: "This coupon has been fully used" };
  }
  if (subtotalPaise < coupon.minOrderPaise) {
    return { ok: false, reason: `Add items worth ₹${formatRupees(coupon.minOrderPaise - subtotalPaise)} more to use this coupon` };
  }

  let discount = 0;
  if (coupon.percentOff) {
    discount = Math.floor((subtotalPaise * coupon.percentOff) / 100);
    if (coupon.maxDiscountPaise !== null) discount = Math.min(discount, coupon.maxDiscountPaise);
  } else if (coupon.flatOffPaise) {
    discount = coupon.flatOffPaise;
  }
  // A discount can never make the total negative.
  return { ok: true, discountPaise: Math.min(discount, subtotalPaise) };
}

export const formatRupees = (paise: number) => (paise / 100).toFixed(2).replace(/\.00$/, "");
