import { Prisma } from '@prisma/client';

/**
 * Daily numbers (PV-…, REC-…, tokens) are "highest so far + 1". Two desks
 * saving at the same moment can both reach for the same number; the database
 * refuses the second with a unique-constraint error (P2002).
 */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/**
 * Runs `run` again when it fails on a unique constraint, so a collision on a
 * generated number is retried with a fresh number instead of reaching the
 * desk as a 500. `run` must be the whole unit of work — normally one
 * $transaction — because Postgres aborts a transaction on the error, so
 * retrying a single statement inside it cannot succeed. A short random pause
 * keeps two desks that collided from colliding again in lockstep.
 */
export async function retryOnUniqueViolation<T>(run: () => Promise<T>, attempts = 4): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= attempts || !isUniqueViolation(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20 + Math.floor(Math.random() * 80)));
    }
  }
}
