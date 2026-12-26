import { inArray, like, sql } from "drizzle-orm";
import { db } from "../db";
import { users } from "../schemas/users";
import { plans } from "../schemas/plans";
import { incomes } from "../schemas/incomes";
import { expenditures } from "../schemas/expenditures";
import { assets } from "../schemas/assets";
import { liabilities } from "../schemas/liabilities";
import { financialGoals } from "../schemas/financialGoals";
import { generations } from "../schemas/generations";
import { refreshTokens } from "../schemas/refreshTokens";
import { assertLocalDb } from "./shared";

assertLocalDb();

await db.transaction(async (tx) => {
  await tx.execute(sql`SET LOCAL statement_timeout = 0`);
  const userIds = tx
    .select({ userId: users.userId })
    .from(users)
    .where(like(users.email, "%@loadtest.local"));
  const planIds = tx
    .select({ planId: plans.planId })
    .from(plans)
    .where(inArray(plans.userId, userIds));

  for (const table of [
    incomes,
    expenditures,
    assets,
    liabilities,
    financialGoals,
    generations,
  ]) {
    await tx.delete(table).where(inArray(table.planId, planIds));
  }
  await tx.delete(plans).where(inArray(plans.userId, userIds));
  await tx.delete(refreshTokens).where(inArray(refreshTokens.userId, userIds));
  await tx.delete(users).where(like(users.email, "%@loadtest.local"));
});

console.log("Load test data deleted.");
process.exit(0);
