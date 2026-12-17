import type { Prisma } from "@prisma/client";
import { prisma } from "./db.js";

/** FR-36: record who did what, and when. */
export function audit(actorId: string, action: string, entity: string, entityId: string, detail?: Prisma.InputJsonValue) {
  return prisma.auditLog.create({ data: { actorId, action, entity, entityId, detail } });
}
