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
export type ApiIncome = {
  company?: string;
  position?: string;
  amount: number; // cents
  tax: number; // hundredths of a percent (2000 = 20%)
};

function authHeaders(token?: string): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function getFirstPlanIdViaApi(
  request: APIRequestContext,
  token: string,
) {
  const res = await request.get("/api/v0/plans", {
    headers: authHeaders(token),
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  const planId = body.plans?.[0]?.planId as number | undefined;
  expect(planId).toBeDefined();
  return planId!;
}

export async function createIncomeViaApi(
  request: APIRequestContext,
  token: string | undefined,
  planId: number,
  income: ApiIncome,
) {
  return request.post("/api/v0/incomes", {
    data: { planId, company: "", position: "", ...income },
    headers: authHeaders(token),
  });
}

export async function getIncomesViaApi(
  request: APIRequestContext,
  token: string,
  planId: number,
) {
  const res = await request.get(`/api/v0/incomes/${planId}`, {
    headers: authHeaders(token),
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  return body.incomes as {
    incomeId: number;
    company: string;
    position: string;
    amount: number;
    tax: number;
  }[];
}

export type ApiIncomeUpdate = { incomeId: number } & Partial<ApiIncome> & {
    company?: string;
    position?: string;
  };

export async function updateIncomeViaApi(
  request: APIRequestContext,
  token: string | undefined,
  update: ApiIncomeUpdate,
) {
  return request.post("/api/v0/incomes/update", {
    data: update,
    headers: authHeaders(token),
  });
}

export async function deleteIncomeViaApi(
  request: APIRequestContext,
  token: string | undefined,
  incomeId: unknown,
) {
  return request.post("/api/v0/incomes/delete", {
    data: { incomeId },
    headers: authHeaders(token),
  });
}

export type ApiExpenditure = {
  name?: string;
  amount: number; // cents
};

export async function createExpenditureViaApi(
  request: APIRequestContext,
  token: string | undefined,
  planId: number,
  amount: number, // cents
  name = "",
) {
  return request.post("/api/v0/expenditures", {
    data: { planId, name, amount },
    headers: authHeaders(token),
  });
}

export async function getExpendituresViaApi(
  request: APIRequestContext,
  token: string,
  planId: number,
) {
  const res = await request.get(`/api/v0/expenditures/${planId}`, {
    headers: authHeaders(token),
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  return body.expenditures as {
    expenditureId: number;
    name: string;
    amount: number;
  }[];
}

export type ApiExpenditureUpdate = {
  expenditureId: number;
} & Partial<ApiExpenditure>;

export async function updateExpenditureViaApi(
  request: APIRequestContext,
  token: string | undefined,
  update: ApiExpenditureUpdate,
) {
  return request.post("/api/v0/expenditures/update", {
    data: update,
    headers: authHeaders(token),
  });
}

export async function deleteExpenditureViaApi(
  request: APIRequestContext,
  token: string | undefined,
  expenditureId: unknown,
) {
  return request.post("/api/v0/expenditures/delete", {
    data: { expenditureId },
    headers: authHeaders(token),
  });
}

export type ApiAsset = {
  name?: string;
  value: number; // cents
  roi: number; // hundredths of a percent (1250 = 12.5%)
};

export async function createAssetViaApi(
  request: APIRequestContext,
  token: string | undefined,
  planId: number,
  asset: ApiAsset,
) {
  return request.post("/api/v0/assets", {
    data: { planId, name: "", ...asset },
    headers: authHeaders(token),
  });
}

export async function getAssetsViaApi(
  request: APIRequestContext,
  token: string,
  planId: number,
) {
  const res = await request.get(`/api/v0/assets/${planId}`, {
    headers: authHeaders(token),
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  return body.assets as {
    assetId: number;
    name: string;
    value: number;
    roi: number;
  }[];
}

export type ApiAssetUpdate = { assetId: number } & Partial<ApiAsset>;

export async function updateAssetViaApi(
  request: APIRequestContext,
  token: string | undefined,
  update: ApiAssetUpdate,
) {
  return request.post("/api/v0/assets/update", {
    data: update,
    headers: authHeaders(token),
  });
}

export async function deleteAssetViaApi(
  request: APIRequestContext,
  token: string | undefined,
  assetId: unknown,
) {
  return request.post("/api/v0/assets/delete", {
    data: { assetId },
    headers: authHeaders(token),
  });
}

export type ApiLiability = {
  name?: string;
  amount: number; // cents
  interest: number; // hundredths of a percent (125 = 1.25%)
};

export async function createLiabilityViaApi(
  request: APIRequestContext,
  token: string | undefined,
  planId: number,
  liability: ApiLiability,
) {
  return request.post("/api/v0/liabilities", {
    data: { planId, name: "", ...liability },
    headers: authHeaders(token),
  });
}

export async function getLiabilitiesViaApi(
  request: APIRequestContext,
  token: string,
  planId: number,
) {
  const res = await request.get(`/api/v0/liabilities/${planId}`, {
    headers: authHeaders(token),
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  return body.liabilities as {
    liabilityId: number;
    name: string;
    amount: number;
    interest: number;
  }[];
}

export async function updateLiabilityViaApi(
  request: APIRequestContext,
  token: string | undefined,
  update: { liabilityId: number } & Partial<ApiLiability>,
) {
  return request.post("/api/v0/liabilities/update", {
    data: update,
    headers: authHeaders(token),
  });
}

export async function deleteLiabilityViaApi(
  request: APIRequestContext,
  token: string | undefined,
  liabilityId: unknown,
) {
  return request.post("/api/v0/liabilities/delete", {
    data: { liabilityId },
    headers: authHeaders(token),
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

// Seeds incomes into the user's original plan through the API, then logs in
// through the UI so the dashboard loads with them.
export async function seedIncomesAndLogin(
  page: Page,
  request: APIRequestContext,
  user: TestUser,
  incomes: ApiIncome[],
) {
  const token = await loginViaApi(request, user);
  const planId = await getFirstPlanIdViaApi(request, token);
  for (const income of incomes) {
    const res = await createIncomeViaApi(request, token, planId, income);
    expect(res.status()).toBe(200);
  }
  await loginViaUi(page, user);
  await expect(page.getByTestId("income-item")).toHaveCount(incomes.length);
  return { token, planId };
}

// Seeds expenditures (and optionally incomes) into the user's original plan
// through the API, then logs in through the UI so the dashboard loads with them.
export async function seedExpendituresAndLogin(
  page: Page,
  request: APIRequestContext,
  user: TestUser,
  expenditures: ApiExpenditure[],
  incomes: ApiIncome[] = [],
) {
  const token = await loginViaApi(request, user);
  const planId = await getFirstPlanIdViaApi(request, token);
  for (const income of incomes) {
    const res = await createIncomeViaApi(request, token, planId, income);
    expect(res.status()).toBe(200);
  }
  for (const e of expenditures) {
    const res = await createExpenditureViaApi(
      request,
      token,
      planId,
      e.amount,
      e.name ?? "",
    );
    expect(res.status()).toBe(200);
  }
  await loginViaUi(page, user);
  await expect(page.getByTestId("expenditure-item")).toHaveCount(
    expenditures.length,
  );
  return { token, planId };
}

// Seeds assets (and optionally incomes) into the user's original plan through
// the API, then logs in through the UI so the dashboard loads with them.
export async function seedAssetsAndLogin(
  page: Page,
  request: APIRequestContext,
  user: TestUser,
  assets: ApiAsset[],
  incomes: ApiIncome[] = [],
) {
  const token = await loginViaApi(request, user);
  const planId = await getFirstPlanIdViaApi(request, token);
  for (const income of incomes) {
    const res = await createIncomeViaApi(request, token, planId, income);
    expect(res.status()).toBe(200);
  }
  for (const asset of assets) {
    const res = await createAssetViaApi(request, token, planId, asset);
    expect(res.status()).toBe(200);
  }
  await loginViaUi(page, user);
  await expect(page.getByTestId("asset-item")).toHaveCount(assets.length);
  return { token, planId };
}

export async function seedLiabilitiesAndLogin(
  page: Page,
  request: APIRequestContext,
  user: TestUser,
  liabilities: ApiLiability[],
  incomes: ApiIncome[] = [],
  assets: ApiAsset[] = [],
) {
  const token = await loginViaApi(request, user);
  const planId = await getFirstPlanIdViaApi(request, token);
  for (const income of incomes) {
    const res = await createIncomeViaApi(request, token, planId, income);
    expect(res.status()).toBe(200);
  }
  for (const asset of assets) {
    const res = await createAssetViaApi(request, token, planId, asset);
    expect(res.status()).toBe(200);
  }
  for (const liability of liabilities) {
    const res = await createLiabilityViaApi(request, token, planId, liability);
    expect(res.status()).toBe(200);
  }
  await loginViaUi(page, user);
  await expect(page.getByTestId("liability-item")).toHaveCount(
    liabilities.length,
  );
  return { token, planId };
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
