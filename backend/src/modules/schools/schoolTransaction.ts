import type { Prisma } from "@prisma/client";
import { ForbiddenError } from "../../errors/ForbiddenError";
import prisma from "../../utils/prisma";

export function inSchoolTransaction<T>(
  schoolId: string,
  run: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: { timeout?: number; maxWait?: number },
  client = prisma,
): Promise<T> {
  if (!schoolId?.trim()) throw new ForbiddenError("School context required");

  return client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.school_id', ${schoolId}, true)`;
    return run(tx);
  }, options);
}
