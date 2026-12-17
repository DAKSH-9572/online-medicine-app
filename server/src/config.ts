import "dotenv/config";

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

const isProd = process.env.NODE_ENV === "production";

export const config = {
  env: process.env.NODE_ENV ?? "development",
  isProd,
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required("DATABASE_URL"),
  // Dev fallbacks only; production must set real secrets.
  jwtSecret: required("JWT_SECRET", isProd ? undefined : "dev-jwt-secret-change-me"),
  otpSecret: required("OTP_SECRET", isProd ? undefined : "dev-otp-secret-change-me"),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "7d",
  otp: {
    ttlSeconds: 300,
    maxAttempts: 5,
    maxRequestsPerWindow: 3,
    windowSeconds: 600,
  },
  corsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost:3000").split(","),
};
