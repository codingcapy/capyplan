import type { APIRequestContext, Page } from "@playwright/test";
import {
  test,
  expect,
  createExpenditureViaApi,
  createIncomeViaApi,
  createUserViaApi,
  getFirstPlanIdViaApi,
  getIncomesViaApi,
  loginViaApi,
  loginViaUi,
  uniqueUser,
  type ApiIncome,
  type TestUser,
} from "./fixtures";

// The server's HTTPException responses are plain text, so the client can't
// parse a message out of them and falls back to this generic one.
const CREATE_ERROR = /issue creating your income/;

const companyInput = (page: Page) =>
  page.getByLabel("Income company", { exact: true });
const positionInput = (page: Page) =>
  page.getByLabel("Income position", { exact: true });
const amountInput = (page: Page) =>
  page.getByLabel("Income amount", { exact: true });
const taxInput = (page: Page) =>
  page.getByLabel("Income tax percent", { exact: true });
const incomeRows = (page: Page) => page.getByTestId("income-item");

type IncomeForm = {
  company?: string;
  position?: string;
  amount: string;
  tax: string;
};

async function openCreateIncomeForm(page: Page) {
  await page.getByText("+ Add income", { exact: true }).click();
  await expect(amountInput(page)).toBeVisible();
}

async function fillIncomeForm(page: Page, form: IncomeForm) {
  await companyInput(page).fill(form.company ?? "");
  await positionInput(page).fill(form.position ?? "");
  await amountInput(page).fill(form.amount);
  await taxInput(page).fill(form.tax);
}

async function submitIncome(page: Page) {
  await page.getByRole("button", { name: "Create", exact: true }).click();
}

async function addIncomeViaUi(page: Page, form: IncomeForm) {
  await openCreateIncomeForm(page);
  await fillIncomeForm(page, form);
  await submitIncome(page);
  await expect(amountInput(page)).toBeHidden();
}

type Seed = { incomes?: ApiIncome[]; expenditures?: number[] };

// Seeds the user's original plan through the API, then logs in through the UI
// so the dashboard loads with the seeded data.
async function seedAndLogin(
  page: Page,
  request: APIRequestContext,
  user: TestUser,
  seed: Seed,
) {
  const token = await loginViaApi(request, user);
  const planId = await getFirstPlanIdViaApi(request, token);
  for (const income of seed.incomes ?? []) {
    const res = await createIncomeViaApi(request, token, planId, income);
    expect(res.status()).toBe(200);
  }
  for (const amount of seed.expenditures ?? []) {
    const res = await createExpenditureViaApi(request, token, planId, amount);
    expect(res.status()).toBe(200);
  }
  await loginViaUi(page, user);
  return { token, planId };
}

