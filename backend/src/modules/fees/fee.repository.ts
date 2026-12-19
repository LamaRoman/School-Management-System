import type { Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";

export function inTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>, options?: { timeout?: number; maxWait?: number }) {
  return prisma.$transaction(run, options);
}
