import { randomBytes, scrypt } from "crypto";
import { promisify } from "util";
import jwt from "jsonwebtoken";

const scryptAsync = promisify(scrypt);

// processor.cjs logs in with this password
export const LOADTEST_PASSWORD = "loadtest-password";

// Production (Railway) has a different database name
export function assertLocalDb() {
  const { pathname } = new URL(process.env.CONNECTIONSTRING!);
  if (pathname !== "/capyplan") {
    console.error(`Refusing to run against database: ${pathname}`);
    process.exit(1);
  }
}

export const sign = (id: string) =>
  jwt.sign({ id }, process.env.JWT_SECRET!, { expiresIn: "4h" });

export async function hashPassword() {
  const salt = randomBytes(16).toString("hex");
  const key = (await scryptAsync(LOADTEST_PASSWORD, salt, 64)) as Buffer;
  return `${salt}:${key.toString("hex")}`;
}
