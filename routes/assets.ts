import { zValidator } from "@hono/zod-validator";
import { createInsertSchema, createUpdateSchema } from "drizzle-zod";
import { Hono } from "hono";
import { assets as assetsTable } from "../schemas/assets";
import { assertIsParsableInt, ownedPlanIds, requireUser } from "./plans";
import { mightFail } from "might-fail";
import { db } from "../db";
import { plans as plansTable } from "../schemas/plans";
import { and, count, eq, getTableColumns, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import z from "zod";

// Postgres serial columns are 32-bit, so anything larger would 500 in the DB.
const assetIdSchema = z.number().int().min(1).max(2147483647);

const deleteAssetSchema = z.object({
  assetId: assetIdSchema,
});

// Cents. The column is a bigint read back as a JS number, so stay within
// safe integers.
const valueSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
// Hundredths of a percent: -10000 is -100%. The column is a 32-bit integer.
const roiSchema = z.number().int().min(-10000).max(2147483647);

export const assetsRouter = new Hono()
  .post(
    "/",
    zValidator(
      "json",
      createInsertSchema(assetsTable)
        .omit({
          assetId: true,
          status: true,
          createdAt: true,
        })
        .extend({ value: valueSchema, roi: roiSchema }),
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
            .from(assetsTable)
            .where(eq(assetsTable.planId, plan.planId));
          if ((countRow?.n ?? 0) >= 20) return { kind: "limit" as const };
          const [asset] = await tx
            .insert(assetsTable)
            .values(insertValues)
            .returning();
          if (!asset) throw new Error("Insert returned no row");
          return { kind: "ok" as const, asset };
        }),
      );
      if (error) {
        console.log("Error while creating asset");
        throw new HTTPException(500, {
          message: "Error while creating asset",
          cause: error,
        });
      }
      if (result.kind === "unauthorized")
        throw new HTTPException(401, { message: "Unauthorized" });
      if (result.kind === "limit")
        throw new HTTPException(400, {
          message: "Asset limit of 20 reached for this plan",
        });
      return c.json({ asset: result.asset }, 200);
    },
  )
  .get("/:planId", async (c) => {
    const { planId: planIdString } = c.req.param();
    const planId = assertIsParsableInt(planIdString);
    const decodedUser = requireUser(c);
    const { result: assetsQueryResult, error: assetsQueryError } =
      await mightFail(
        db
          .select(getTableColumns(assetsTable))
          .from(assetsTable)
          .innerJoin(
            plansTable,
            and(
              eq(assetsTable.planId, plansTable.planId),
              eq(plansTable.userId, decodedUser.id),
            ),
          )
          .where(eq(assetsTable.planId, planId)),
      );
    if (assetsQueryError)
      throw new HTTPException(500, {
        message: "error querying assets",
        cause: assetsQueryError,
      });
    return c.json({ assets: assetsQueryResult });
  })
  .post("/delete", zValidator("json", deleteAssetSchema), async (c) => {
    const decodedUser = requireUser(c);
    const { assetId } = c.req.valid("json");
    const { error, result } = await mightFail(
      db
        .delete(assetsTable)
        .where(
          and(
            eq(assetsTable.assetId, assetId),
            inArray(assetsTable.planId, ownedPlanIds(decodedUser.id)),
          ),
        )
        .returning(),
    );
    if (error) {
      console.log("Error while deleting asset");
      throw new HTTPException(500, {
        message: "Error while deleting asset",
        cause: error,
      });
    }
    // Unknown id or someone else's row: ownership can't be established.
    if (result.length === 0)
      throw new HTTPException(401, { message: "Unauthorized" });
    return c.json({ asset: result[0] }, 200);
  })
  .post(
    "/update",
    zValidator(
      "json",
      createUpdateSchema(assetsTable).omit({ assetId: true }).extend({
        assetId: assetIdSchema,
        value: valueSchema.optional(),
        roi: roiSchema.optional(),
      }),
    ),
    async (c) => {
      const decodedUser = requireUser(c);
      const updateValues = c.req.valid("json");
      if (
        updateValues.name === undefined &&
        updateValues.value === undefined &&
        updateValues.roi === undefined
      ) {
        throw new HTTPException(400, { message: "No fields to update" });
      }
      const { error, result } = await mightFail(
        db
          .update(assetsTable)
          .set({
            name: updateValues.name,
            value: updateValues.value,
            roi: updateValues.roi,
          })
          .where(
            and(
              eq(assetsTable.assetId, updateValues.assetId),
              inArray(assetsTable.planId, ownedPlanIds(decodedUser.id)),
            ),
          )
          .returning(),
      );
      if (error) {
        console.log("Error while updating asset");
        throw new HTTPException(500, {
          message: "Error while updating asset",
          cause: error,
        });
      }
      if (result.length === 0)
        throw new HTTPException(401, { message: "Unauthorized" });
      return c.json({ asset: result[0] }, 200);
    },
  );
