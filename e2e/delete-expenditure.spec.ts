import type { Page } from "@playwright/test";
import {
  test,
  expect,
  createExpenditureViaApi,
  createUserViaApi,
  deleteExpenditureViaApi,
  getExpendituresViaApi,
  getFirstPlanIdViaApi,
  loginViaApi,
  seedExpendituresAndLogin,
  uniqueUser,
  type ApiExpenditure,
} from "./fixtures";

// The server's HTTPException responses are plain text, so the client can't
// parse a message out of them and falls back to this generic one.
const DELETE_ERROR = /issue deleting your expenditure/;

const expenditureRows = (page: Page) => page.getByTestId("expenditure-item");
const rowFor = (page: Page, name: string) =>
  expenditureRows(page).filter({ hasText: name });
const deleteButton = (row: ReturnType<typeof rowFor>) =>
  row.getByRole("button", { name: "Delete expenditure", exact: true });

const RENT: ApiExpenditure = {
  name: "Rent",
  amount: 123456, // $1,234.56
};

async function createExpenditureAndGetId(
  request: Parameters<typeof createExpenditureViaApi>[0],
  token: string,
  planId: number,
  expenditure: ApiExpenditure = RENT,
) {
  const res = await createExpenditureViaApi(
    request,
    token,
    planId,
    expenditure.amount,
    expenditure.name,
  );
  expect(res.status()).toBe(200);
  return (await res.json()).expenditure.expenditureId as number;
}

test.describe("delete expenditure", () => {
  test("deletes an expenditure from the list and the database", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedExpendituresAndLogin(
      page,
      request,
      registeredUser,
      [RENT],
    );
    await deleteButton(rowFor(page, "Rent")).click();

    await expect(expenditureRows(page)).toHaveCount(0);
    await expect(page.getByText("Rent", { exact: true })).toHaveCount(0);
    expect(await getExpendituresViaApi(request, token, planId)).toHaveLength(0);
  });

  test("deleting one expenditure leaves the others alone", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedExpendituresAndLogin(
      page,
      request,
      registeredUser,
      [
        { name: "Alpha", amount: 100000 },
        { name: "Beta", amount: 200000 },
        { name: "Gamma", amount: 50000 },
      ],
    );
    await expect(page.getByTestId("total-expenditure")).toHaveText(
      "Total expenditure: $3,500.00",
    );

    await deleteButton(rowFor(page, "Beta")).click();

    await expect(expenditureRows(page)).toHaveCount(2);
    await expect(rowFor(page, "Beta")).toHaveCount(0);
    await expect(
      rowFor(page, "Alpha").getByTestId("expenditure-amount"),
    ).toHaveText("$1,000.00");
    await expect(
      rowFor(page, "Gamma").getByTestId("expenditure-amount"),
    ).toHaveText("$500.00");
    await expect(page.getByTestId("total-expenditure")).toHaveText(
      "Total expenditure: $1,500.00",
    );

    const expenditures = await getExpendituresViaApi(request, token, planId);
    expect(expenditures.map((e) => e.name).sort()).toEqual(["Alpha", "Gamma"]);
  });

  test("totals and cashflow update after a delete and survive a reload", async ({
    page,
    request,
    registeredUser,
  }) => {
    // 5000 at 20% tax = 4000 of income, minus 3800 = 200 (semi-healthy).
    await seedExpendituresAndLogin(
      page,
      request,
      registeredUser,
      [{ name: "Rent", amount: 380000 }],
      [{ amount: 500000, tax: 2000 }],
    );
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: $200.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Your cashflow is semi-healthy",
    );

    await deleteButton(rowFor(page, "Rent")).click();

    await expect(expenditureRows(page)).toHaveCount(0);
    await expect(page.getByTestId("total-expenditure")).toHaveText(
      "Total expenditure: $0.00",
    );
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: $4,000.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Your cashflow is healthy",
    );

    await page.reload();

    await expect(expenditureRows(page)).toHaveCount(0);
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: $4,000.00",
    );
  });

  test("deleting an expenditure frees a slot under the 20 expenditure limit", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedExpendituresAndLogin(
      page,
      request,
      registeredUser,
      Array.from({ length: 20 }, (_, i) => ({
        name: `Seed ${i + 1}`,
        amount: 10000,
      })),
    );
    const blocked = await createExpenditureViaApi(
      request,
      token,
      planId,
      RENT.amount,
      RENT.name,
    );
    expect(blocked.status()).toBe(400);

    await deleteButton(rowFor(page, "Seed 20")).click();
    await expect(expenditureRows(page)).toHaveCount(19);

    const allowed = await createExpenditureViaApi(
      request,
      token,
      planId,
      RENT.amount,
      RENT.name,
    );
    expect(allowed.status()).toBe(200);
    expect(await getExpendituresViaApi(request, token, planId)).toHaveLength(
      20,
    );
  });

  test("shows an error, keeps the row and can retry when deleting fails", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedExpendituresAndLogin(
      page,
      request,
      registeredUser,
      [RENT],
    );
    await page.route("**/api/v0/expenditures/delete", (route) =>
      route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "Internal Server Error",
      }),
    );
    await deleteButton(rowFor(page, "Rent")).click();

    await expect(page.getByText(DELETE_ERROR)).toBeVisible();
    await expect(expenditureRows(page)).toHaveCount(1);
    expect(await getExpendituresViaApi(request, token, planId)).toHaveLength(1);

    await page.unroute("**/api/v0/expenditures/delete");
    await deleteButton(rowFor(page, "Rent")).click();

    await expect(expenditureRows(page)).toHaveCount(0);
    await expect(page.getByText(DELETE_ERROR)).toHaveCount(0);
    expect(await getExpendituresViaApi(request, token, planId)).toHaveLength(0);
  });
});

