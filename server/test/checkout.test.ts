import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/db.js";
import { devGateway, signPayment, useGateway } from "../src/modules/payments/gateway.js";
import { releaseUnpaidOrders, UNPAID_HOLD_MINUTES } from "../src/modules/orders/service.js";
import { login } from "./helpers.js";

const SECRET = "test-payment-secret";
const refunds: string[] = [];
const g = devGateway(SECRET);
useGateway({ ...g, refund: async (paymentId) => void refunds.push(paymentId) });

const app = createApp();
let auth: { Authorization: string };
let addressId: string;
let userId: string;

const medId = async (name: string) => (await prisma.medicine.findFirstOrThrow({ where: { name } })).id;
const stockOf = async (name: string) => (await prisma.medicine.findFirstOrThrow({ where: { name } })).stock;
const put = (id: string, quantity: number) => request(app).put(`/api/v1/cart/items/${id}`).set(auth).send({ quantity });

beforeAll(async () => {
  auth = { Authorization: `Bearer ${await login(app, "9700000001")}` };
  userId = (await prisma.user.findUniqueOrThrow({ where: { phone: "+919700000001" } })).id;
  const res = await request(app)
    .post("/api/v1/addresses")
    .set(auth)
    .send({ label: "Home", line1: "5 Ring Road", city: "Surat", state: "Gujarat", pincode: "395001" })
    .expect(201);
  addressId = res.body.id;
});
afterAll(() => prisma.$disconnect());

describe("cart (FR-16)", () => {
  it("adds, updates and removes items", async () => {
    const crocin = await medId("Crocin 500");
    let res = await put(crocin, 2).expect(200);
    expect(res.body.subtotalPaise).toBe(6000);
    res = await put(crocin, 3).expect(200);
    expect(res.body.lines).toHaveLength(1);
    expect(res.body.subtotalPaise).toBe(9000);
    res = await put(crocin, 0).expect(200);
    expect(res.body.lines).toHaveLength(0);
    await put(crocin, 11).expect(400);
    await put("no-such-medicine", 1).expect(404);
  });

  it("previews a coupon", async () => {
    await put(await medId("Digene Gel"), 2).expect(200); // ₹300
    const ok = await request(app).get("/api/v1/cart?coupon=welcome10").set(auth).expect(200);
    expect(ok.body.coupon).toMatchObject({ valid: true, discountPaise: 3000 });
    expect(ok.body.totalPaise).toBe(27000);
    const bad = await request(app).get("/api/v1/cart?coupon=NOPE").set(auth).expect(200);
    expect(bad.body.coupon.valid).toBe(false);
    await request(app).delete("/api/v1/cart").set(auth).expect(204);
  });

  it("needs login", async () => {
    await request(app).get("/api/v1/cart").expect(401);
  });
});

