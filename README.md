# Online Medicine App

Users enter their symptoms, get safe guidance, buy medicines, and are directed to a
nearby doctor when a case needs medical attention. Requirements: [`docs/SRS.pdf`](docs/SRS.pdf).

> The app never diagnoses. Every symptom check ends in one of three outcomes:
> **Mild** (OTC suggestions only, allergy-checked), **See a doctor**, or **Emergency** (112 / 108).

## Repository layout

| Folder    | What                                          | Status       |
|-----------|-----------------------------------------------|--------------|
| `server/` | REST API: Node.js, Express, Prisma, PostgreSQL | In progress  |
| `web/`    | Web app (Next.js)                              | Planned      |
| `mobile/` | Android app (React Native)                     | Planned      |

## Running the API

Needs Node.js 22+ and PostgreSQL 14+.

```bash
cd server
npm install
cp .env.example .env          # set DATABASE_URL, JWT_SECRET, OTP_SECRET
npx prisma migrate dev        # create tables
npm run db:seed               # sample symptoms, medicines, staff users
npm run dev                   # http://localhost:4000
```

In development, OTP codes are printed to the server console instead of sent by SMS.
Seeded staff logins: admin `9000000001`, pharmacist `9000000002`. Seeded coupon: `WELCOME10`.

### Payments

Set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` to use Razorpay. Without them (outside
production) a development gateway is used: sign a test payment as
`HMAC_SHA256(gatewayOrderId + "|" + paymentId, DEV_PAYMENT_SECRET)` (default secret
`dev-payment-secret`) and send it to `/orders/:id/payment/verify`.

Online orders hold their stock for 30 minutes. `POST /admin/orders/release-unpaid` cancels
unpaid ones and returns the stock; it should run on a schedule (every 10 minutes).

### Tests

```bash
createdb medapp_test          # once; the name must end in _test
npm test
```

The test run migrates, empties and re-seeds `medapp_test` (override with `TEST_DATABASE_URL`).
It refuses to touch any database whose name does not end in `_test`.

## API (v1)

All routes are under `/api/v1`. Send `Authorization: Bearer <token>` where login is needed.

| Method | Path | Who | SRS |
|---|---|---|---|
| POST | `/auth/otp/request` | anyone | FR-1 |
| POST | `/auth/otp/verify` | anyone | FR-1 |
| GET | `/auth/me` | user | |
| GET/POST/PATCH/DELETE | `/profiles` | user | FR-2, FR-3 |
| DELETE | `/profiles/:id/health-data` | user | NFR-6 |
| GET/POST/DELETE | `/addresses` | user | FR-4 |
| GET | `/triage/symptoms` | anyone | FR-5, FR-6 |
| POST | `/triage/check` | anyone (profile needs login) | FR-5 to FR-12 |
| GET | `/medicines?q=` | anyone | FR-13 |
| GET | `/medicines/:id` | anyone | FR-14, FR-15 |
| GET | `/cart?coupon=` | user | FR-16 |
| PUT/DELETE | `/cart/items/:medicineId` | user | FR-16 |
| POST | `/orders` | user | FR-16 to FR-18 |
| GET | `/orders`, `/orders/:id` | user | FR-26 |
| POST | `/orders/:id/payment/verify` | user | FR-17 |
| POST | `/orders/:id/cancel` | user | FR-28 |
| GET/POST/PATCH/DELETE | `/admin/medicines` | admin | FR-32, NFR-5 |
| GET/POST/PATCH | `/admin/coupons` | admin | FR-16 |
| POST | `/admin/orders/release-unpaid` | admin | |
| GET/POST/PATCH | `/admin/symptoms` | admin | NFR-10, NFR-11 |

## Progress against the SRS

- [x] Phone OTP login, hashed OTPs, rate limiting (FR-1, NFR-3)
- [x] Profiles, family members, addresses, consent and health-data deletion (FR-2 to FR-4, NFR-6)
- [x] Symptom checker and triage engine, rules editable in the database (FR-5 to FR-9, NFR-11)
- [x] OTC suggestions filtered by allergies, age, pregnancy and current medicines (FR-10 to FR-12)
- [x] Medicine search, details, cheaper generics (FR-13 to FR-15)
- [x] Admin medicine and triage-rule management with audit log (FR-32, FR-36, NFR-10)
- [x] Cart, coupons, checkout, Razorpay-style payments, cancel before packing (FR-16, FR-17, FR-18 check, FR-28 cancel)
- [ ] Prescription upload and pharmacist verification (FR-18 to FR-22, FR-35)
- [ ] Doctor, hospital and pharmacy finder (FR-23 to FR-25, FR-33)
- [ ] Orders, delivery tracking, notifications, GST invoices (FR-26 to FR-29)
- [ ] Reminders and refill alerts (FR-30, FR-31)
- [ ] Reports (FR-34)
- [ ] Web app, Android app, English / Hindi / Gujarati

## Safety notes

- Seed data is **sample data for development only**. Medicine details must come from a
  licensed source, and every triage rule must be reviewed by a qualified doctor before
  release (NFR-10). The API refuses rule changes that do not name the reviewing doctor.
- Built-in red-flag phrases (chest pain, breathing trouble, unconsciousness, heavy bleeding
  and others) always produce an Emergency result, whatever the rule table says.