test.describe("create income", () => {
  test("creates an income and lists it with the right values", async ({
    page,
    request,
    loggedInUser,
  }) => {
    await addIncomeViaUi(page, {
      company: "Acme Corp",
      position: "Engineer",
      amount: "1234.56",
      tax: "12.5",
    });

    const row = incomeRows(page);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("income-company")).toHaveText("Acme Corp");
    await expect(row.getByTestId("income-position")).toHaveText("Engineer");
    await expect(row.getByTestId("income-amount")).toHaveText("$1,234.56");
    await expect(row.getByTestId("income-tax")).toHaveText("12.5%");

    // The UI shows dollars and percent; the DB stores cents and hundredths.
    const token = await loginViaApi(request, loggedInUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const incomes = await getIncomesViaApi(request, token, planId);
    expect(incomes).toHaveLength(1);
    expect(incomes[0]).toMatchObject({
      company: "Acme Corp",
      position: "Engineer",
      amount: 123456,
      tax: 1250,
    });
  });

  test("allows an empty company and position", async ({
    page,
    loggedInUser,
  }) => {
    await addIncomeViaUi(page, { amount: "100", tax: "0" });

    const row = incomeRows(page);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("income-company")).toHaveText("");
    await expect(row.getByTestId("income-position")).toHaveText("");
    await expect(row.getByTestId("income-amount")).toHaveText("$100.00");
    await expect(row.getByTestId("income-tax")).toHaveText("0%");
  });

  test("total income is after tax and survives a reload", async ({
    page,
    loggedInUser,
  }) => {
    await expect(page.getByTestId("total-income")).toHaveText(
      "Total income: $0.00",
    );

    // 5000 at 20% tax = 4000, 2000 at 25% tax = 1500.
    await addIncomeViaUi(page, { amount: "5000", tax: "20" });
    await expect(page.getByTestId("total-income")).toHaveText(
      "Total income: $4,000.00",
    );
    await addIncomeViaUi(page, { amount: "2000", tax: "25" });
    await expect(incomeRows(page)).toHaveCount(2);
    await expect(page.getByTestId("total-income")).toHaveText(
      "Total income: $5,500.00",
    );

    await page.reload();

    await expect(incomeRows(page)).toHaveCount(2);
    await expect(page.getByTestId("total-income")).toHaveText(
      "Total income: $5,500.00",
    );
  });

  test("cancel closes the form without creating an income", async ({
    page,
    loggedInUser,
  }) => {
    await openCreateIncomeForm(page);
    await fillIncomeForm(page, {
      company: "Never Saved Inc",
      amount: "999",
      tax: "10",
    });
    await page.getByRole("button", { name: "Cancel", exact: true }).click();

    await expect(amountInput(page)).toBeHidden();
    await expect(incomeRows(page)).toHaveCount(0);
    await expect(page.getByText("Never Saved Inc")).toHaveCount(0);
    await expect(page.getByTestId("total-income")).toHaveText(
      "Total income: $0.00",
    );
  });

  test("an empty amount is blocked by the form", async ({
    page,
    loggedInUser,
  }) => {
    await openCreateIncomeForm(page);
    await taxInput(page).fill("10");
    await submitIncome(page);

    await expect(amountInput(page)).toBeVisible();
    await expect(incomeRows(page)).toHaveCount(0);
    const valueMissing = await amountInput(page).evaluate(
      (el) => (el as HTMLInputElement).validity.valueMissing,
    );
    expect(valueMissing).toBe(true);
  });

  const invalidInputs = [
    {
      name: "a negative amount",
      amount: "-100",
      tax: "10",
      field: amountInput,
    },
    { name: "a negative tax", amount: "100", tax: "-1", field: taxInput },
    { name: "a tax above 100%", amount: "100", tax: "100.01", field: taxInput },
  ];
  for (const invalid of invalidInputs) {
    test(`the form blocks ${invalid.name}`, async ({ page, loggedInUser }) => {
      await openCreateIncomeForm(page);
      await fillIncomeForm(page, { amount: invalid.amount, tax: invalid.tax });
      await submitIncome(page);

      await expect(amountInput(page)).toBeVisible();
      await expect(incomeRows(page)).toHaveCount(0);
      const isValid = await invalid
        .field(page)
        .evaluate((el) => (el as HTMLInputElement).validity.valid);
      expect(isValid).toBe(false);
    });
  }

  test("the server rejects invalid amounts and tax", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);

    const invalid: ApiIncome[] = [
      { amount: -1, tax: 0 },
      { amount: 100, tax: -1 },
      { amount: 100, tax: 10001 },
      { amount: 1.5, tax: 0 },
    ];
    for (const income of invalid) {
      const res = await createIncomeViaApi(request, token, planId, income);
      expect(res.status(), JSON.stringify(income)).toBe(400);
    }
    expect(await getIncomesViaApi(request, token, planId)).toHaveLength(0);

    // The boundaries themselves are valid.
    for (const income of [
      { amount: 0, tax: 0 },
      { amount: 100, tax: 10000 },
    ]) {
      const res = await createIncomeViaApi(request, token, planId, income);
      expect(res.status(), JSON.stringify(income)).toBe(200);
    }
    expect(await getIncomesViaApi(request, token, planId)).toHaveLength(2);
  });

  test("refuses a 21st income", async ({ page, request, registeredUser }) => {
    const { token, planId } = await seedAndLogin(
      page,
      request,
      registeredUser,
      {
        incomes: Array.from({ length: 20 }, () => ({ amount: 10000, tax: 0 })),
      },
    );
    await expect(incomeRows(page)).toHaveCount(20);

    await openCreateIncomeForm(page);
    await fillIncomeForm(page, { amount: "100", tax: "0" });
    await submitIncome(page);

    await expect(page.getByText(CREATE_ERROR)).toBeVisible();
    await expect(amountInput(page)).toBeVisible();
    await expect(incomeRows(page)).toHaveCount(20);

    // The UI hides the real reason, so also check the server response.
    const res = await createIncomeViaApi(request, token, planId, {
      amount: 100,
      tax: 0,
    });
    expect(res.status()).toBe(400);
    expect(await res.text()).toContain("Income limit of 20");
  });

  test("another user cannot add an income to my plan", async ({
    request,
    registeredUser,
  }) => {
    const ownerToken = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, ownerToken);

    const intruder = uniqueUser();
    await createUserViaApi(request, intruder);
    const intruderToken = await loginViaApi(request, intruder);

    const res = await createIncomeViaApi(request, intruderToken, planId, {
      amount: 100,
      tax: 0,
    });
    expect(res.status()).toBe(401);
    expect(await getIncomesViaApi(request, ownerToken, planId)).toHaveLength(0);
  });

  test("rejects an unauthenticated create", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);

    const res = await createIncomeViaApi(request, undefined, planId, {
      amount: 100,
      tax: 0,
    });
    expect(res.status()).toBe(401);
    expect(await getIncomesViaApi(request, token, planId)).toHaveLength(0);
  });
});

