import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import dotenv from "dotenv";

dotenv.config();

const Pool = pg.Pool;

export const pool = new Pool({
  connectionString: process.env.CONNECTIONSTRING,
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 3_000,
  options: "-c statement_timeout=5000",
});

// Without a listener, a dropped idle connection crashes the process
pool.on("error", (err) => console.error("[db] idle client error", err));

export const db = drizzle(pool);
