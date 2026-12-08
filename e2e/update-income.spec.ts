import type { APIRequestContext, Page } from "@playwright/test";
import {
  test,
  expect,
  createIncomeViaApi,
  createUserViaApi,
  getFirstPlanIdViaApi,
  getIncomesViaApi,
  loginViaApi,
  loginViaUi,
  uniqueUser,
  updateIncomeViaApi,
  type ApiIncome,
  type TestUser,
} from "./fixtures";

// The server's HTTPException responses are plain text, so the client can't
// parse a message out of them and falls back to this generic one.
const UPDATE_ERROR = /issue updating your income/;

const editForm = (page: Page) => page.getByTestId("income-edit-form");
const companyInput = (page: Page) =>
  page.getByLabel("Edit income company", { exact: true });
const positionInput = (page: Page) =>
  page.getByLabel("Edit income position", { exact: true });
const amountInput = (page: Page) =>
  page.getByLabel("Edit income amount", { exact: true });
const taxInput = (page: Page) =>
  page.getByLabel("Edit income tax percent", { exact: true });
const incomeRows = (page: Page) => page.getByTestId("income-item");
// While a row is being edited it is replaced by the edit form, so rows are
// looked up by their content rather than by index.
const rowFor = (page: Page, company: string) =>
  incomeRows(page).filter({ hasText: company });

type IncomeEdit = {
  company?: string;
  position?: string;
  amount?: string;
  tax?: string;
};

const ACME: ApiIncome = {
  company: "Acme Corp",
  position: "Engineer",
  amount: 123456, // $1,234.56
  tax: 1250, // 12.5%
};

async function openEditForm(page: Page, row: ReturnType<typeof rowFor>) {
  await row.getByRole("button", { name: "Edit income", exact: true }).click();
  await expect(editForm(page)).toBeVisible();
}

async function fillEditForm(page: Page, edit: IncomeEdit) {
  if (edit.company !== undefined) await companyInput(page).fill(edit.company);
  if (edit.position !== undefined)
    await positionInput(page).fill(edit.position);
  if (edit.amount !== undefined) await amountInput(page).fill(edit.amount);
  if (edit.tax !== undefined) await taxInput(page).fill(edit.tax);
}

async function saveEdit(page: Page) {
  await page.getByRole("button", { name: "Save income", exact: true }).click();
}

async function cancelEdit(page: Page) {
  await page
    .getByRole("button", { name: "Cancel editing income", exact: true })
    .click();
}

// Seeds incomes into the user's original plan through the API, then logs in
// through the UI so the dashboard loads with them.
async function seedIncomesAndLogin(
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
  await expect(incomeRows(page)).toHaveCount(incomes.length);
  return { token, planId };
}