test.describe("dashboard cashflow", () => {
  // Amounts are in cents, tax in hundredths of a percent.
  const scenarios = [
    {
      name: "income only",
      incomes: [{ amount: 500000, tax: 2000 }],
      expenditures: [],
      totalIncome: "$4,000.00",
      totalExpenditure: "$0.00",
      cashflow: "$4,000.00",
      recommendation: "Your cashflow is healthy",
    },
    {
      name: "income minus an expenditure",
      incomes: [{ amount: 500000, tax: 2000 }],
      expenditures: [150000],
      totalIncome: "$4,000.00",
      totalExpenditure: "$1,500.00",
      cashflow: "$2,500.00",
      recommendation: "Your cashflow is healthy",
    },
    {
      name: "saving less than 10% of income",
      incomes: [{ amount: 500000, tax: 2000 }],
      expenditures: [380000],
      totalIncome: "$4,000.00",
      totalExpenditure: "$3,800.00",
      cashflow: "$200.00",
      recommendation: "Your cashflow is semi-healthy",
    },
    {
      name: "spending more than income",
      incomes: [{ amount: 500000, tax: 2000 }],
      expenditures: [450000],
      totalIncome: "$4,000.00",
      totalExpenditure: "$4,500.00",
      cashflow: "-$500.00",
      recommendation: "Improve your cashflow",
    },
    {
      name: "several incomes and expenditures",
      incomes: [
        { amount: 500000, tax: 2000 },
        { amount: 200000, tax: 2500 },
      ],
      expenditures: [100000, 25050],
      totalIncome: "$5,500.00",
      totalExpenditure: "$1,250.50",
      cashflow: "$4,249.50",
      recommendation: "Your cashflow is healthy",
    },
  ];

  for (const s of scenarios) {
    test(`shows the right cashflow: ${s.name}`, async ({
      page,
      request,
      registeredUser,
    }) => {
      await seedAndLogin(page, request, registeredUser, {
        incomes: s.incomes,
        expenditures: s.expenditures,
      });

      await expect(page.getByTestId("total-income")).toHaveText(
        `Total income: ${s.totalIncome}`,
      );
      await expect(page.getByTestId("total-expenditure")).toHaveText(
        `Total expenditure: ${s.totalExpenditure}`,
      );
      await expect(page.getByTestId("total-cashflow")).toHaveText(
        `Total cashflow: ${s.cashflow}`,
      );
      await expect(page.getByTestId("recommendations")).toContainText(
        s.recommendation,
      );
    });
  }

  test("cashflow updates when an income is added", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedAndLogin(page, request, registeredUser, {
      expenditures: [150000],
    });
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: -$1,500.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Improve your cashflow",
    );

    await addIncomeViaUi(page, { amount: "5000", tax: "20" });

    await expect(page.getByTestId("total-income")).toHaveText(
      "Total income: $4,000.00",
    );
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: $2,500.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Your cashflow is healthy",
    );
  });
});
