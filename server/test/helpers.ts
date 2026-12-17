import request from "supertest";
import type { Express } from "express";
import { sms } from "../src/lib/sms.js";

const sent: string[] = [];
sms.use({ async send(_phone, message) { sent.push(message); } });

export async function login(app: Express, phone: string): Promise<string> {
  await request(app).post("/api/v1/auth/otp/request").send({ phone }).expect(200);
  const code = sent.at(-1)!.match(/\d{6}/)![0];
  const res = await request(app).post("/api/v1/auth/otp/verify").send({ phone, code }).expect(200);
  return res.body.token;
}