test.describe("edit income", () => {
  test("the edit form is prefilled with the current values", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedIncomesAndLogin(page, request, registeredUser, [ACME]);
    await openEditForm(page, rowFor(page, "Acme Corp"));

    await expect(companyInput(page)).toHaveValue("Acme Corp");
    await expect(positionInput(page)).toHaveValue("Engineer");
    await expect(amountInput(page)).toHaveValue("1234.56");
    await expect(taxInput(page)).toHaveValue("12.5");
    await expect(incomeRows(page)).toHaveCount(0);
  });

  test("updates every field and shows the new values", async ({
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
    await openEditForm(page, rowFor(page, "Acme Corp"));
    await fillEditForm(page, {
      company: "Globex",
      position: "Manager",
      amount: "2000.75",
      tax: "7.25",
    });
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    const row = incomeRows(page);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("income-company")).toHaveText("Globex");
    await expect(row.getByTestId("income-position")).toHaveText("Manager");
    await expect(row.getByTestId("income-amount")).toHaveText("$2,000.75");
    await expect(row.getByTestId("income-tax")).toHaveText("7.25%");

    // The UI shows dollars and percent; the DB stores cents and hundredths.
    const incomes = await getIncomesViaApi(request, token, planId);
    expect(incomes).toHaveLength(1);
    expect(incomes[0]).toMatchObject({
      company: "Globex",
      position: "Manager",
      amount: 200075,
      tax: 725,
    });
  });

  test("changing one field leaves the others alone", async ({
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
    await openEditForm(page, rowFor(page, "Acme Corp"));
    await fillEditForm(page, { position: "Staff Engineer" });
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    const row = incomeRows(page);
    await expect(row.getByTestId("income-company")).toHaveText("Acme Corp");
    await expect(row.getByTestId("income-position")).toHaveText(
      "Staff Engineer",
    );
    await expect(row.getByTestId("income-amount")).toHaveText("$1,234.56");
    await expect(row.getByTestId("income-tax")).toHaveText("12.5%");

    const incomes = await getIncomesViaApi(request, token, planId);
    expect(incomes[0]).toMatchObject({
      company: "Acme Corp",
      position: "Staff Engineer",
      amount: 123456,
      tax: 1250,
    });
  });

  test("allows clearing company and position", async ({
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
    await openEditForm(page, rowFor(page, "Acme Corp"));
    await fillEditForm(page, { company: "", position: "" });
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    const row = incomeRows(page);
    await expect(row.getByTestId("income-company")).toHaveText("");
    await expect(row.getByTestId("income-position")).toHaveText("");

    const incomes = await getIncomesViaApi(request, token, planId);
    expect(incomes[0]).toMatchObject({ company: "", position: "" });
  });

  test("totals and cashflow update after an edit and survive a reload", async ({
    page,
    request,
    registeredUser,
  }) => {
    // 5000 at 20% tax = 4000.
    await seedIncomesAndLogin(page, request, registeredUser, [
      { company: "Acme Corp", amount: 500000, tax: 2000 },
    ]);
    await expect(page.getByTestId("total-income")).toHaveText(
      "Total income: $4,000.00",
    );

    // 6000 at 50% tax = 3000.
    await openEditForm(page, rowFor(page, "Acme Corp"));
    await fillEditForm(page, { amount: "6000", tax: "50" });
    await saveEdit(page);

    await expect(page.getByTestId("total-income")).toHaveText(
      "Total income: $3,000.00",
    );
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: $3,000.00",
    );

    await page.reload();

    await expect(incomeRows(page)).toHaveCount(1);
    await expect(page.getByTestId("total-income")).toHaveText(
      "Total income: $3,000.00",
    );
  });

  test("editing one income does not touch the others", async ({
    page,
    request,
    registeredUser,
  }) => {
    // Alpha: 1000 at 10% = 900. Beta: 2000 at 0% = 2000.
    await seedIncomesAndLogin(page, request, registeredUser, [
      { company: "Alpha", position: "A", amount: 100000, tax: 1000 },
      { company: "Beta", position: "B", amount: 200000, tax: 0 },
    ]);
    await expect(page.getByTestId("total-income")).toHaveText(
      "Total income: $2,900.00",
    );

    await openEditForm(page, rowFor(page, "Alpha"));
    await fillEditForm(page, { amount: "2000", tax: "0" });
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    await expect(incomeRows(page)).toHaveCount(2);
    const alpha = rowFor(page, "Alpha");
    await expect(alpha.getByTestId("income-amount")).toHaveText("$2,000.00");
    await expect(alpha.getByTestId("income-tax")).toHaveText("0%");
    const beta = rowFor(page, "Beta");
    await expect(beta.getByTestId("income-position")).toHaveText("B");
    await expect(beta.getByTestId("income-amount")).toHaveText("$2,000.00");
    await expect(beta.getByTestId("income-tax")).toHaveText("0%");
    await expect(page.getByTestId("total-income")).toHaveText(
      "Total income: $4,000.00",
    );
  });

  test("cancel discards the changes and reopening shows the saved values", async ({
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
    await openEditForm(page, rowFor(page, "Acme Corp"));
    await fillEditForm(page, {
      company: "Never Saved Inc",
      amount: "999",
      tax: "10",
    });
    await cancelEdit(page);

    await expect(editForm(page)).toBeHidden();
    await expect(page.getByText("Never Saved Inc")).toHaveCount(0);
    const row = rowFor(page, "Acme Corp");
    await expect(row.getByTestId("income-amount")).toHaveText("$1,234.56");
    await expect(row.getByTestId("income-tax")).toHaveText("12.5%");

    await openEditForm(page, row);
    await expect(companyInput(page)).toHaveValue("Acme Corp");
    await expect(amountInput(page)).toHaveValue("1234.56");
    await expect(taxInput(page)).toHaveValue("12.5");

    const incomes = await getIncomesViaApi(request, token, planId);
    expect(incomes[0]).toMatchObject({
      company: "Acme Corp",
      amount: 123456,
      tax: 1250,
    });
  });

  const invalidEdits = [
    { name: "a negative amount", edit: { amount: "-100" }, field: amountInput },
    { name: "a negative tax", edit: { tax: "-1" }, field: taxInput },
    { name: "a tax above 100%", edit: { tax: "100.01" }, field: taxInput },
    { name: "an empty amount", edit: { amount: "" }, field: amountInput },
    { name: "an empty tax", edit: { tax: "" }, field: taxInput },
  ];
  for (const invalid of invalidEdits) {
    test(`the edit form blocks ${invalid.name}`, async ({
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
      await openEditForm(page, rowFor(page, "Acme Corp"));
      await fillEditForm(page, invalid.edit);
      await saveEdit(page);

      await expect(editForm(page)).toBeVisible();
      const isValid = await invalid
        .field(page)
        .evaluate((el) => (el as HTMLInputElement).validity.valid);
      expect(isValid).toBe(false);

      const incomes = await getIncomesViaApi(request, token, planId);
      expect(incomes[0]).toMatchObject({ amount: 123456, tax: 1250 });
    });
  }

  test("shows an error, keeps the form open and can retry when saving fails", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedIncomesAndLogin(page, request, registeredUser, [ACME]);
    await page.route("**/api/v0/incomes/update", (route) =>
      route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "Internal Server Error",
      }),
    );
    await openEditForm(page, rowFor(page, "Acme Corp"));
    await fillEditForm(page, { company: "Changed Inc" });
    await saveEdit(page);

    await expect(page.getByText(UPDATE_ERROR)).toBeVisible();
    await expect(editForm(page)).toBeVisible();
    await expect(companyInput(page)).toHaveValue("Changed Inc");

    await page.unroute("**/api/v0/incomes/update");
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    await expect(rowFor(page, "Changed Inc")).toHaveCount(1);
    await expect(page.getByText(UPDATE_ERROR)).toHaveCount(0);
  });
});

