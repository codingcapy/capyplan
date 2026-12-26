import { Hono } from "hono";
import { cors } from "hono/cors";
import { compress } from "hono/compress";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import { serveStatic } from "hono/bun";
import { serve } from "@hono/node-server";
import { usersRouter } from "./routes/users";
import { userRouter } from "./routes/user";
import { plansRouter } from "./routes/plans";
import { incomesRouter } from "./routes/incomes";
import { aiRouter } from "./routes/ai";
import { expendituresRouter } from "./routes/expenditures";
import { assetsRouter } from "./routes/assets";
import { liabilitiesRouter } from "./routes/liabilities";
import { financialGoalsRouter } from "./routes/financialGoals";
import { generationsRouter } from "./routes/generations";
import { HTTPException } from "hono/http-exception";

const app = new Hono();

app.use("*", logger());
app.use("*", compress());
app.use("*", secureHeaders());
app.use(
  "*",
  cors({
    origin: ["http://localhost:5173", "https://capyplan.up.railway.app"],
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  }),
);

const PORT = parseInt(process.env.PORT!) || 3333;

const apiRoutes = app
  .basePath("/api/v0")
  .route("/users", usersRouter)
  .route("/user", userRouter)
  .route("/plans", plansRouter)
  .route("/incomes", incomesRouter)
  .route("/expenditures", expendituresRouter)
  .route("/assets", assetsRouter)
  .route("/liabilities", liabilitiesRouter)
  .route("/financialgoals", financialGoalsRouter)
  .route("/generations", generationsRouter)
  .route("/ai", aiRouter);

export type ApiRoutes = typeof apiRoutes;

// HTTPException defaults to a plain text body, so the client's res.json() failed
// and messages like "limit reached" never reached the user.
app.onError((err, c) => {
  if (err instanceof HTTPException) {
    if (err.status >= 500) console.error(err.message, err.cause);
    if (err.res) return err.getResponse();
    return c.json({ message: err.message }, err.status);
  }
  console.error(err);
  return c.json({ message: "Internal Server Error" }, 500);
});

// Unknown API paths must not fall through to index.html with a 200
app.all("/api/*", (c) => c.json({ message: "Not found" }, 404));

app.use("/*", serveStatic({ root: "./frontend/dist" }));
app.get("/*", async (c) => {
  try {
    const indexHtml = await Bun.file("./frontend/dist/index.html").text();
    return c.html(indexHtml);
  } catch (error) {
    console.error("Error reading index.html:", error);
    return c.text("Internal Server Error", 500);
  }
});

const server = serve({
  port: PORT,
  fetch: app.fetch,
});
console.log("Server running on port", PORT);
