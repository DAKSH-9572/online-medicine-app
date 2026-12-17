import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/db.js";
import { sms } from "../src/lib/sms.js";

const app = createApp();
const sent: { phone: string; message: string }[] = [];
sms.use({ async send(phone, message) { sent.push({ phone, message }); } });

async function login(phone: string) {
  await request(app).post("/api/v1/auth/otp/request").send({ phone }).expect(200);
  const code = sent.at(-1)!.message.match(/\d{6}/)![0];
  const res = await request(app).post("/api/v1/auth/otp/verify").send({ phone, code }).expect(200);
  return res.body.token as string;
}

let token: string;
let profileId: string;

beforeAll(async () => {
  token = await login("9876543210");
});
afterAll(() => prisma.$disconnect());

describe("auth (FR-1)", () => {
  it("never stores the OTP in plain text (NFR-3)", async () => {
    await request(app).post("/api/v1/auth/otp/request").send({ phone: "9123456780" }).expect(200);
    const code = sent.at(-1)!.message.match(/\d{6}/)![0];
    const row = await prisma.otpCode.findFirst({ where: { phone: "+919123456780" }, orderBy: { createdAt: "desc" } });
    expect(row!.codeHash).not.toContain(code);
  });

  it("rejects a wrong code and an invalid phone", async () => {
    await request(app).post("/api/v1/auth/otp/request").send({ phone: "9000011111" }).expect(200);
    const res = await request(app).post("/api/v1/auth/otp/verify").send({ phone: "9000011111", code: "000000" });
    // The real code could be 000000 one time in a million; accept either way only if so.
    if (sent.at(-1)!.message.startsWith("000000")) return;
    expect(res.status).toBe(400);
    await request(app).post("/api/v1/auth/otp/request").send({ phone: "12345" }).expect(400);
  });

  it("rate-limits OTP requests", async () => {
    const phone = "9000022222";
    for (let i = 0; i < 3; i++) await request(app).post("/api/v1/auth/otp/request").send({ phone }).expect(200);
    await request(app).post("/api/v1/auth/otp/request").send({ phone }).expect(429);
  });

  it("returns the current user", async () => {
    const res = await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${token}`).expect(200);
    expect(res.body.phone).toBe("+919876543210");
    await request(app).get("/api/v1/auth/me").expect(401);
  });
});

describe("profiles (FR-2, FR-3, NFR-6)", () => {
  it("creates a primary profile and family members", async () => {
    const res = await request(app)
      .post("/api/v1/profiles")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Asha", dateOfBirth: "1990-05-01", allergies: ["Ibuprofen"], currentMedicines: [], healthDataConsent: true })
      .expect(201);
    expect(res.body.isPrimary).toBe(true);
    expect(res.body.allergies).toEqual(["ibuprofen"]);
    profileId = res.body.id;

    const kid = await request(app)
      .post("/api/v1/profiles")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Ravi", relation: "son", allergies: ["peanut"] })
      .expect(201);
    expect(kid.body.isPrimary).toBe(false);
    expect(kid.body.allergies).toEqual([]); // no consent, no health data
  });

  it("does not show another user's profile", async () => {
    const other = await login("9811111111");
    await request(app).patch(`/api/v1/profiles/${profileId}`).set("Authorization", `Bearer ${other}`).send({ name: "x" }).expect(404);
  });
});

describe("addresses (FR-4)", () => {
  it("keeps exactly one default address", async () => {
    const auth = { Authorization: `Bearer ${token}` };
    const base = { line1: "12 MG Road", city: "Ahmedabad", state: "Gujarat", pincode: "380001" };
    await request(app).post("/api/v1/addresses").set(auth).send({ ...base, label: "Home" }).expect(201);
    await request(app).post("/api/v1/addresses").set(auth).send({ ...base, label: "Office", isDefault: true }).expect(201);
    const list = await request(app).get("/api/v1/addresses").set(auth).expect(200);
    expect(list.body.filter((a: { isDefault: boolean }) => a.isDefault).map((a: { label: string }) => a.label)).toEqual(["Office"]);
    await request(app).post("/api/v1/addresses").set(auth).send({ ...base, label: "Bad", pincode: "12" }).expect(400);
  });
});

describe("symptom check (FR-5 to FR-12)", () => {
  it("lists symptoms and follow-up questions", async () => {
    const res = await request(app).get("/api/v1/triage/symptoms").expect(200);
    expect(res.body.symptoms.length).toBeGreaterThan(5);
    expect(res.body.questions.fever_temp).toBeDefined();
  });

  it("suggests only safe OTC medicines for a mild case, using the profile", async () => {
    const res = await request(app)
      .post("/api/v1/triage/check")
      .set("Authorization", `Bearer ${token}`)
      .send({ profileId, symptoms: [{ key: "headache", days: 1, severity: "mild" }] })
      .expect(200);
    expect(res.body.level).toBe("MILD");
    const names = res.body.otc.suggested.map((m: { name: string }) => m.name);
    expect(names.length).toBeGreaterThan(0);
    expect(names).not.toContain("Brufen 400"); // allergic to ibuprofen
    expect(res.body.otc.hiddenReasons).toEqual([expect.objectContaining({ name: "Brufen 400" })]);
    expect(res.body.disclaimer).toBeTruthy();
    expect(await prisma.symptomCheck.count({ where: { profileId } })).toBe(1);
  });

  it("returns emergency numbers and no medicines for an emergency", async () => {
    const res = await request(app)
      .post("/api/v1/triage/check")
      .send({ symptoms: [{ text: "chest pain", days: 0, severity: "severe" }], answers: { ageYears: 55 } })
      .expect(200);
    expect(res.body.level).toBe("EMERGENCY");
    expect(res.body.emergencyNumbers).toHaveLength(2);
    expect(res.body.otc).toBeNull();
  });

  it("sends long-lasting symptoms to the right specialty", async () => {
    const res = await request(app)
      .post("/api/v1/triage/check")
      .send({ symptoms: [{ key: "acidity", days: 6, severity: "mild" }], answers: { ageYears: 40 } })
      .expect(200);
    expect(res.body.level).toBe("DOCTOR");
    expect(res.body.specialty).toBe("Gastroenterologist");
  });

  it("asks for age when it is not known", async () => {
    await request(app).post("/api/v1/triage/check").send({ symptoms: [{ key: "fever", days: 1, severity: "mild" }] }).expect(400);
  });
});

describe("medicines (FR-13 to FR-15)", () => {
  it("searches by name, salt and symptom", async () => {
    const byName = await request(app).get("/api/v1/medicines?q=crocin").expect(200);
    expect(byName.body.items[0].name).toBe("Crocin 500");
    const bySalt = await request(app).get("/api/v1/medicines?q=metformin").expect(200);
    expect(bySalt.body.total).toBe(2);
    const bySymptom = await request(app).get("/api/v1/medicines?q=heartburn").expect(200);
    expect(bySymptom.body.items.map((m: { name: string }) => m.name)).toContain("Digene Gel");
    expect(byName.body.items[0].interactsWith).toBeUndefined(); // internal fields stay hidden
  });

  it("shows cheaper generics with the same salt", async () => {
    const list = await request(app).get("/api/v1/medicines?q=crocin").expect(200);
    const res = await request(app).get(`/api/v1/medicines/${list.body.items[0].id}`).expect(200);
    expect(res.body.cheaperAlternatives.map((m: { name: string }) => m.name)).toEqual(["Paracetamol 500 (generic)"]);
  });
});

describe("admin (FR-32, NFR-5, NFR-10, NFR-11)", () => {
  it("only admins can change prices, and changes are audited", async () => {
    const list = await request(app).get("/api/v1/medicines?q=crocin");
    const id = list.body.items[0].id;
    await request(app).patch(`/api/v1/admin/medicines/${id}`).set("Authorization", `Bearer ${token}`).send({ pricePaise: 1 }).expect(403);

    const admin = await login("9000000001");
    await request(app).patch(`/api/v1/admin/medicines/${id}`).set("Authorization", `Bearer ${admin}`).send({ pricePaise: 3200 }).expect(200);
    const log = await prisma.auditLog.findFirst({ where: { entityId: id, action: "medicine.update" } });
    expect(log?.detail).toMatchObject({ pricePaise: { from: 3000, to: 3200 } });
  });

  it("requires a reviewing doctor for every triage rule change", async () => {
    const admin = await login("9000000001");
    await request(app).patch("/api/v1/admin/symptoms/fever").set("Authorization", `Bearer ${admin}`).send({ maxMildDays: 2 }).expect(400);
    const res = await request(app)
      .patch("/api/v1/admin/symptoms/fever")
      .set("Authorization", `Bearer ${admin}`)
      .send({ maxMildDays: 2, reviewedBy: "Dr. Mehta (Reg. 12345)" })
      .expect(200);
    expect(res.body.reviewedBy).toBe("Dr. Mehta (Reg. 12345)");
  });
});
