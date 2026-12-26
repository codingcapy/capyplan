import { zValidator } from "@hono/zod-validator";
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import z from "zod";
import jwt from "jsonwebtoken";
import { mightFail, mightFailSync } from "might-fail";
import { db } from "../db";
import { plans as plansTable } from "../schemas/plans";
import { and, count, eq } from "drizzle-orm";
import { users as usersTable } from "../schemas/users";
import { incomes as incomesTable } from "../schemas/incomes";
import { expenditures as expendituresTable } from "../schemas/expenditures";
import { assets as assetsTable } from "../schemas/assets";
import { liabilities as liabilitiesTable } from "../schemas/liabilities";
import { financialGoals as financialGoalsTable } from "../schemas/financialGoals";

function toSafeUser(user: typeof usersTable.$inferSelect) {
  const { password, ...safeUser } = user;
  return safeUser;
}

// Postgres serial columns are 32-bit
export const idSchema = z.number().int().min(1).max(2147483647);

const createPlanSchema = z.object({
  title: z.string().max(80),
});

const deletePlanSchema = z.object({
  planId: idSchema,
});

const updateTitleSchema = z.object({
  planId: idSchema,
  title: z.string().max(80),
});

const updateCurrencySchema = z.object({
  planId: idSchema,
  currency: z.string().max(80),
});

const updateYearOfBirthSchema = z.object({
  planId: idSchema,
  yearOfBirth: z.string().max(10),
});

const updateLocationSchema = z.object({
  planId: idSchema,
  location: z.string().max(80),
});

