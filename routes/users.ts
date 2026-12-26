import { Hono } from "hono";
import { db } from "../db";
import { promisify } from "util";
import { randomUUIDv7 } from "bun";
import { scrypt, randomBytes, createHash } from "crypto";
import z from "zod";
import { zValidator } from "@hono/zod-validator";
import { mightFail } from "might-fail";
import { users as usersTable } from "../schemas/users";
import { and, eq, gt, lt } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { requireUser } from "./plans";
import { verifyPassword } from "./user";
import { plans as plansTable } from "../schemas/plans";
import { Resend } from "resend";
import { passwordResetTokens as passwordResetTokensTable } from "../schemas/passwordResetTokens";
import { enforceRateLimit } from "./rateLimit";
import {
  clearRefreshCookie,
  issueRefreshToken,
  revokeAllUserSessions,
} from "./session";

const scryptAsync = promisify(scrypt);

function toSafeUser(user: typeof usersTable.$inferSelect) {
  const { password, ...safeUser } = user;
  return safeUser;
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const derivedKey = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derivedKey.toString("hex")}`;
}

function hashResetToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

const createUserSchema = z.object({
  username: z.string().min(1).max(32),
  email: z.email({ pattern: z.regexes.html5Email }).max(256),
  password: z.string().min(8).max(128),
});

const updateCurrentPlanSchema = z.object({
  currentPlan: z.number().int().min(0).max(2147483647),
});

const updatePasswordSchema = z.object({
  currentPassword: z.string().max(128),
  password: z.string().min(8).max(128),
});

const resetPasswordSchema = z.object({
  email: z.string().email(),
});

const confirmPasswordResetSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(8).max(128),
});

const resend = new Resend(process.env.RESEND_API_KEY);

export const usersRouter = new Hono()
  .post(
    "/",
    zValidator("json", createUserSchema, (result, c) => {
      if (!result.success) {
        console.error(
          "[signup] Validation failed:",
          JSON.stringify(result.error.issues),
        );
        return c.json(
          { message: "Validation failed", issues: result.error.issues },
          400,
        );
      }
    }),
    async (c) => {
      enforceRateLimit(c, "signup", 5, 60_000);
      const insertValues = c.req.valid("json");
      const { error: emailQueryError, result: emailQueryResult } =
        await mightFail(
          db
            .select()
            .from(usersTable)
            .where(eq(usersTable.email, insertValues.email)),
        );
      if (emailQueryError) {
        throw new HTTPException(500, {
          message: "Error while fetching user",
          cause: emailQueryError,
        });
      }
      if (emailQueryResult.length > 0) {
        return c.json(
          { message: "An account with this email already exists" },
          409,
        );
      }
      const { error: usernameQueryError, result: usernameQueryResult } =
        await mightFail(
          db
            .select()
            .from(usersTable)
            .where(eq(usersTable.username, insertValues.username)),
        );
      if (usernameQueryError) {
        throw new HTTPException(500, {
          message: "Error while fetching user",
          cause: usernameQueryError,
        });
      }
      if (usernameQueryResult.length > 0) {
        return c.json(
          { message: "An account with this username already exists" },
          409,
        );
      }
      const encrypted = await hashPassword(insertValues.password);
      const userId = randomUUIDv7();
      const { error: signupError, result: newUser } = await mightFail(
        db.transaction(async (tx) => {
          await tx.insert(usersTable).values({
            userId,
            username: insertValues.username,
            email: insertValues.email,
            password: encrypted,
          });
          const [plan] = await tx
            .insert(plansTable)
            .values({ userId, title: `${insertValues.username}'s plan` })
            .returning();
          if (!plan) throw new Error("Plan insert returned no rows");
          const [user] = await tx
            .update(usersTable)
            .set({ currentPlan: plan.planId })
            .where(eq(usersTable.userId, userId))
            .returning();
          if (!user) throw new Error("Error while setting current plan");
          return user;
        }),
      );
      if (signupError) {
        // Two signups can pass the checks above at once
        if ((signupError as any).cause?.code === "23505") {
          return c.json({ message: "Email or username already taken" }, 409);
        }
        throw new HTTPException(500, {
          message: "Error while creating user",
          cause: signupError,
        });
      }
      return c.json({ user: toSafeUser(newUser) }, 200);
    },
  )
  .post(
    "/update/currentplan",
    zValidator("json", updateCurrentPlanSchema),
    async (c) => {
      const decodedUser = requireUser(c);
      const updateValues = c.req.valid("json");
      // Verify plan ownership (0 is the sentinel "no plan" value)
      if (updateValues.currentPlan !== 0) {
        const { error: planCheckError, result: planCheckResult } =
          await mightFail(
            db
              .select()
              .from(plansTable)
              .where(
                and(
                  eq(plansTable.planId, updateValues.currentPlan),
                  eq(plansTable.userId, decodedUser.id),
                ),
              ),
          );
        if (planCheckError)
          throw new HTTPException(500, {
            message: "Plan ownership check failed",
          });
        if (planCheckResult.length === 0)
          throw new HTTPException(403, { message: "Forbidden" });
      }
      const { error: updateError, result: updateResult } = await mightFail(
        db
          .update(usersTable)
          .set({ currentPlan: updateValues.currentPlan })
          .where(eq(usersTable.userId, decodedUser.id))
          .returning(),
      );
      if (updateError) {
        throw new HTTPException(500, {
          message: "Error while updating current plan",
          cause: updateError,
        });
      }
      return c.json(
        { user: updateResult[0] ? toSafeUser(updateResult[0]) : null },
        200,
      );
    },
  )
  .post(
    "/update/password",
    zValidator("json", updatePasswordSchema),
    async (c) => {
      const decodedUser = requireUser(c);
      const updateValues = c.req.valid("json");
      const { error: userQueryError, result: userQueryResult } =
        await mightFail(
          db
            .select()
            .from(usersTable)
            .where(eq(usersTable.userId, decodedUser.id)),
        );
      if (userQueryError || !userQueryResult[0]) {
        throw new HTTPException(500, { message: "Error fetching user" });
      }
      const isCurrentPasswordValid = await verifyPassword(
        userQueryResult[0].password,
        updateValues.currentPassword,
      );
      if (!isCurrentPasswordValid) {
        throw new HTTPException(401, {
          message: "Current password is incorrect",
        });
      }
      const encrypted = await hashPassword(updateValues.password);
      const { error: updateError, result: updateResult } = await mightFail(
        db
          .update(usersTable)
          .set({ password: encrypted })
          .where(eq(usersTable.userId, decodedUser.id))
          .returning(),
      );
      if (updateError) {
        throw new HTTPException(500, {
          message: "Error while updating password",
          cause: updateError,
        });
      }
      await revokeAllUserSessions(decodedUser.id);
      clearRefreshCookie(c);
      await issueRefreshToken(c, decodedUser.id);
      return c.json(
        { user: updateResult[0] ? toSafeUser(updateResult[0]) : null },
        200,
      );
    },
  )
  .post(
    "/passwordreset",
    zValidator("json", resetPasswordSchema),
    async (c) => {
      enforceRateLimit(c, "passwordreset", 5, 60_000);
      const resetValues = c.req.valid("json");
      const code = randomBytes(32).toString("hex");
      const hashedCode = hashResetToken(code);
      const { error: userQueryError, result: userQueryResult } =
        await mightFail(
          db
            .select()
            .from(usersTable)
            .where(eq(usersTable.email, resetValues.email)),
        );
      if (userQueryError) {
        throw new HTTPException(500, {
          message: "Error fetching user",
          cause: userQueryError,
        });
      }
      if (!userQueryResult[0]) return c.json({ success: true }); // silent — don't leak existence
      const user = userQueryResult[0];
      const { error: cleanupError } = await mightFail(
        db
          .delete(passwordResetTokensTable)
          .where(eq(passwordResetTokensTable.userId, user.userId)),
      );
      if (cleanupError) {
        throw new HTTPException(500, {
          message: "Error preparing password reset",
          cause: cleanupError,
        });
      }
      const expiresAt = new Date(Date.now() + 1000 * 60 * 30);
      const { error: tokenInsertError } = await mightFail(
        db.insert(passwordResetTokensTable).values({
          userId: user.userId,
          tokenHash: hashedCode,
          expiresAt,
        }),
      );
      if (tokenInsertError) {
        throw new HTTPException(500, {
          message: "Error creating password reset token",
          cause: tokenInsertError,
        });
      }
      const { error: sendError } = await resend.emails.send({
        from: process.env.RESEND_FROM_EMAIL ?? "onboarding@resend.dev",
        to: resetValues.email,
        subject: "CapyPlan Password Reset Request",
        html: `
  <p>A password reset request was submitted for this email address.</p>
  <p>Your one-time recovery code is:</p>
  <pre>${code}</pre>
  <p>This code expires in 30 minutes and can only be used once.</p>
  <p>Return to the password recovery page and enter this code with your new password.</p>
  <p>Best regards,</p>
  <p>The CapyPlan Team</p>
`,
      });
      if (sendError) {
        console.error("[resend] Failed:", sendError);
        await db
          .delete(passwordResetTokensTable)
          .where(eq(passwordResetTokensTable.userId, user.userId));
        return c.json({ success: false }, 500);
      }
      return c.json({ success: true });
    },
  )
  .post(
    "/passwordreset/confirm",
    zValidator("json", confirmPasswordResetSchema),
    async (c) => {
      enforceRateLimit(c, "passwordreset-confirm", 10, 60_000);
      const confirmValues = c.req.valid("json");
      const tokenHash = hashResetToken(confirmValues.token);
      const encryptedPassword = await hashPassword(confirmValues.password);
      const { error, result: user } = await mightFail(
        db.transaction(async (tx) => {
          // Deleting first claims the code, so only one request can use it
          const [token] = await tx
            .delete(passwordResetTokensTable)
            .where(
              and(
                eq(passwordResetTokensTable.tokenHash, tokenHash),
                gt(passwordResetTokensTable.expiresAt, new Date()),
              ),
            )
            .returning();
          if (!token) return null;
          const [updated] = await tx
            .update(usersTable)
            .set({ password: encryptedPassword })
            .where(eq(usersTable.userId, token.userId))
            .returning();
          return updated ?? null;
        }),
      );
      if (error) {
        throw new HTTPException(500, {
          message: "Error updating password",
          cause: error,
        });
      }
      if (!user) {
        throw new HTTPException(400, {
          message: "Recovery code is invalid or expired",
        });
      }
      await revokeAllUserSessions(user.userId);
      return c.json({ success: true, user: toSafeUser(user) }, 200);
    },
  );
