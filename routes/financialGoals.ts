import { zValidator } from "@hono/zod-validator";
import { createInsertSchema, createUpdateSchema } from "drizzle-zod";
import { Hono } from "hono";
import { financialGoals as financialGoalsTable } from "../schemas/financialGoals";
import {
  assertIsParsableInt,
  idSchema,
  ownedPlanIds,
  requireUser,
} from "./plans";
import { mightFail } from "might-fail";
import { db } from "../db";
import { plans as plansTable } from "../schemas/plans";
import { and, count, eq, getTableColumns, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import z from "zod";

const createFinancialGoalSchema = createInsertSchema(financialGoalsTable, {
  targetDate: z.coerce.date(), // accepts ISO strings and coerces to Date
}).omit({
  financialGoalId: true,
  createdAt: true,
});

const deleteFinancialGoalSchema = z.object({
  financialGoalId: idSchema,
});

export const financialGoalsRouter = new Hono()
  .post("/", zValidator("json", createFinancialGoalSchema), async (c) => {
    const decodedUser = requireUser(c);
    const insertValues = c.req.valid("json");
    const { result, error } = await mightFail(
      db.transaction(async (tx) => {
        const [plan] = await tx
          .select({ planId: plansTable.planId })
          .from(plansTable)
          .where(
            and(
              eq(plansTable.planId, insertValues.planId),
              eq(plansTable.userId, decodedUser.id),
            ),
          )
          .for("update");
        if (!plan) return { kind: "unauthorized" as const };
        const [countRow] = await tx
          .select({ n: count() })
          .from(financialGoalsTable)
          .where(eq(financialGoalsTable.planId, plan.planId));
        if ((countRow?.n ?? 0) >= 20) return { kind: "limit" as const };
        const [financialGoal] = await tx
          .insert(financialGoalsTable)
          .values(insertValues)
          .returning();
        if (!financialGoal) throw new Error("Insert returned no row");
        return { kind: "ok" as const, financialGoal };
      }),
    );
    if (error)
      throw new HTTPException(500, {
        message: "Error while creating financial goal",
        cause: error,
      });
    if (result.kind === "unauthorized")
      throw new HTTPException(401, { message: "Unauthorized" });
    if (result.kind === "limit")
      throw new HTTPException(400, {
        message: "Financial goal limit of 20 reached for this plan",
      });
    return c.json({ financialGoal: result.financialGoal }, 200);
  })
  .get("/:planId", async (c) => {
    const { planId: planIdString } = c.req.param();
    const planId = assertIsParsableInt(planIdString);
    const decodedUser = requireUser(c);
    const {
      result: financialGoalsQueryResult,
      error: financialGoalsQueryError,
    } = await mightFail(
      db
        .select(getTableColumns(financialGoalsTable))
        .from(financialGoalsTable)
        .innerJoin(
          plansTable,
          and(
            eq(financialGoalsTable.planId, plansTable.planId),
            eq(plansTable.userId, decodedUser.id),
          ),
        )
        .where(eq(financialGoalsTable.planId, planId)),
    );
    if (financialGoalsQueryError)
      throw new HTTPException(500, {
        message: "error querying financial goals",
        cause: financialGoalsQueryError,
      });
    return c.json({ financialGoals: financialGoalsQueryResult });
  })
  .post("/delete", zValidator("json", deleteFinancialGoalSchema), async (c) => {
    const decodedUser = requireUser(c);
    const deleteValues = c.req.valid("json");
    const { result, error } = await mightFail(
      db
        .delete(financialGoalsTable)
        .where(
          and(
            eq(
              financialGoalsTable.financialGoalId,
              deleteValues.financialGoalId,
            ),
            inArray(financialGoalsTable.planId, ownedPlanIds(decodedUser.id)),
          ),
        )
        .returning(),
    );
    if (error)
      throw new HTTPException(500, {
        message: "Error while deleting financial goal",
        cause: error,
      });
    if (!result[0]) throw new HTTPException(401, { message: "Unauthorized" });
    return c.json({ financialGoal: result[0] }, 200);
  })
  .post(
    "/update",
    zValidator(
      "json",
      createUpdateSchema(financialGoalsTable, {
        targetDate: z.coerce.date().optional(),
      })
        .omit({ financialGoalId: true })
        .extend({
          financialGoalId: idSchema,
        }),
    ),
    async (c) => {
      const decodedUser = requireUser(c);
      const updateValues = c.req.valid("json");
      if (
        updateValues.name === undefined &&
        updateValues.amount === undefined &&
        updateValues.targetDate === undefined
      ) {
        throw new HTTPException(400, { message: "No fields to update" });
      }
      const { result, error } = await mightFail(
        db
          .update(financialGoalsTable)
          .set({
            name: updateValues.name,
            amount: updateValues.amount,
            targetDate: updateValues.targetDate,
          })
          .where(
            and(
              eq(
                financialGoalsTable.financialGoalId,
                updateValues.financialGoalId,
              ),
              inArray(financialGoalsTable.planId, ownedPlanIds(decodedUser.id)),
            ),
          )
          .returning(),
      );
      if (error)
        throw new HTTPException(500, {
          message: "Error while updating financial goal",
          cause: error,
        });
      if (!result[0]) throw new HTTPException(401, { message: "Unauthorized" });
      return c.json({ financialGoal: result[0] }, 200);
    },
  );
