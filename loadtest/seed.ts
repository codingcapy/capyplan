import { randomUUID } from "crypto";
import { writeFileSync } from "fs";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { users } from "../schemas/users";
import { plans } from "../schemas/plans";
import { incomes } from "../schemas/incomes";
import { expenditures } from "../schemas/expenditures";
import { assets } from "../schemas/assets";
import { liabilities } from "../schemas/liabilities";
import { financialGoals } from "../schemas/financialGoals";
import { generations } from "../schemas/generations";
import { assertLocalDb, hashPassword, sign } from "./shared";

assertLocalDb();

const USERS = Number(process.argv[2] ?? 100);
const unique = Date.now().toString(36);
const password = await hashPassword();
const many = <T>(n: number, build: (i: number) => T) =>
  Array.from({ length: n }, (_, i) => build(i));
const lines: string[] = [];

for (let i = 0; i < USERS; i++) {
  const userId = randomUUID();
  const username = `lt-${i}-${unique}`;
  const email = `${username}@loadtest.local`;
  await db.insert(users).values({ userId, username, email, password });

  const planRows = await db
    .insert(plans)
    .values(many(2, (p) => ({ userId, title: `lt plan ${p}` })))
    .returning({ planId: plans.planId });
  await db
    .update(users)
    .set({ currentPlan: planRows[0]!.planId })
    .where(eq(users.userId, userId));

  for (const { planId } of planRows) {
    await db.insert(incomes).values(
      many(5, (n) => ({
        planId,
        company: `lt co ${n}`,
        position: "lt",
        amount: 300_000,
        tax: 2000,
      })),
    );
    await db
      .insert(expenditures)
      .values(
        many(8, (n) => ({ planId, name: `lt cost ${n}`, amount: 50_000 })),
      );
    await db
      .insert(assets)
      .values(
        many(4, (n) => ({
          planId,
          name: `lt asset ${n}`,
          value: 1_000_000,
          roi: 500,
        })),
      );
    await db
      .insert(liabilities)
      .values(
        many(3, (n) => ({
          planId,
          name: `lt debt ${n}`,
          amount: 200_000,
          interest: 100,
        })),
      );
    await db.insert(financialGoals).values(
      many(3, (n) => ({
        planId,
        name: `lt goal ${n}`,
        amount: 500_000,
        targetDate: new Date("2030-01-01"),
      })),
    );
    await db
      .insert(generations)
      .values(
        many(5, () => ({ planId, content: "Seeded advice. ".repeat(100) })),
      );
  }

  lines.push(
    [email, sign(userId), planRows.map((p) => p.planId).join("|")].join(","),
  );
}

writeFileSync(`${import.meta.dir}/users.csv`, lines.join("\n"));
console.log(`Seeded ${USERS} users.`);
process.exit(0);