test.describe("delete expenditure API", () => {
  test("deletes the expenditure, returns it, and a second delete is unauthorized", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const expenditureId = await createExpenditureAndGetId(
      request,
      token,
      planId,
    );

    const res = await deleteExpenditureViaApi(request, token, expenditureId);
    expect(res.status()).toBe(200);
    expect((await res.json()).expenditure).toMatchObject({
      expenditureId,
      name: "Rent",
      amount: 123456,
    });
    expect(await getExpendituresViaApi(request, token, planId)).toHaveLength(0);

    // The expenditure no longer exists, so ownership can't be established.
    const again = await deleteExpenditureViaApi(request, token, expenditureId);
    expect(again.status()).toBe(401);
  });

  test("the server rejects invalid expenditure ids", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    await createExpenditureAndGetId(request, token, planId);

    const invalidIds: unknown[] = [1.5, "abc", undefined, null, 0, -1, 1e12];
    for (const expenditureId of invalidIds) {
      const res = await deleteExpenditureViaApi(request, token, expenditureId);
      expect(res.status(), String(expenditureId)).toBe(400);
    }
    expect(await getExpendituresViaApi(request, token, planId)).toHaveLength(1);
  });

  test("an unknown expenditure id is unauthorized", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const res = await deleteExpenditureViaApi(request, token, 999999999);
    expect(res.status()).toBe(401);
  });

  test("another user cannot delete my expenditure", async ({
    request,
    registeredUser,
  }) => {
    const ownerToken = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, ownerToken);
    const expenditureId = await createExpenditureAndGetId(
      request,
      ownerToken,
      planId,
    );

    const intruder = uniqueUser();
    await createUserViaApi(request, intruder);
    const intruderToken = await loginViaApi(request, intruder);

    const res = await deleteExpenditureViaApi(
      request,
      intruderToken,
      expenditureId,
    );
    expect(res.status()).toBe(401);
    expect(
      await getExpendituresViaApi(request, ownerToken, planId),
    ).toHaveLength(1);
  });

  test("rejects an unauthenticated delete", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const expenditureId = await createExpenditureAndGetId(
      request,
      token,
      planId,
    );

    const res = await deleteExpenditureViaApi(
      request,
      undefined,
      expenditureId,
    );
    expect(res.status()).toBe(401);
    expect(await getExpendituresViaApi(request, token, planId)).toHaveLength(1);
  });
});