describe("checkout", () => {
  it("places a cash-on-delivery order, reserves stock and empties the cart", async () => {
    const before = await stockOf("Digene Gel");
    await put(await medId("Digene Gel"), 2);
    const res = await request(app)
      .post("/api/v1/orders")
      .set(auth)
      .send({ addressId, paymentMode: "COD", couponCode: "welcome10" })
      .expect(201);
    expect(res.body.order).toMatchObject({ status: "PLACED", paymentStatus: "COD", subtotalPaise: 30000, discountPaise: 3000, totalPaise: 27000, couponCode: "WELCOME10" });
    expect(res.body.order.shippingAddress.city).toBe("Surat");
    expect(res.body.payment).toBeNull();
    expect(await stockOf("Digene Gel")).toBe(before - 2);
    expect((await request(app).get("/api/v1/cart").set(auth)).body.lines).toHaveLength(0);
    expect((await prisma.coupon.findUniqueOrThrow({ where: { code: "WELCOME10" } })).usedCount).toBe(1);
  });

  it("rejects an empty cart, someone else's address and a bad coupon", async () => {
    await request(app).post("/api/v1/orders").set(auth).send({ addressId, paymentMode: "COD" }).expect(400);
    await put(await medId("Crocin 500"), 1);
    const other = await login(app, "9700000002");
    await request(app).post("/api/v1/orders").set({ Authorization: `Bearer ${other}` }).send({ addressId, paymentMode: "COD" }).expect(404);
    const res = await request(app).post("/api/v1/orders").set(auth).send({ addressId, paymentMode: "COD", couponCode: "WELCOME10" }).expect(400);
    expect(res.body.code).toBe("COUPON_INVALID"); // ₹30 is below the ₹199 minimum
    await request(app).delete("/api/v1/cart").set(auth);
  });

  it("blocks prescription medicines without a verified prescription (FR-18)", async () => {
    await put(await medId("Mox 500"), 1);
    const res = await request(app).post("/api/v1/orders").set(auth).send({ addressId, paymentMode: "COD" }).expect(403);
    expect(res.body.code).toBe("RX_PRESCRIPTION_REQUIRED");

    const pending = await prisma.prescription.create({ data: { userId, fileKey: "k", fileMime: "image/jpeg", medicines: ["amoxicillin"] } });
    const res2 = await request(app).post("/api/v1/orders").set(auth).send({ addressId, paymentMode: "COD", prescriptionId: pending.id }).expect(403);
    expect(res2.body.code).toBe("RX_NOT_APPROVED");

    await prisma.prescription.update({ where: { id: pending.id }, data: { status: "APPROVED" } });
    const ok = await request(app).post("/api/v1/orders").set(auth).send({ addressId, paymentMode: "COD", prescriptionId: pending.id }).expect(201);
    expect(ok.body.order.prescriptionId).toBe(pending.id); // NFR-12: stored for audit
  });

  it("refuses when stock runs out between cart and checkout", async () => {
    const id = await medId("Strepsils");
    await put(id, 2);
    await prisma.medicine.update({ where: { id }, data: { stock: 1 } });
    const res = await request(app).post("/api/v1/orders").set(auth).send({ addressId, paymentMode: "COD" }).expect(409);
    expect(res.body.code).toBe("CART_NOT_ORDERABLE");
    await prisma.medicine.update({ where: { id }, data: { stock: 250 } });
    await request(app).delete("/api/v1/cart").set(auth);
  });

  it("sells the last unit only once when two people check out together", async () => {
    const id = await medId("Benadryl DR");
    await prisma.medicine.update({ where: { id }, data: { stock: 1 } });
    const buyers = await Promise.all(["9700000011", "9700000012", "9700000013"].map((p) => login(app, p)));
    const addresses = await Promise.all(
      buyers.map(async (t) => {
        const a = { Authorization: `Bearer ${t}` };
        await request(app).put(`/api/v1/cart/items/${id}`).set(a).send({ quantity: 1 }).expect(200);
        const r = await request(app).post("/api/v1/addresses").set(a).send({ label: "H", line1: "x", city: "y", state: "z", pincode: "400001" });
        return { a, addressId: r.body.id };
      }),
    );
    const results = await Promise.all(addresses.map(({ a, addressId }) => request(app).post("/api/v1/orders").set(a).send({ addressId, paymentMode: "COD" })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await stockOf("Benadryl DR")).toBe(0);
  });
});

describe("online payment (FR-17)", () => {
  it("creates a gateway order and confirms a signed payment", async () => {
    await put(await medId("Crocin 500"), 1);
    const res = await request(app).post("/api/v1/orders").set(auth).send({ addressId, paymentMode: "UPI" }).expect(201);
    expect(res.body.order.paymentStatus).toBe("PENDING");
    expect(res.body.payment).toMatchObject({ gateway: "dev", amountPaise: 3000, currency: "INR" });
    const { gatewayOrderId } = res.body.payment;
    const id = res.body.order.id;

    await request(app).post(`/api/v1/orders/${id}/payment/verify`).set(auth).send({ paymentId: "pay_1", signature: "ab".repeat(32) }).expect(400);
    const paid = await request(app)
      .post(`/api/v1/orders/${id}/payment/verify`)
      .set(auth)
      .send({ paymentId: "pay_1", signature: signPayment(SECRET, gatewayOrderId, "pay_1") })
      .expect(200);
    expect(paid.body.paymentStatus).toBe("PAID");
  });

  it("releases stock from orders left unpaid, and refunds a late payment", async () => {
    const before = await stockOf("Crocin 500");
    await put(await medId("Crocin 500"), 2);
    const res = await request(app).post("/api/v1/orders").set(auth).send({ addressId, paymentMode: "CARD" }).expect(201);
    expect(await stockOf("Crocin 500")).toBe(before - 2);

    await prisma.order.update({ where: { id: res.body.order.id }, data: { createdAt: new Date(Date.now() - (UNPAID_HOLD_MINUTES + 1) * 60_000) } });
    expect(await releaseUnpaidOrders()).toBe(1);
    expect(await stockOf("Crocin 500")).toBe(before);

    const late = await request(app)
      .post(`/api/v1/orders/${res.body.order.id}/payment/verify`)
      .set(auth)
      .send({ paymentId: "pay_late", signature: signPayment(SECRET, res.body.payment.gatewayOrderId, "pay_late") })
      .expect(409);
    expect(late.body.code).toBe("ORDER_CANCELLED_REFUNDED");
    expect(refunds).toContain("pay_late");
  });
});

describe("cancel (FR-28)", () => {
  it("cancels before packing, returns stock, refunds paid orders", async () => {
    const before = await stockOf("Electral ORS");
    await put(await medId("Electral ORS"), 3);
    const res = await request(app).post("/api/v1/orders").set(auth).send({ addressId, paymentMode: "NETBANKING" }).expect(201);
    const id = res.body.order.id;
    await request(app)
      .post(`/api/v1/orders/${id}/payment/verify`)
      .set(auth)
      .send({ paymentId: "pay_c", signature: signPayment(SECRET, res.body.payment.gatewayOrderId, "pay_c") })
      .expect(200);

    const cancelled = await request(app).post(`/api/v1/orders/${id}/cancel`).set(auth).expect(200);
    expect(cancelled.body).toMatchObject({ status: "CANCELLED", paymentStatus: "REFUNDED" });
    expect(await stockOf("Electral ORS")).toBe(before);
    expect(refunds).toContain("pay_c");
    await request(app).post(`/api/v1/orders/${id}/cancel`).set(auth).expect(409);
  });

  it("does not cancel a packed order or someone else's", async () => {
    await put(await medId("Electral ORS"), 1);
    const res = await request(app).post("/api/v1/orders").set(auth).send({ addressId, paymentMode: "COD" }).expect(201);
    const other = await login(app, "9700000003");
    await request(app).post(`/api/v1/orders/${res.body.order.id}/cancel`).set({ Authorization: `Bearer ${other}` }).expect(404);
    await prisma.order.update({ where: { id: res.body.order.id }, data: { status: "PACKED" } });
    const r = await request(app).post(`/api/v1/orders/${res.body.order.id}/cancel`).set(auth).expect(409);
    expect(r.body.code).toBe("NOT_CANCELLABLE");
  });

  it("lists the user's orders with their timeline", async () => {
    const list = await request(app).get("/api/v1/orders").set(auth).expect(200);
    expect(list.body.length).toBeGreaterThan(3);
    const one = await request(app).get(`/api/v1/orders/${list.body[0].id}`).set(auth).expect(200);
    expect(one.body.events[0].status).toBe("PLACED");
  });
});

describe("admin coupons", () => {
  it("lets only admins create coupons", async () => {
    await request(app).post("/api/v1/admin/coupons").set(auth).send({ code: "X", percentOff: 5 }).expect(403);
    const admin = { Authorization: `Bearer ${await login(app, "9000000001")}` };
    await request(app).post("/api/v1/admin/coupons").set(admin).send({ code: "both", percentOff: 5, flatOffPaise: 100 }).expect(400);
    const res = await request(app).post("/api/v1/admin/coupons").set(admin).send({ code: "flat50", flatOffPaise: 5000 }).expect(201);
    expect(res.body.code).toBe("FLAT50");
  });
});
