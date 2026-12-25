import { zValidator } from "@hono/zod-validator";
import { createInsertSchema, createUpdateSchema } from "drizzle-zod";
import { Hono } from "hono";
import { liabilities as liabilitiesTable } from "../schemas/liabilities";
import { assertIsParsableInt, ownedPlanIds, requireUser } from "./plans";
import { mightFail } from "might-fail";
import { db } from "../db";
import { plans as plansTable } from "../schemas/plans";
import { and, count, eq, getTableColumns, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import z from "zod";

// Postgres serial columns are 32-bit, so anything larger would 500 in the DB.
const liabilityIdSchema = z.number().int().min(1).max(2147483647);

const deleteLiabilitySchema = z.object({
  liabilityId: liabilityIdSchema,
});

// Cents. The column is a bigint read back as a JS number, so stay within
// safe integers.
const amountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
// Hundredths of a percent. The column is a 32-bit integer.
const interestSchema = z.number().int().min(0).max(2147483647);

export const liabilitiesRouter = new Hono()
  .post(
    "/",
    zValidator(
      "json",
      createInsertSchema(liabilitiesTable)
        .omit({
          liabilityId: true,
          status: true,
          createdAt: true,
        })
        .extend({ amount: amountSchema, interest: interestSchema }),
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
            .from(liabilitiesTable)
            .where(eq(liabilitiesTable.planId, plan.planId));
          if ((countRow?.n ?? 0) >= 20) return { kind: "limit" as const };
          const [liability] = await tx
            .insert(liabilitiesTable)
            .values(insertValues)
            .returning();
          if (!liability) throw new Error("Insert returned no row");
          return { kind: "ok" as const, liability };
        }),
      );
      if (error) {
        console.log("Error while creating liability");
        throw new HTTPException(500, {
          message: "Error while creating liability",
          cause: error,
        });
      }
      if (result.kind === "unauthorized")
        throw new HTTPException(401, { message: "Unauthorized" });
      if (result.kind === "limit")
        throw new HTTPException(400, {
          message: "Liability limit of 20 reached for this plan",
        });
      return c.json({ liability: result.liability }, 200);
    },
  )
  .get("/:planId", async (c) => {
    const { planId: planIdString } = c.req.param();
    const planId = assertIsParsableInt(planIdString);
    const decodedUser = requireUser(c);
    const { result: liabilitiesQueryResult, error: liabilitiesQueryError } =
      await mightFail(
        db
          .select(getTableColumns(liabilitiesTable))
          .from(liabilitiesTable)
          .innerJoin(
            plansTable,
            and(
              eq(liabilitiesTable.planId, plansTable.planId),
              eq(plansTable.userId, decodedUser.id),
            ),
          )
          .where(eq(liabilitiesTable.planId, planId)),
      );
    if (liabilitiesQueryError)
      throw new HTTPException(500, {
        message: "error querying liabilities",
        cause: liabilitiesQueryError,
      });
    return c.json({ liabilities: liabilitiesQueryResult });
  })
  .post("/delete", zValidator("json", deleteLiabilitySchema), async (c) => {
    const decodedUser = requireUser(c);
    const { liabilityId } = c.req.valid("json");
    const { error, result } = await mightFail(
      db
        .delete(liabilitiesTable)
        .where(
          and(
            eq(liabilitiesTable.liabilityId, liabilityId),
            inArray(liabilitiesTable.planId, ownedPlanIds(decodedUser.id)),
          ),
        )
        .returning(),
    );
    if (error) {
      console.log("Error while deleting liability");
      throw new HTTPException(500, {
        message: "Error while deleting liability",
        cause: error,
      });
    }
    // Unknown id or someone else's row: ownership can't be established.
    if (result.length === 0)
      throw new HTTPException(401, { message: "Unauthorized" });
    return c.json({ liability: result[0] }, 200);
  })
  .post(
    "/update",
    zValidator(
      "json",
      createUpdateSchema(liabilitiesTable).omit({ liabilityId: true }).extend({
        liabilityId: liabilityIdSchema,
        amount: amountSchema.optional(),
        interest: interestSchema.optional(),
      }),
    ),
    async (c) => {
      const decodedUser = requireUser(c);
      const updateValues = c.req.valid("json");
      if (
        updateValues.name === undefined &&
        updateValues.amount === undefined &&
        updateValues.interest === undefined
      ) {
        throw new HTTPException(400, { message: "No fields to update" });
      }
      const { error, result } = await mightFail(
        db
          .update(liabilitiesTable)
          .set({
            name: updateValues.name,
            amount: updateValues.amount,
            interest: updateValues.interest,
          })
          .where(
            and(
              eq(liabilitiesTable.liabilityId, updateValues.liabilityId),
              inArray(liabilitiesTable.planId, ownedPlanIds(decodedUser.id)),
            ),
          )
          .returning(),
      );
      if (error) {
        console.log("Error while updating liability");
        throw new HTTPException(500, {
          message: "Error while updating liability",
          cause: error,
        });
      }
      if (result.length === 0)
        throw new HTTPException(401, { message: "Unauthorized" });
      return c.json({ liability: result[0] }, 200);
    },
  );
