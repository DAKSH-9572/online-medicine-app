import { Router } from "express";
import { z } from "zod";
import { config } from "../../config.js";
import { ah } from "../../lib/async.js";
import { prisma } from "../../lib/db.js";
import { HttpError } from "../../lib/errors.js";
import { sms } from "../../lib/sms.js";
import { requireAuth, signToken } from "../../middleware/auth.js";
import { generateOtp, hashOtp, normalisePhone, otpMatches } from "./otp.js";

export const authRouter = Router();

const phoneSchema = z.string().transform((value, ctx) => {
  const phone = normalisePhone(value);
  if (!phone) {
    ctx.addIssue({ code: "custom", message: "Enter a valid 10-digit Indian mobile number" });
    return z.NEVER;
  }
  return phone;
});

// FR-1: step 1, send an OTP.
authRouter.post(
  "/otp/request",
  ah(async (req, res) => {
    const { phone } = z.object({ phone: phoneSchema }).parse(req.body);
    const windowStart = new Date(Date.now() - config.otp.windowSeconds * 1000);
    const recent = await prisma.otpCode.count({
      where: { phone, createdAt: { gte: windowStart } },
    });
    if (recent >= config.otp.maxRequestsPerWindow) {
      throw new HttpError(429, "Too many OTP requests. Please wait a few minutes.", "OTP_RATE_LIMIT");
    }

    const code = generateOtp();
    await prisma.otpCode.create({
      data: {
        phone,
        codeHash: hashOtp(phone, code),
        expiresAt: new Date(Date.now() + config.otp.ttlSeconds * 1000),
      },
    });
    await sms.send(phone, `${code} is your login code. It expires in 5 minutes. Do not share it.`);
    res.json({ ok: true, expiresInSeconds: config.otp.ttlSeconds });
  }),
);

// FR-1: step 2, verify the OTP; registers the user on first login.
authRouter.post(
  "/otp/verify",
  ah(async (req, res) => {
    const { phone, code } = z
      .object({ phone: phoneSchema, code: z.string().regex(/^\d{6}$/, "The code has 6 digits") })
      .parse(req.body);

    const otp = await prisma.otpCode.findFirst({
      where: { phone, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
    if (!otp || otp.attempts >= config.otp.maxAttempts) {
      throw new HttpError(400, "This code has expired. Please request a new one.", "OTP_EXPIRED");
    }
    if (!otpMatches(phone, code, otp.codeHash)) {
      await prisma.otpCode.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
      throw new HttpError(400, "That code is not right", "OTP_INVALID");
    }
    await prisma.otpCode.update({ where: { id: otp.id }, data: { usedAt: new Date() } });

    const existing = await prisma.user.findUnique({ where: { phone } });
    const user = existing ?? (await prisma.user.create({ data: { phone } }));
    res.json({
      token: signToken({ id: user.id, role: user.role }),
      user: { id: user.id, phone: user.phone, role: user.role },
      isNewUser: !existing,
    });
  }),
);

authRouter.get(
  "/me",
  requireAuth,
  ah(async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { id: true, phone: true, role: true, profiles: true, addresses: true },
    });
    if (!user) throw new HttpError(401, "Account no longer exists", "UNAUTHENTICATED");
    res.json(user);
  }),
);
