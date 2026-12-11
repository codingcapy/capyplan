import type { Page } from "@playwright/test";
import {
  test,
  expect,
  createExpenditureViaApi,
  createUserViaApi,
  getExpendituresViaApi,
  getFirstPlanIdViaApi,
  loginViaApi,
  seedExpendituresAndLogin,
  uniqueUser,
} from "./fixtures";

// The server's HTTPException responses are plain text, so the client can't
// parse a message out of them and falls back to this generic one.
const CREATE_ERROR = /issue creating your expenditure/;

const nameInput = (page: Page) =>
  page.getByLabel("Expenditure name", { exact: true });
const amountInput = (page: Page) =>
  page.getByLabel("Expenditure amount", { exact: true });
const expenditureRows = (page: Page) => page.getByTestId("expenditure-item");

type ExpenditureForm = { name?: string; amount: string };

async function openCreateForm(page: Page) {
  await page.getByText("+ Add expenditure", { exact: true }).click();
  await expect(amountInput(page)).toBeVisible();
}

async function fillForm(page: Page, form: ExpenditureForm) {
  await nameInput(page).fill(form.name ?? "");
  await amountInput(page).fill(form.amount);
}

async function submit(page: Page) {
  await page.getByRole("button", { name: "Create", exact: true }).click();
}

async function addExpenditureViaUi(page: Page, form: ExpenditureForm) {
  await openCreateForm(page);
  await fillForm(page, form);
  await submit(page);
  await expect(amountInput(page)).toBeHidden();
}

