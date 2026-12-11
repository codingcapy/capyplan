import { Hono } from "hono";
import { assertIsParsableInt, requireUser } from "./plans";
import { zValidator } from "@hono/zod-validator";
import { createInsertSchema, createUpdateSchema } from "drizzle-zod";
import { incomes as incomesTable } from "../schemas/incomes";
import { mightFail } from "might-fail";
import { db } from "../db";
import { HTTPException } from "hono/http-exception";
import { and, count, eq, getTableColumns } from "drizzle-orm";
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
      const { result: planCheck, error: planCheckError } = await mightFail(
        db
          .select({ incomeCount: count(incomesTable.incomeId) })
          .from(plansTable)
          .leftJoin(incomesTable, eq(incomesTable.planId, plansTable.planId))
          .where(
            and(
              eq(plansTable.planId, insertValues.planId),
              eq(plansTable.userId, decodedUser.id),
            ),
          )
          .groupBy(plansTable.planId),
      );
      if (planCheckError)
        throw new HTTPException(500, { message: "Plan lookup failed" });
      if (planCheck.length === 0)
        throw new HTTPException(401, { message: "Unauthorized" });
      if ((planCheck[0]?.incomeCount ?? 0) >= 20)
        throw new HTTPException(400, {
          message: "Income limit of 20 reached for this plan",
        });
      const { error: incomeInsertError, result: incomeInsertResult } =
        await mightFail(
          db.insert(incomesTable).values(insertValues).returning(),
        );
      if (incomeInsertError) {
        console.log("Error while creating income");
        throw new HTTPException(500, {
          message: "Error while creating income",
          cause: incomeInsertError,
        });
      }
      return c.json({ income: incomeInsertResult[0] }, 200);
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
    const { result: ownershipCheck, error: ownershipCheckError } =
      await mightFail(
        db
          .select()
          .from(incomesTable)
          .innerJoin(plansTable, eq(incomesTable.planId, plansTable.planId))
          .where(
            and(
              eq(incomesTable.incomeId, deleteValues.incomeId),
              eq(plansTable.userId, decodedUser.id),
            ),
          ),
      );
    if (ownershipCheckError)
      throw new HTTPException(500, { message: "Ownership check failed" });
    if (ownershipCheck.length === 0)
      throw new HTTPException(401, { message: "Unauthorized" });
    const { error: incomeDeleteError, result: incomeDeleteResult } =
      await mightFail(
        db
          .delete(incomesTable)
          .where(eq(incomesTable.incomeId, deleteValues.incomeId))
          .returning(),
      );
    if (incomeDeleteError) {
      console.log("Error while deleting income");
      throw new HTTPException(500, {
        message: "Error while deleting income",
        cause: incomeDeleteError,
      });
    }
    return c.json({ income: incomeDeleteResult[0] }, 200);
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
      const { result: ownershipCheck, error: ownershipCheckError } =
        await mightFail(
          db
            .select()
            .from(incomesTable)
            .innerJoin(plansTable, eq(incomesTable.planId, plansTable.planId))
            .where(
              and(
                eq(incomesTable.incomeId, updateValues.incomeId),
                eq(plansTable.userId, decodedUser.id),
              ),
            ),
        );
      if (ownershipCheckError)
        throw new HTTPException(500, { message: "Ownership check failed" });
      if (ownershipCheck.length === 0)
        throw new HTTPException(401, { message: "Unauthorized" });
      const { error: incomeUpdateError, result: incomeUpdateResult } =
        await mightFail(
          db
            .update(incomesTable)
            .set({
              company: updateValues.company,
              position: updateValues.position,
              amount: updateValues.amount,
              tax: updateValues.tax,
            })
            .where(eq(incomesTable.incomeId, updateValues.incomeId))
            .returning(),
        );
      if (incomeUpdateError) {
        console.log("Error while updating income");
        throw new HTTPException(500, {
          message: "Error while updating income",
          cause: incomeUpdateError,
        });
      }
      return c.json({ income: incomeUpdateResult[0] }, 200);
    },
  );