test.describe("update income API", () => {
  test("the server rejects invalid updates and accepts the boundaries", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const created = await createIncomeViaApi(request, token, planId, ACME);
    expect(created.status()).toBe(200);
    const incomeId = (await created.json()).income.incomeId as number;

    const invalid: Partial<ApiIncome>[] = [
      { amount: -1 },
      { tax: -1 },
      { tax: 10001 },
      { amount: 1.5 },
      {}, // nothing to update
    ];
    for (const change of invalid) {
      const res = await updateIncomeViaApi(request, token, {
        incomeId,
        ...change,
      });
      expect(res.status(), JSON.stringify(change)).toBe(400);
    }
    const badId = await updateIncomeViaApi(request, token, {
      incomeId: 1.5,
      amount: 100,
    });
    expect(badId.status()).toBe(400);

    const unchanged = await getIncomesViaApi(request, token, planId);
    expect(unchanged).toHaveLength(1);
    expect(unchanged[0]).toMatchObject({
      company: "Acme Corp",
      position: "Engineer",
      amount: 123456,
      tax: 1250,
    });

    // The boundaries themselves are valid.
    for (const change of [
      { amount: 0, tax: 0 },
      { amount: 100, tax: 10000 },
    ]) {
      const res = await updateIncomeViaApi(request, token, {
        incomeId,
        ...change,
      });
      expect(res.status(), JSON.stringify(change)).toBe(200);
    }
    const updated = await getIncomesViaApi(request, token, planId);
    expect(updated[0]).toMatchObject({ amount: 100, tax: 10000 });
  });

  test("another user cannot update my income", async ({
    request,
    registeredUser,
  }) => {
    const ownerToken = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, ownerToken);
    const created = await createIncomeViaApi(request, ownerToken, planId, ACME);
    expect(created.status()).toBe(200);
    const incomeId = (await created.json()).income.incomeId as number;

    const intruder = uniqueUser();
    await createUserViaApi(request, intruder);
    const intruderToken = await loginViaApi(request, intruder);

    const res = await updateIncomeViaApi(request, intruderToken, {
      incomeId,
      company: "Hijacked",
      amount: 1,
    });
    expect(res.status()).toBe(401);

    const incomes = await getIncomesViaApi(request, ownerToken, planId);
    expect(incomes[0]).toMatchObject({ company: "Acme Corp", amount: 123456 });
  });

  test("rejects an unauthenticated update", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const created = await createIncomeViaApi(request, token, planId, ACME);
    expect(created.status()).toBe(200);
    const incomeId = (await created.json()).income.incomeId as number;

    const res = await updateIncomeViaApi(request, undefined, {
      incomeId,
      amount: 1,
    });
    expect(res.status()).toBe(401);

    const incomes = await getIncomesViaApi(request, token, planId);
    expect(incomes[0]).toMatchObject({ amount: 123456 });
  });
});