test.describe("create expenditure", () => {
  test("creates an expenditure and lists it with the right values", async ({
    page,
    request,
    loggedInUser,
  }) => {
    await addExpenditureViaUi(page, { name: "Rent", amount: "1234.56" });

    const row = expenditureRows(page);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("expenditure-name")).toHaveText("Rent");
    await expect(row.getByTestId("expenditure-amount")).toHaveText("$1,234.56");

    // The UI shows dollars; the DB stores cents.
    const token = await loginViaApi(request, loggedInUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const expenditures = await getExpendituresViaApi(request, token, planId);
    expect(expenditures).toHaveLength(1);
    expect(expenditures[0]).toMatchObject({ name: "Rent", amount: 123456 });
  });

  test("allows an empty name", async ({ page, loggedInUser }) => {
    await addExpenditureViaUi(page, { amount: "100" });

    const row = expenditureRows(page);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("expenditure-name")).toHaveText("");
    await expect(row.getByTestId("expenditure-amount")).toHaveText("$100.00");
  });

  test("total expenditure sums the rows and survives a reload", async ({
    page,
    loggedInUser,
  }) => {
    await expect(page.getByTestId("total-expenditure")).toHaveText(
      "Total expenditure: $0.00",
    );

    await addExpenditureViaUi(page, { name: "Rent", amount: "1500.50" });
    await expect(page.getByTestId("total-expenditure")).toHaveText(
      "Total expenditure: $1,500.50",
    );
    await addExpenditureViaUi(page, { name: "Food", amount: "250.25" });
    await expect(expenditureRows(page)).toHaveCount(2);
    await expect(page.getByTestId("total-expenditure")).toHaveText(
      "Total expenditure: $1,750.75",
    );

    await page.reload();

    await expect(expenditureRows(page)).toHaveCount(2);
    await expect(page.getByTestId("total-expenditure")).toHaveText(
      "Total expenditure: $1,750.75",
    );
  });

  test("cancel closes the form without creating an expenditure", async ({
    page,
    loggedInUser,
  }) => {
    await openCreateForm(page);
    await fillForm(page, { name: "Never Saved Inc", amount: "999" });
    await page.getByRole("button", { name: "Cancel", exact: true }).click();

    await expect(amountInput(page)).toBeHidden();
    await expect(expenditureRows(page)).toHaveCount(0);
    await expect(page.getByText("Never Saved Inc")).toHaveCount(0);
    await expect(page.getByTestId("total-expenditure")).toHaveText(
      "Total expenditure: $0.00",
    );
  });

  test("an empty amount is blocked by the form", async ({
    page,
    loggedInUser,
  }) => {
    await openCreateForm(page);
    await nameInput(page).fill("Rent");
    await submit(page);

    await expect(amountInput(page)).toBeVisible();
    await expect(expenditureRows(page)).toHaveCount(0);
    const valueMissing = await amountInput(page).evaluate(
      (el) => (el as HTMLInputElement).validity.valueMissing,
    );
    expect(valueMissing).toBe(true);
  });

  test("the form blocks a negative amount", async ({ page, loggedInUser }) => {
    await openCreateForm(page);
    await fillForm(page, { name: "Rent", amount: "-100" });
    await submit(page);

    await expect(amountInput(page)).toBeVisible();
    await expect(expenditureRows(page)).toHaveCount(0);
    const isValid = await amountInput(page).evaluate(
      (el) => (el as HTMLInputElement).validity.valid,
    );
    expect(isValid).toBe(false);
  });

  test("the server rejects invalid amounts and names, and accepts the boundaries", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);

    const invalid = [
      { amount: -1, name: "x" },
      { amount: 1.5, name: "x" },
      { amount: Number.MAX_SAFE_INTEGER + 1, name: "x" },
      { amount: 100, name: "a".repeat(256) },
    ];
    for (const e of invalid) {
      const res = await createExpenditureViaApi(
        request,
        token,
        planId,
        e.amount,
        e.name,
      );
      expect(res.status(), `${e.amount} / ${e.name.length} chars`).toBe(400);
    }
    expect(await getExpendituresViaApi(request, token, planId)).toHaveLength(0);

    // The boundaries themselves are valid.
    const valid = [
      { amount: 0, name: "" },
      { amount: Number.MAX_SAFE_INTEGER, name: "max" },
      { amount: 100, name: "a".repeat(255) },
    ];
    for (const e of valid) {
      const res = await createExpenditureViaApi(
        request,
        token,
        planId,
        e.amount,
        e.name,
      );
      expect(res.status(), `${e.amount} / ${e.name.length} chars`).toBe(200);
    }
    expect(await getExpendituresViaApi(request, token, planId)).toHaveLength(3);
  });

  test("refuses a 21st expenditure", async ({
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

    await openCreateForm(page);
    await fillForm(page, { name: "One too many", amount: "100" });
    await submit(page);

    await expect(page.getByText(CREATE_ERROR)).toBeVisible();
    await expect(amountInput(page)).toBeVisible();
    await expect(expenditureRows(page)).toHaveCount(20);

    // The UI hides the real reason, so also check the server response.
    const res = await createExpenditureViaApi(request, token, planId, 100);
    expect(res.status()).toBe(400);
    expect(await res.text()).toContain("Expenditure limit of 20");
  });

  test("concurrent creates cannot exceed the 20 expenditure limit", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    for (let i = 0; i < 18; i++) {
      const res = await createExpenditureViaApi(request, token, planId, 100);
      expect(res.status()).toBe(200);
    }

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        createExpenditureViaApi(request, token, planId, 100),
      ),
    );
    const statuses = responses.map((r) => r.status());

    expect(statuses.filter((s) => s === 200)).toHaveLength(2);
    expect(statuses.filter((s) => s === 400)).toHaveLength(3);
    expect(await getExpendituresViaApi(request, token, planId)).toHaveLength(
      20,
    );
  });

  test("another user cannot add an expenditure to my plan", async ({
    request,
    registeredUser,
  }) => {
    const ownerToken = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, ownerToken);

    const intruder = uniqueUser();
    await createUserViaApi(request, intruder);
    const intruderToken = await loginViaApi(request, intruder);

    const res = await createExpenditureViaApi(
      request,
      intruderToken,
      planId,
      100,
    );
    expect(res.status()).toBe(401);
    expect(
      await getExpendituresViaApi(request, ownerToken, planId),
    ).toHaveLength(0);
  });

  test("rejects an unauthenticated create", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);

    const res = await createExpenditureViaApi(request, undefined, planId, 100);
    expect(res.status()).toBe(401);
    expect(await getExpendituresViaApi(request, token, planId)).toHaveLength(0);
  });
});

test.describe("dashboard cashflow from created expenditures", () => {
  test("cashflow and recommendations follow each new expenditure", async ({
    page,
    request,
    registeredUser,
  }) => {
    // 5000 at 20% tax = 4000 of income.
    await seedExpendituresAndLogin(
      page,
      request,
      registeredUser,
      [],
      [{ amount: 500000, tax: 2000 }],
    );
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: $4,000.00",
    );

    await addExpenditureViaUi(page, { name: "Rent", amount: "1500" });
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: $2,500.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Your cashflow is healthy",
    );

    // 3900 spent: 100 left, under 10% of income.
    await addExpenditureViaUi(page, { name: "Car", amount: "2400" });
    await expect(page.getByTestId("total-expenditure")).toHaveText(
      "Total expenditure: $3,900.00",
    );
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: $100.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Your cashflow is semi-healthy",
    );

    await addExpenditureViaUi(page, { name: "Fun", amount: "500" });
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: -$400.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Improve your cashflow",
    );
  });
});
