import { Hono } from "hono";
import { assertIsParsableInt, ownedPlanIds, requireUser } from "./plans";
import { zValidator } from "@hono/zod-validator";
import { createInsertSchema, createUpdateSchema } from "drizzle-zod";
import { incomes as incomesTable } from "../schemas/incomes";
import { mightFail } from "might-fail";
import { db } from "../db";
import { HTTPException } from "hono/http-exception";
import { and, count, eq, getTableColumns, inArray } from "drizzle-orm";
import z from "zod";
import { plans as plansTable } from "../schemas/plans";

// Postgres integer columns are 32-bit, so anything larger would 500 in the DB.
const incomeIdSchema = z.number().int().min(1).max(2147483647);

const deleteIncomeSchema = z.object({
  incomeId: incomeIdSchema,
});

const amountSchema = z.number().int().min(0);
// Tax is stored in hundredths of a percent, so 0-10000 means 0%-100%.
const taxSchema = z.number().int().min(0).max(10000);

export const incomesRouter = new Hono()
  .post(
    "/",
    zValidator(
      "json",
      createInsertSchema(incomesTable)
        .omit({
          incomeId: true,
          status: true,
          createdAt: true,
        })
        .extend({
          amount: amountSchema,
          tax: taxSchema,
        }),
    ),
    async (c) => {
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
            .from(incomesTable)
            .where(eq(incomesTable.planId, plan.planId));
          if ((countRow?.n ?? 0) >= 20) return { kind: "limit" as const };
          const [income] = await tx
            .insert(incomesTable)
            .values(insertValues)
            .returning();
          if (!income) throw new Error("Insert returned no row");
          return { kind: "ok" as const, income };
        }),
      );
      if (error)
        throw new HTTPException(500, {
          message: "Error while creating income",
          cause: error,
        });
      if (result.kind === "unauthorized")
        throw new HTTPException(401, { message: "Unauthorized" });
      if (result.kind === "limit")
        throw new HTTPException(400, {
          message: "Income limit of 20 reached for this plan",
        });
      return c.json({ income: result.income }, 200);
    },
  )
  .get("/:planId", async (c) => {
    const { planId: planIdString } = c.req.param();
    const planId = assertIsParsableInt(planIdString);
    const decodedUser = requireUser(c);
    const { result: incomesQueryResult, error: incomesQueryError } =
      await mightFail(
        db
          .select(getTableColumns(incomesTable))
          .from(incomesTable)
          .innerJoin(
            plansTable,
            and(
              eq(incomesTable.planId, plansTable.planId),
              eq(plansTable.userId, decodedUser.id),
            ),
          )
          .where(eq(incomesTable.planId, planId)),
      );
    if (incomesQueryError)
      throw new HTTPException(500, {
        message: "error querying incomes",
        cause: incomesQueryError,
      });
    return c.json({ incomes: incomesQueryResult });
  })
  .post("/delete", zValidator("json", deleteIncomeSchema), async (c) => {
    const decodedUser = requireUser(c);
    const deleteValues = c.req.valid("json");
    const { result, error } = await mightFail(
      db
        .delete(incomesTable)
        .where(
          and(
            eq(incomesTable.incomeId, deleteValues.incomeId),
            inArray(incomesTable.planId, ownedPlanIds(decodedUser.id)),
          ),
        )
        .returning(),
    );
    if (error)
      throw new HTTPException(500, {
        message: "Error while deleting income",
        cause: error,
      });
    if (!result[0]) throw new HTTPException(401, { message: "Unauthorized" });
    return c.json({ income: result[0] }, 200);
  })
  .post(
    "/update",
    zValidator(
      "json",
      createUpdateSchema(incomesTable).omit({ incomeId: true }).extend({
        incomeId: incomeIdSchema,
        amount: amountSchema.optional(),
        tax: taxSchema.optional(),
      }),
    ),
    async (c) => {
      const decodedUser = requireUser(c);
      const updateValues = c.req.valid("json");
      if (
        updateValues.company === undefined &&
        updateValues.position === undefined &&
        updateValues.amount === undefined &&
        updateValues.tax === undefined
      ) {
        throw new HTTPException(400, { message: "No fields to update" });
      }
      const { result, error } = await mightFail(
        db
          .update(incomesTable)
          .set({
            company: updateValues.company,
            position: updateValues.position,
            amount: updateValues.amount,
            tax: updateValues.tax,
          })
          .where(
            and(
              eq(incomesTable.incomeId, updateValues.incomeId),
              inArray(incomesTable.planId, ownedPlanIds(decodedUser.id)),
            ),
          )
          .returning(),
      );
      if (error)
        throw new HTTPException(500, {
          message: "Error while updating income",
          cause: error,
        });
      if (!result[0]) throw new HTTPException(401, { message: "Unauthorized" });
      return c.json({ income: result[0] }, 200);
    },
  );
