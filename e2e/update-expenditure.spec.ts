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
  updateExpenditureViaApi,
  type ApiExpenditure,
} from "./fixtures";

// The server's HTTPException responses are plain text, so the client can't
// parse a message out of them and falls back to this generic one.
const UPDATE_ERROR = /issue updating your expenditure/;

const editForm = (page: Page) => page.getByTestId("expenditure-edit-form");
const nameInput = (page: Page) =>
  page.getByLabel("Edit expenditure name", { exact: true });
const amountInput = (page: Page) =>
  page.getByLabel("Edit expenditure amount", { exact: true });
const expenditureRows = (page: Page) => page.getByTestId("expenditure-item");
// While a row is being edited it is replaced by the edit form, so rows are
// looked up by their content rather than by index.
const rowFor = (page: Page, name: string) =>
  expenditureRows(page).filter({ hasText: name });

type ExpenditureEdit = { name?: string; amount?: string };

const RENT: ApiExpenditure = {
  name: "Rent",
  amount: 150000, // $1,500.00
};

async function openEditForm(page: Page, row: ReturnType<typeof rowFor>) {
  await row
    .getByRole("button", { name: "Edit expenditure", exact: true })
    .click();
  await expect(editForm(page)).toBeVisible();
}

async function fillEditForm(page: Page, edit: ExpenditureEdit) {
  if (edit.name !== undefined) await nameInput(page).fill(edit.name);
  if (edit.amount !== undefined) await amountInput(page).fill(edit.amount);
}

async function saveEdit(page: Page) {
  await page
    .getByRole("button", { name: "Save expenditure", exact: true })
    .click();
}

async function cancelEdit(page: Page) {
  await page
    .getByRole("button", { name: "Cancel editing expenditure", exact: true })
    .click();
}

