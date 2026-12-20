import { Prisma } from "@agentset/db";

/** A unique constraint violation (Prisma P2002). */
export const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === "P2002";
