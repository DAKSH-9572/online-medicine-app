/**
 * Payment gateway (SRS 4.3, FR-17). The interface follows Razorpay's flow:
 *   1. the server creates a gateway order for the amount,
 *   2. the app collects UPI, card or net banking payment in the gateway's checkout,
 *   3. the app sends back payment id and signature, which the server verifies.
 *
 * Without Razorpay keys, a development gateway is used that signs payments the
 * same way, so the whole flow can be tested without real money.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export interface GatewayOrder {
  gatewayOrderId: string;
  amountPaise: number;
  currency: "INR";
}

export interface PaymentGateway {
  readonly name: "razorpay" | "dev";
  /** Public key id the app needs to open checkout (null for dev). */
  readonly publicKey: string | null;
  createOrder(amountPaise: number, receipt: string): Promise<GatewayOrder>;
  verifySignature(gatewayOrderId: string, paymentId: string, signature: string): boolean;
  refund(paymentId: string, amountPaise: number): Promise<void>;
}

/** Razorpay's checkout signature: HMAC-SHA256 of "order_id|payment_id". */
export function signPayment(secret: string, gatewayOrderId: string, paymentId: string): string {
  return createHmac("sha256", secret).update(`${gatewayOrderId}|${paymentId}`).digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

export function devGateway(secret: string): PaymentGateway {
  return {
    name: "dev",
    publicKey: null,
    async createOrder(amountPaise) {
      return { gatewayOrderId: `order_dev_${randomBytes(8).toString("hex")}`, amountPaise, currency: "INR" };
    },
    verifySignature(gatewayOrderId, paymentId, signature) {
      return safeEqualHex(signPayment(secret, gatewayOrderId, paymentId), signature);
    },
    async refund() {},
  };
}

export function razorpayGateway(keyId: string, keySecret: string): PaymentGateway {
  const auth = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
  async function call(path: string, body: unknown) {
    const res = await fetch(`https://api.razorpay.com/v1${path}`, {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Razorpay ${path} failed with ${res.status}`);
    return res.json() as Promise<Record<string, unknown>>;
  }
  return {
    name: "razorpay",
    publicKey: keyId,
    async createOrder(amountPaise, receipt) {
      const order = await call("/orders", { amount: amountPaise, currency: "INR", receipt });
      return { gatewayOrderId: String(order.id), amountPaise, currency: "INR" };
    },
    verifySignature(gatewayOrderId, paymentId, signature) {
      return safeEqualHex(signPayment(keySecret, gatewayOrderId, paymentId), signature);
    },
    async refund(paymentId, amountPaise) {
      await call(`/payments/${encodeURIComponent(paymentId)}/refund`, { amount: amountPaise });
    },
  };
}

let current: PaymentGateway | null = null;

export function gateway(): PaymentGateway {
  if (!current) {
    const { RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, NODE_ENV } = process.env;
    if (RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET) {
      current = razorpayGateway(RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET);
    } else if (NODE_ENV === "production") {
      throw new Error("RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set in production");
    } else {
      current = devGateway(process.env.DEV_PAYMENT_SECRET ?? "dev-payment-secret");
    }
  }
  return current;
}

/** For tests and local wiring. */
export function useGateway(g: PaymentGateway) {
  current = g;
}