test.describe("edit expenditure", () => {
  test("the edit form is prefilled with the current values", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedExpendituresAndLogin(page, request, registeredUser, [
      { name: "Rent", amount: 123456 },
    ]);
    await openEditForm(page, rowFor(page, "Rent"));

    await expect(nameInput(page)).toHaveValue("Rent");
    await expect(amountInput(page)).toHaveValue("1234.56");
    await expect(expenditureRows(page)).toHaveCount(0);
  });

  test("updates every field and shows the new values", async ({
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
    await openEditForm(page, rowFor(page, "Rent"));
    await fillEditForm(page, { name: "Mortgage", amount: "2000.75" });
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    const row = expenditureRows(page);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("expenditure-name")).toHaveText("Mortgage");
    await expect(row.getByTestId("expenditure-amount")).toHaveText("$2,000.75");

    // The UI shows dollars; the DB stores cents.
    const expenditures = await getExpendituresViaApi(request, token, planId);
    expect(expenditures).toHaveLength(1);
    expect(expenditures[0]).toMatchObject({ name: "Mortgage", amount: 200075 });
  });

  test("changing one field leaves the other alone", async ({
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
    await openEditForm(page, rowFor(page, "Rent"));
    await fillEditForm(page, { name: "Rent and utilities" });
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    const row = expenditureRows(page);
    await expect(row.getByTestId("expenditure-name")).toHaveText(
      "Rent and utilities",
    );
    await expect(row.getByTestId("expenditure-amount")).toHaveText("$1,500.00");

    const expenditures = await getExpendituresViaApi(request, token, planId);
    expect(expenditures[0]).toMatchObject({
      name: "Rent and utilities",
      amount: 150000,
    });
  });

  test("allows clearing the name", async ({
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
    await openEditForm(page, rowFor(page, "Rent"));
    await fillEditForm(page, { name: "" });
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    await expect(
      expenditureRows(page).getByTestId("expenditure-name"),
    ).toHaveText("");

    const expenditures = await getExpendituresViaApi(request, token, planId);
    expect(expenditures[0]).toMatchObject({ name: "", amount: 150000 });
  });

  test("totals and cashflow update after an edit and survive a reload", async ({
    page,
    request,
    registeredUser,
  }) => {
    // 5000 at 20% tax = 4000 of income, minus 1500 = 2500.
    await seedExpendituresAndLogin(
      page,
      request,
      registeredUser,
      [RENT],
      [{ amount: 500000, tax: 2000 }],
    );
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: $2,500.00",
    );

    await openEditForm(page, rowFor(page, "Rent"));
    await fillEditForm(page, { amount: "3000" });
    await saveEdit(page);

    await expect(page.getByTestId("total-expenditure")).toHaveText(
      "Total expenditure: $3,000.00",
    );
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: $1,000.00",
    );

    await page.reload();

    await expect(expenditureRows(page)).toHaveCount(1);
    await expect(page.getByTestId("total-expenditure")).toHaveText(
      "Total expenditure: $3,000.00",
    );
    await expect(page.getByTestId("total-cashflow")).toHaveText(
      "Total cashflow: $1,000.00",
    );
  });

  test("editing one expenditure does not touch the others", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedExpendituresAndLogin(page, request, registeredUser, [
      { name: "Alpha", amount: 100000 },
      { name: "Beta", amount: 200000 },
    ]);
    await expect(page.getByTestId("total-expenditure")).toHaveText(
      "Total expenditure: $3,000.00",
    );

    await openEditForm(page, rowFor(page, "Alpha"));
    await fillEditForm(page, { amount: "2000" });
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    await expect(expenditureRows(page)).toHaveCount(2);
    await expect(
      rowFor(page, "Alpha").getByTestId("expenditure-amount"),
    ).toHaveText("$2,000.00");
    await expect(
      rowFor(page, "Beta").getByTestId("expenditure-amount"),
    ).toHaveText("$2,000.00");
    await expect(page.getByTestId("total-expenditure")).toHaveText(
      "Total expenditure: $4,000.00",
    );
  });

  test("cancel discards the changes and reopening shows the saved values", async ({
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
    await openEditForm(page, rowFor(page, "Rent"));
    await fillEditForm(page, { name: "Never Saved Inc", amount: "999" });
    await cancelEdit(page);

    await expect(editForm(page)).toBeHidden();
    await expect(page.getByText("Never Saved Inc")).toHaveCount(0);
    const row = rowFor(page, "Rent");
    await expect(row.getByTestId("expenditure-amount")).toHaveText("$1,500.00");

    await openEditForm(page, row);
    await expect(nameInput(page)).toHaveValue("Rent");
    await expect(amountInput(page)).toHaveValue("1500");

    const expenditures = await getExpendituresViaApi(request, token, planId);
    expect(expenditures[0]).toMatchObject({ name: "Rent", amount: 150000 });
  });

  const invalidEdits = [
    { name: "a negative amount", edit: { amount: "-100" } },
    { name: "an empty amount", edit: { amount: "" } },
  ];
  for (const invalid of invalidEdits) {
    test(`the edit form blocks ${invalid.name}`, async ({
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
      await openEditForm(page, rowFor(page, "Rent"));
      await fillEditForm(page, invalid.edit);
      await saveEdit(page);

      await expect(editForm(page)).toBeVisible();
      const isValid = await amountInput(page).evaluate(
        (el) => (el as HTMLInputElement).validity.valid,
      );
      expect(isValid).toBe(false);

      const expenditures = await getExpendituresViaApi(request, token, planId);
      expect(expenditures[0]).toMatchObject({ name: "Rent", amount: 150000 });
    });
  }

  test("shows an error, keeps the form open and can retry when saving fails", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedExpendituresAndLogin(page, request, registeredUser, [RENT]);
    await page.route("**/api/v0/expenditures/update", (route) =>
      route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "Internal Server Error",
      }),
    );
    await openEditForm(page, rowFor(page, "Rent"));
    await fillEditForm(page, { name: "Changed Inc" });
    await saveEdit(page);

    await expect(page.getByText(UPDATE_ERROR)).toBeVisible();
    await expect(editForm(page)).toBeVisible();
    await expect(nameInput(page)).toHaveValue("Changed Inc");

    await page.unroute("**/api/v0/expenditures/update");
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    await expect(rowFor(page, "Changed Inc")).toHaveCount(1);
    await expect(page.getByText(UPDATE_ERROR)).toHaveCount(0);
  });
});

