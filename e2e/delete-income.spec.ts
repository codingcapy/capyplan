import type { Page } from "@playwright/test";
import {
  test,
  expect,
  createExpenditureViaApi,
  createIncomeViaApi,
  createUserViaApi,
  deleteIncomeViaApi,
  getFirstPlanIdViaApi,
  getIncomesViaApi,
  loginViaApi,
  seedIncomesAndLogin,
  uniqueUser,
  type ApiIncome,
} from "./fixtures";

// The server's HTTPException responses are plain text, so the client can't
// parse a message out of them and falls back to this generic one.
const DELETE_ERROR = /issue deleting your income/;

const incomeRows = (page: Page) => page.getByTestId("income-item");
const rowFor = (page: Page, company: string) =>
  incomeRows(page).filter({ hasText: company });
const deleteButton = (row: ReturnType<typeof rowFor>) =>
  row.getByRole("button", { name: "Delete income", exact: true });

const ACME: ApiIncome = {
  company: "Acme Corp",
  position: "Engineer",
  amount: 123456, // $1,234.56
  tax: 1250, // 12.5%
};

async function createIncomeAndGetId(
  request: Parameters<typeof createIncomeViaApi>[0],
  token: string,
  planId: number,
  income: ApiIncome = ACME,
) {
  const res = await createIncomeViaApi(request, token, planId, income);
  expect(res.status()).toBe(200);
  return (await res.json()).income.incomeId as number;
}

test.describe("delete income", () => {
  test("deletes an income from the list and the database", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedIncomesAndLogin(
      page,
      request,
      registeredUser,
      [ACME],
    );
    await deleteButton(rowFor(page, "Acme Corp")).click();

    await expect(incomeRows(page)).toHaveCount(0);
    await expect(page.getByText("Acme Corp")).toHaveCount(0);
    expect(await getIncomesViaApi(request, token, planId)).toHaveLength(0);
  });

  test("deleting one income leaves the others alone", async ({
    page,
    request,
    registeredUser,
  }) => {
    // Alpha: 1000 at 10% = 900. Beta: 2000 at 0% = 2000. Gamma: 500 at 0% = 500.
    const { token, planId } = await seedIncomesAndLogin(
      page,
      request,
      registeredUser,
      [
        { company: "Alpha", position: "A", amount: 100000, tax: 1000 },
        { company: "Beta", position: "B", amount: 200000, tax: 0 },
        { company: "Gamma", position: "G", amount: 50000, tax: 0 },
      ],
    );
    await expect(page.getByTestId("total-income")).toHaveText(
      "Total income: $3,400.00",
    );

    await deleteButton(rowFor(page, "Beta")).click();

    await expect(incomeRows(page)).toHaveCount(2);
    await expect(rowFor(page, "Beta")).toHaveCount(0);
    const alpha = rowFor(page, "Alpha");
    await expect(alpha.getByTestId("income-amount")).toHaveText("$1,000.00");
    await expect(alpha.getByTestId("income-tax")).toHaveText("10%");
    const gamma = rowFor(page, "Gamma");
    await expect(gamma.getByTestId("income-amount")).toHaveText("$500.00");
    await expect(page.getByTestId("total-income")).toHaveText(
      "Total income: $1,400.00",
    );

    const incomes = await getIncomesViaApi(request, token, planId);
    expect(incomes.map((i) => i.company).sort()).toEqual(["Alpha", "Gamma"]);
  });

  test("totals and cashflow update after a delete and survive a reload", async ({
    page,
    request,
    registeredUser,
  }) => {
    // 5000 at 20% tax = 4000, minus 1500 of expenditure = 2500.
    const { token, planId } = await seedIncomesAndLogin(
      page,
      request,
      registeredUser,
      [{ company: "Acme Corp", amount: 500000, tax: 2000 }],
    );
    const res = await createExpenditureViaApi(request, token, planId, 150000);
    expect(res.status()).toBe(200);
    await page.reload();
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: $2,500.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Your cashflow is healthy",
    );

    await deleteButton(rowFor(page, "Acme Corp")).click();

    await expect(incomeRows(page)).toHaveCount(0);
    await expect(page.getByTestId("total-income")).toHaveText(
      "Total income: $0.00",
    );
    await expect(page.getByTestId("total-expenditure")).toHaveText(
      "Total expenditure: $1,500.00",
    );
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: -$1,500.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Improve your cashflow",
    );

    await page.reload();

    await expect(incomeRows(page)).toHaveCount(0);
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: -$1,500.00",
    );
  });

  test("deleting the last income hides the AI recommendations button", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedIncomesAndLogin(page, request, registeredUser, [ACME]);
    const generate = page.getByText("Generate AI Recommendations", {
      exact: true,
    });
    await expect(generate).toBeVisible();

    await deleteButton(rowFor(page, "Acme Corp")).click();

    await expect(incomeRows(page)).toHaveCount(0);
    await expect(generate).toBeHidden();
  });

  test("deleting an income frees a slot under the 20 income limit", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedIncomesAndLogin(
      page,
      request,
      registeredUser,
      Array.from({ length: 20 }, (_, i) => ({
        company: `Seed ${i + 1}`,
        amount: 10000,
        tax: 0,
      })),
    );
    const blocked = await createIncomeViaApi(request, token, planId, ACME);
    expect(blocked.status()).toBe(400);

    await deleteButton(rowFor(page, "Seed 20")).click();
    await expect(incomeRows(page)).toHaveCount(19);

    const allowed = await createIncomeViaApi(request, token, planId, ACME);
    expect(allowed.status()).toBe(200);
    expect(await getIncomesViaApi(request, token, planId)).toHaveLength(20);
  });

  test("shows an error, keeps the row and can retry when deleting fails", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedIncomesAndLogin(
      page,
      request,
      registeredUser,
      [ACME],
    );
    await page.route("**/api/v0/incomes/delete", (route) =>
      route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "Internal Server Error",
      }),
    );
    await deleteButton(rowFor(page, "Acme Corp")).click();

    await expect(page.getByText(DELETE_ERROR)).toBeVisible();
    await expect(incomeRows(page)).toHaveCount(1);
    expect(await getIncomesViaApi(request, token, planId)).toHaveLength(1);

    await page.unroute("**/api/v0/incomes/delete");
    await deleteButton(rowFor(page, "Acme Corp")).click();

    await expect(incomeRows(page)).toHaveCount(0);
    await expect(page.getByText(DELETE_ERROR)).toHaveCount(0);
    expect(await getIncomesViaApi(request, token, planId)).toHaveLength(0);
  });
});