export function requireUser(c: Context) {
  const authHeader = c.req.header("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }
  try {
    return jwt.verify(authHeader.split(" ")[1]!, process.env.JWT_SECRET!) as {
      id: string;
    };
  } catch {
    throw new HTTPException(401, { message: "Invalid token" });
  }
}

export function assertIsParsableInt(id: string): number {
  const { result: parsedId, error: parseIdError } = mightFailSync(() =>
    z.coerce.number().int().min(1).max(2147483647).parse(id),
  );
  if (parseIdError) {
    throw new HTTPException(400, {
      message: `Id ${id} cannot be parsed into a number.`,
      cause: parseIdError,
    });
  }
  return parsedId;
}

// Subquery of the plans that belong to a user, used to scope writes.
export const ownedPlanIds = (userId: string) =>
  db
    .select({ planId: plansTable.planId })
    .from(plansTable)
    .where(eq(plansTable.userId, userId));

async function updateOwnedPlan(
  userId: string,
  planId: number,
  values: Partial<typeof plansTable.$inferInsert>,
) {
  const { result, error } = await mightFail(
    db
      .update(plansTable)
      .set(values)
      .where(and(eq(plansTable.planId, planId), eq(plansTable.userId, userId)))
      .returning(),
  );
  if (error)
    throw new HTTPException(500, {
      message: "Error while updating plan",
      cause: error,
    });
  if (!result[0]) throw new HTTPException(401, { message: "Unauthorized" });
  return result[0];
}

export const plansRouter = new Hono()
  .post("/", zValidator("json", createPlanSchema), async (c) => {
    const decodedUser = requireUser(c);
    const insertValues = c.req.valid("json");
    const { result, error } = await mightFail(
      db.transaction(async (tx) => {
        // Locking the user row serializes this user's plan creates and deletes
        await tx
          .select({ userId: usersTable.userId })
          .from(usersTable)
          .where(eq(usersTable.userId, decodedUser.id))
          .for("no key update");
        const [countRow] = await tx
          .select({ n: count() })
          .from(plansTable)
          .where(eq(plansTable.userId, decodedUser.id));
        if ((countRow?.n ?? 0) >= 20) return { kind: "limit" as const };
        const [plan] = await tx
          .insert(plansTable)
          .values({ ...insertValues, userId: decodedUser.id })
          .returning();
        if (!plan) throw new Error("Insert returned no row");
        const [user] = await tx
          .update(usersTable)
          .set({ currentPlan: plan.planId })
          .where(eq(usersTable.userId, decodedUser.id))
          .returning();
        if (!user) throw new Error("User not found");
        return { kind: "ok" as const, user };
      }),
    );
    if (error)
      throw new HTTPException(500, {
        message: "Error while creating plan",
        cause: error,
      });
    if (result.kind === "limit")
      throw new HTTPException(400, {
        message: "Plan limit of 20 reached for this account",
      });
    return c.json({ user: toSafeUser(result.user) }, 200);
  })
  .get("/", async (c) => {
    const decodedUser = requireUser(c);
    const { error: plansQueryError, result: plansQueryResult } =
      await mightFail(
        db
          .select()
          .from(plansTable)
          .where(eq(plansTable.userId, decodedUser.id)),
      );
    if (plansQueryError)
      throw new HTTPException(500, {
        message: "Error occurred when fetching plans",
        cause: plansQueryError,
      });
    return c.json({ plans: plansQueryResult });
  })
  .get("/:planId", async (c) => {
    const decodedUser = requireUser(c);
    const { planId: planIdString } = c.req.param();
    const planId = assertIsParsableInt(planIdString);
    const { error: planQueryError, result: planQueryResult } = await mightFail(
      db
        .select()
        .from(plansTable)
        .where(
          and(
            eq(plansTable.userId, decodedUser.id),
            eq(plansTable.planId, planId),
          ),
        ),
    );
    if (planQueryError)
      throw new HTTPException(500, {
        message: "Error occurred when fetching plan",
        cause: planQueryError,
      });
    if (!planQueryResult[0])
      throw new HTTPException(404, { message: "Plan not found" });
    return c.json({ plan: planQueryResult[0] });
  })
  .post("/delete", zValidator("json", deletePlanSchema), async (c) => {
    const decodedUser = requireUser(c);
    const { planId } = c.req.valid("json");
    const { result, error } = await mightFail(
      db.transaction(async (tx) => {
        const [user] = await tx
          .select()
          .from(usersTable)
          .where(eq(usersTable.userId, decodedUser.id))
          .for("no key update");
        if (!user) return null;
        const [deleted] = await tx
          .delete(plansTable)
          .where(
            and(
              eq(plansTable.planId, planId),
              eq(plansTable.userId, decodedUser.id),
            ),
          )
          .returning();
        if (!deleted) return null;
        if (user.currentPlan !== planId) return user;
        let [next] = await tx
          .select()
          .from(plansTable)
          .where(eq(plansTable.userId, decodedUser.id))
          .orderBy(plansTable.planId)
          .limit(1);
        if (!next) {
          [next] = await tx
            .insert(plansTable)
            .values({
              userId: decodedUser.id,
              title: `${user.username}'s plan`,
            })
            .returning();
        }
        if (!next) throw new Error("Insert returned no row");
        const [updated] = await tx
          .update(usersTable)
          .set({ currentPlan: next.planId })
          .where(eq(usersTable.userId, decodedUser.id))
          .returning();
        return updated ?? null;
      }),
    );
    if (error)
      throw new HTTPException(500, {
        message: "Error while deleting plan",
        cause: error,
      });
    if (!result) throw new HTTPException(401, { message: "Unauthorized" });
    return c.json({ user: toSafeUser(result) }, 200);
  })
  .post(
    "/update/currency",
    zValidator("json", updateCurrencySchema),
    async (c) => {
      const { id } = requireUser(c);
      const { planId, currency } = c.req.valid("json");
      return c.json(
        { plan: await updateOwnedPlan(id, planId, { currency }) },
        200,
      );
    },
  )
  .post(
    "/update/yearofbirth",
    zValidator("json", updateYearOfBirthSchema),
    async (c) => {
      const { id } = requireUser(c);
      const { planId, yearOfBirth } = c.req.valid("json");
      return c.json(
        { plan: await updateOwnedPlan(id, planId, { yearOfBirth }) },
        200,
      );
    },
  )
  .post(
    "/update/location",
    zValidator("json", updateLocationSchema),
    async (c) => {
      const { id } = requireUser(c);
      const { planId, location } = c.req.valid("json");
      return c.json(
        { plan: await updateOwnedPlan(id, planId, { location }) },
        200,
      );
    },
  )
  .post("/update", zValidator("json", updateTitleSchema), async (c) => {
    const { id } = requireUser(c);
    const { planId, title } = c.req.valid("json");
    return c.json({ plan: await updateOwnedPlan(id, planId, { title }) }, 200);
  })
  .get("/:planId/dashboard", async (c) => {
    const decodedUser = requireUser(c);
    const { planId: planIdString } = c.req.param();
    const planId = assertIsParsableInt(planIdString);
    const { result: planResult, error: planError } = await mightFail(
      db
        .select()
        .from(plansTable)
        .where(
          and(
            eq(plansTable.planId, planId),
            eq(plansTable.userId, decodedUser.id),
          ),
        ),
    );
    if (planError)
      throw new HTTPException(500, { message: "Plan lookup failed" });
    if (!planResult[0])
      throw new HTTPException(401, { message: "Unauthorized" });
    const [
      { result: incomes, error: incomesError },
      { result: expenditures, error: expendituresError },
      { result: assets, error: assetsError },
      { result: liabilities, error: liabilitiesError },
      { result: financialGoals, error: financialGoalsError },
    ] = await Promise.all([
      mightFail(
        db.select().from(incomesTable).where(eq(incomesTable.planId, planId)),
      ),
      mightFail(
        db
          .select()
          .from(expendituresTable)
          .where(eq(expendituresTable.planId, planId)),
      ),
      mightFail(
        db.select().from(assetsTable).where(eq(assetsTable.planId, planId)),
      ),
      mightFail(
        db
          .select()
          .from(liabilitiesTable)
          .where(eq(liabilitiesTable.planId, planId)),
      ),
      mightFail(
        db
          .select()
          .from(financialGoalsTable)
          .where(eq(financialGoalsTable.planId, planId)),
      ),
    ]);
    if (incomesError)
      throw new HTTPException(500, { message: "Error querying incomes" });
    if (expendituresError)
      throw new HTTPException(500, {
        message: "Error querying expenditures",
      });
    if (assetsError)
      throw new HTTPException(500, { message: "Error querying assets" });
    if (liabilitiesError)
      throw new HTTPException(500, { message: "Error querying liabilities" });
    if (financialGoalsError)
      throw new HTTPException(500, {
        message: "Error querying financial goals",
      });
    return c.json({
      plan: planResult[0],
      incomes,
      expenditures,
      assets,
      liabilities,
      financialGoals,
    });
  });