test.describe("update expenditure API", () => {
  test("the server rejects invalid updates and accepts the boundaries", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const created = await createExpenditureViaApi(
      request,
      token,
      planId,
      RENT.amount,
      RENT.name,
    );
    expect(created.status()).toBe(200);
    const expenditureId = (await created.json()).expenditure
      .expenditureId as number;

    const invalid: Partial<ApiExpenditure>[] = [
      { amount: -1 },
      { amount: 1.5 },
      { amount: Number.MAX_SAFE_INTEGER + 1 },
      { name: "a".repeat(256) },
      {}, // nothing to update
    ];
    for (const change of invalid) {
      const res = await updateExpenditureViaApi(request, token, {
        expenditureId,
        ...change,
      });
      expect(res.status(), JSON.stringify(change).slice(0, 80)).toBe(400);
    }
    for (const badId of [1.5, 0, -1, 1e12]) {
      const res = await updateExpenditureViaApi(request, token, {
        expenditureId: badId,
        amount: 100,
      });
      expect(res.status(), String(badId)).toBe(400);
    }

    const unchanged = await getExpendituresViaApi(request, token, planId);
    expect(unchanged).toHaveLength(1);
    expect(unchanged[0]).toMatchObject({ name: "Rent", amount: 150000 });

    // The boundaries themselves are valid.
    for (const change of [
      { amount: 0 },
      { amount: Number.MAX_SAFE_INTEGER },
      { amount: 100, name: "a".repeat(255) },
    ]) {
      const res = await updateExpenditureViaApi(request, token, {
        expenditureId,
        ...change,
      });
      expect(res.status(), JSON.stringify(change).slice(0, 80)).toBe(200);
    }
    const updated = await getExpendituresViaApi(request, token, planId);
    expect(updated[0]).toMatchObject({ amount: 100 });
    expect(updated[0]!.name).toHaveLength(255);
  });

  test("an unknown expenditure id is unauthorized", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const res = await updateExpenditureViaApi(request, token, {
      expenditureId: 999999999,
      amount: 1,
    });
    expect(res.status()).toBe(401);
  });

  test("another user cannot update my expenditure", async ({
    request,
    registeredUser,
  }) => {
    const ownerToken = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, ownerToken);
    const created = await createExpenditureViaApi(
      request,
      ownerToken,
      planId,
      RENT.amount,
      RENT.name,
    );
    expect(created.status()).toBe(200);
    const expenditureId = (await created.json()).expenditure
      .expenditureId as number;

    const intruder = uniqueUser();
    await createUserViaApi(request, intruder);
    const intruderToken = await loginViaApi(request, intruder);

    const res = await updateExpenditureViaApi(request, intruderToken, {
      expenditureId,
      name: "Hijacked",
      amount: 1,
    });
    expect(res.status()).toBe(401);

    const expenditures = await getExpendituresViaApi(
      request,
      ownerToken,
      planId,
    );
    expect(expenditures[0]).toMatchObject({ name: "Rent", amount: 150000 });
  });

  test("rejects an unauthenticated update", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const created = await createExpenditureViaApi(
      request,
      token,
      planId,
      RENT.amount,
      RENT.name,
    );
    expect(created.status()).toBe(200);
    const expenditureId = (await created.json()).expenditure
      .expenditureId as number;

    const res = await updateExpenditureViaApi(request, undefined, {
      expenditureId,
      amount: 1,
    });
    expect(res.status()).toBe(401);

    const expenditures = await getExpendituresViaApi(request, token, planId);
    expect(expenditures[0]).toMatchObject({ amount: 150000 });
  });
});