test.describe("delete income API", () => {
  test("deletes the income, returns it, and a second delete is unauthorized", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const incomeId = await createIncomeAndGetId(request, token, planId);

    const res = await deleteIncomeViaApi(request, token, incomeId);
    expect(res.status()).toBe(200);
    expect((await res.json()).income).toMatchObject({
      incomeId,
      company: "Acme Corp",
      amount: 123456,
      tax: 1250,
    });
    expect(await getIncomesViaApi(request, token, planId)).toHaveLength(0);

    // The income no longer exists, so ownership can't be established.
    const again = await deleteIncomeViaApi(request, token, incomeId);
    expect(again.status()).toBe(401);
  });

  test("the server rejects invalid income ids", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    await createIncomeAndGetId(request, token, planId);

    const invalidIds: unknown[] = [1.5, "abc", undefined, null, 0, -1, 1e12];
    for (const incomeId of invalidIds) {
      const res = await deleteIncomeViaApi(request, token, incomeId);
      expect(res.status(), String(incomeId)).toBe(400);
    }
    expect(await getIncomesViaApi(request, token, planId)).toHaveLength(1);
  });

  test("an unknown income id is unauthorized", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const res = await deleteIncomeViaApi(request, token, 999999999);
    expect(res.status()).toBe(401);
  });

  test("another user cannot delete my income", async ({
    request,
    registeredUser,
  }) => {
    const ownerToken = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, ownerToken);
    const incomeId = await createIncomeAndGetId(request, ownerToken, planId);

    const intruder = uniqueUser();
    await createUserViaApi(request, intruder);
    const intruderToken = await loginViaApi(request, intruder);

    const res = await deleteIncomeViaApi(request, intruderToken, incomeId);
    expect(res.status()).toBe(401);
    expect(await getIncomesViaApi(request, ownerToken, planId)).toHaveLength(1);
  });

  test("rejects an unauthenticated delete", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const incomeId = await createIncomeAndGetId(request, token, planId);

    const res = await deleteIncomeViaApi(request, undefined, incomeId);
    expect(res.status()).toBe(401);
    expect(await getIncomesViaApi(request, token, planId)).toHaveLength(1);
  });
});
