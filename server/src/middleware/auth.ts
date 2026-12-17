import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import type { Role } from "@prisma/client";
import { config } from "../config.js";
import { HttpError } from "../lib/errors.js";

export interface AuthUser {
  id: string;
  role: Role;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function signToken(user: AuthUser): string {
  return jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn as jwt.SignOptions["expiresIn"],
  });
}

function readUser(header: string | undefined): AuthUser | undefined {
  if (!header?.startsWith("Bearer ")) return undefined;
  try {
    const payload = jwt.verify(header.slice(7), config.jwtSecret) as jwt.JwtPayload;
    return { id: String(payload.sub), role: payload.role as Role };
  } catch {
    throw new HttpError(401, "Invalid or expired token", "UNAUTHENTICATED");
  }
}

/** Attach the user if a token is present, but do not require one. */
export const optionalAuth: RequestHandler = (req, _res, next) => {
  req.user = readUser(req.headers.authorization);
  next();
};

export const requireAuth: RequestHandler = (req, _res, next) => {
  req.user = readUser(req.headers.authorization);
  if (!req.user) throw new HttpError(401, "Please log in", "UNAUTHENTICATED");
  next();
};

/** NFR-5: role-based access. */
export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (req, _res, next) => {
    req.user = readUser(req.headers.authorization);
    if (!req.user) throw new HttpError(401, "Please log in", "UNAUTHENTICATED");
    if (!roles.includes(req.user.role)) {
      throw new HttpError(403, "You do not have access to this", "FORBIDDEN");
    }
    next();
  };
