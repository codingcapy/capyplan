import { zValidator } from "@hono/zod-validator";
import { createInsertSchema, createUpdateSchema } from "drizzle-zod";
import { Hono } from "hono";
import { expenditures as expendituresTable } from "../schemas/expenditures";
import { assertIsParsableInt, requireUser } from "./plans";
import { mightFail } from "might-fail";
import { db } from "../db";
import { and, count, eq, getTableColumns, inArray } from "drizzle-orm";
import { plans as plansTable } from "../schemas/plans";
import { HTTPException } from "hono/http-exception";
import z from "zod";

// Postgres serial columns are 32-bit, so anything larger would 500 in the DB.
const expenditureIdSchema = z.number().int().min(1).max(2147483647);

const deleteExpenditureSchema = z.object({
  expenditureId: expenditureIdSchema,
});

// Cents. The column is a bigint read back as a JS number, so stay within
// safe integers.
const amountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

// Subquery of the plans that belong to a user, used to scope writes.
const ownedPlanIds = (userId: string) =>
  db
    .select({ planId: plansTable.planId })
    .from(plansTable)
    .where(eq(plansTable.userId, userId));

export const expendituresRouter = new Hono()
  .post(
    "/",
    zValidator(
      "json",
      createInsertSchema(expendituresTable)
        .omit({
          expenditureId: true,
          status: true,
          createdAt: true,
        })
        .extend({ amount: amountSchema }),
    ),
    async (c) => {
      const decodedUser = requireUser(c);
      const insertValues = c.req.valid("json");
      // Locking the plan row serializes concurrent creates for the same plan,
      // so the count check below can't be raced past the limit.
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
            .from(expendituresTable)
            .where(eq(expendituresTable.planId, plan.planId));
          if ((countRow?.n ?? 0) >= 20) return { kind: "limit" as const };
          const [expenditure] = await tx
            .insert(expendituresTable)
            .values(insertValues)
            .returning();
          if (!expenditure) throw new Error("Insert returned no row");
          return { kind: "ok" as const, expenditure };
        }),
      );
      if (error) {
        console.log("Error while creating expenditure");
        throw new HTTPException(500, {
          message: "Error while creating expenditure",
          cause: error,
        });
      }
      if (result.kind === "unauthorized")
        throw new HTTPException(401, { message: "Unauthorized" });
      if (result.kind === "limit")
        throw new HTTPException(400, {
          message: "Expenditure limit of 20 reached for this plan",
        });
      return c.json({ expenditure: result.expenditure }, 200);
    },
  )
  .get("/:planId", async (c) => {
    const { planId: planIdString } = c.req.param();
    const planId = assertIsParsableInt(planIdString);
    const decodedUser = requireUser(c);
    const { result: expendituresQueryResult, error: expendituresQueryError } =
      await mightFail(
        db
          .select(getTableColumns(expendituresTable))
          .from(expendituresTable)
          .innerJoin(
            plansTable,
            and(
              eq(expendituresTable.planId, plansTable.planId),
              eq(plansTable.userId, decodedUser.id),
            ),
          )
          .where(eq(expendituresTable.planId, planId)),
      );
    if (expendituresQueryError)
      throw new HTTPException(500, {
        message: "error querying expenditures",
        cause: expendituresQueryError,
      });
    return c.json({ expenditures: expendituresQueryResult });
  })
  .post("/delete", zValidator("json", deleteExpenditureSchema), async (c) => {
    const decodedUser = requireUser(c);
    const { expenditureId } = c.req.valid("json");
    const { error, result } = await mightFail(
      db
        .delete(expendituresTable)
        .where(
          and(
            eq(expendituresTable.expenditureId, expenditureId),
            inArray(expendituresTable.planId, ownedPlanIds(decodedUser.id)),
          ),
        )
        .returning(),
    );
    if (error) {
      console.log("Error while deleting expenditure");
      throw new HTTPException(500, {
        message: "Error while deleting expenditure",
        cause: error,
      });
    }
    // Unknown id or someone else's row: ownership can't be established.
    if (result.length === 0)
      throw new HTTPException(401, { message: "Unauthorized" });
    return c.json({ expenditure: result[0] }, 200);
  })
  .post(
    "/update",
    zValidator(
      "json",
      createUpdateSchema(expendituresTable)
        .omit({ expenditureId: true })
        .extend({
          expenditureId: expenditureIdSchema,
          amount: amountSchema.optional(),
        }),
    ),
    async (c) => {
      const decodedUser = requireUser(c);
      const updateValues = c.req.valid("json");
      if (
        updateValues.name === undefined &&
        updateValues.amount === undefined
      ) {
        throw new HTTPException(400, { message: "No fields to update" });
      }
      const { error, result } = await mightFail(
        db
          .update(expendituresTable)
          .set({
            name: updateValues.name,
            amount: updateValues.amount,
          })
          .where(
            and(
              eq(expendituresTable.expenditureId, updateValues.expenditureId),
              inArray(expendituresTable.planId, ownedPlanIds(decodedUser.id)),
            ),
          )
          .returning(),
      );
      if (error) {
        console.log("Error while updating expenditure");
        throw new HTTPException(500, {
          message: "Error while updating expenditure",
          cause: error,
        });
      }
      if (result.length === 0)
        throw new HTTPException(401, { message: "Unauthorized" });
      return c.json({ expenditure: result[0] }, 200);
    },
  );
