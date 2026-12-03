import {
  test as base,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { TEST_EMAIL_DOMAIN } from "./db-cleanup";

export type TestUser = { username: string; email: string; password: string };

function randomIp() {
  const octet = () => Math.floor(Math.random() * 254) + 1;
  return `10.${octet()}.${octet()}.${octet()}`;
}

export function uniqueUser(): TestUser {
  const id = randomUUID().replace(/-/g, "").slice(0, 12);
  return {
    username: `user_${id}`,
    email: `user_${id}@${TEST_EMAIL_DOMAIN}`,
    password: "Password123!",
  };
}

export function uniquePlanTitle() {
  return `Plan ${randomUUID().replace(/-/g, "").slice(0, 8)}`;
}

export async function createUserViaApi(
  request: APIRequestContext,
  user: TestUser,
) {
  const res = await request.post("/api/v0/users", { data: user });
  expect(res.status()).toBe(200);
}

export async function loginViaApi(request: APIRequestContext, user: TestUser) {
  const res = await request.post("/api/v0/user/login", {
    data: { email: user.email, password: user.password },
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  const token = body.result?.token as string | undefined;
  expect(token).toBeTruthy();
  return token!;
}

export async function createPlanViaApi(
  request: APIRequestContext,
  token: string,
  title: string,
) {
  return request.post("/api/v0/plans", {
    data: { title },
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function loginViaUi(page: Page, user: TestUser) {
  await page.goto("/");
  await page.getByPlaceholder("email").fill(user.email);
  await page.getByPlaceholder("password").fill(user.password);
  await page.getByRole("button", { name: "LOGIN" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByText(user.username, { exact: true })).toBeVisible();
}

export const test = base.extend<{
  registeredUser: TestUser;
  loggedInUser: TestUser;
}>({
  // Each test gets its own fake client IP so the in-memory rate limiter
  // (keyed on x-forwarded-for) never trips across tests.
  extraHTTPHeaders: async ({}, use) => {
    await use({ "x-forwarded-for": randomIp() });
  },
  // A user that already exists in the DB, created through the API.
  registeredUser: async ({ request }, use) => {
    const user = uniqueUser();
    await createUserViaApi(request, user);
    await use(user);
  },
  // A registered user who is already logged in on the dashboard.
  loggedInUser: async ({ page, registeredUser }, use) => {
    await loginViaUi(page, registeredUser);
    await expect(page.getByTestId("current-plan")).toHaveText(
      `${registeredUser.username}'s plan`,
    );
    await use(registeredUser);
  },
});

export { expect };
