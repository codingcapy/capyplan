import type { Page } from "@playwright/test";
import {
  test,
  expect,
  createLiabilityViaApi,
  createUserViaApi,
  getFirstPlanIdViaApi,
  getLiabilitiesViaApi,
  loginViaApi,
  seedLiabilitiesAndLogin,
  uniqueUser,
  updateLiabilityViaApi,
  type ApiLiability,
} from "./fixtures";

// The server's HTTPException responses are plain text, so the client can't
// parse a message out of them and falls back to this generic one.
const UPDATE_ERROR = /issue updating your liability/;

const editForm = (page: Page) => page.getByTestId("liability-edit-form");
const nameInput = (page: Page) =>
  page.getByLabel("Edit liability name", { exact: true });
const amountInput = (page: Page) =>
  page.getByLabel("Edit liability amount", { exact: true });
const interestInput = (page: Page) =>
  page.getByLabel("Edit liability monthly interest percent", { exact: true });
const liabilityRows = (page: Page) => page.getByTestId("liability-item");
const rowFor = (page: Page, name: string) =>
  liabilityRows(page).filter({ hasText: name });

type LiabilityEdit = { name?: string; amount?: string; interest?: string };

const LOAN: ApiLiability = {
  name: "Loan",
  amount: 123456, // $1,234.56
  interest: 125, // 1.25%
};

async function openEditForm(page: Page, row: ReturnType<typeof rowFor>) {
  await row
    .getByRole("button", { name: "Edit liability", exact: true })
    .click();
  await expect(editForm(page)).toBeVisible();
}

async function fillEditForm(page: Page, edit: LiabilityEdit) {
  if (edit.name !== undefined) await nameInput(page).fill(edit.name);
  if (edit.amount !== undefined) await amountInput(page).fill(edit.amount);
  if (edit.interest !== undefined)
    await interestInput(page).fill(edit.interest);
}

async function saveEdit(page: Page) {
  await page
    .getByRole("button", { name: "Save liability", exact: true })
    .click();
}

async function cancelEdit(page: Page) {
  await page
    .getByRole("button", { name: "Cancel editing liability", exact: true })
    .click();
}

test.describe("edit liability", () => {
  test("the edit form is prefilled with the current values", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedLiabilitiesAndLogin(page, request, registeredUser, [LOAN]);
    await openEditForm(page, rowFor(page, "Loan"));

    await expect(nameInput(page)).toHaveValue("Loan");
    await expect(amountInput(page)).toHaveValue("1234.56");
    await expect(interestInput(page)).toHaveValue("1.25");
    await expect(liabilityRows(page)).toHaveCount(0);
  });

  test("updates every field and shows the new values", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedLiabilitiesAndLogin(
      page,
      request,
      registeredUser,
      [LOAN],
    );
    await openEditForm(page, rowFor(page, "Loan"));
    await fillEditForm(page, {
      name: "Mortgage",
      amount: "2000.75",
      interest: "0.5",
    });
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    const row = liabilityRows(page);
    await expect(row.getByTestId("liability-name")).toHaveText("Mortgage");
    await expect(row.getByTestId("liability-amount")).toHaveText("$2,000.75");
    await expect(row.getByTestId("liability-interest")).toHaveText("0.5%");

    const liabilities = await getLiabilitiesViaApi(request, token, planId);
    expect(liabilities).toHaveLength(1);
    expect(liabilities[0]).toMatchObject({
      name: "Mortgage",
      amount: 200075,
      interest: 50,
    });
  });

  test("saving repeatedly without changes keeps the same values", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedLiabilitiesAndLogin(
      page,
      request,
      registeredUser,
      [LOAN],
    );
    for (let i = 0; i < 2; i++) {
      await openEditForm(page, rowFor(page, "Loan"));
      await saveEdit(page);
      await expect(editForm(page)).toBeHidden();
    }

    const liabilities = await getLiabilitiesViaApi(request, token, planId);
    expect(liabilities[0]).toMatchObject(LOAN);
  });

  test("totals and net worth update after an edit and survive a reload", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedLiabilitiesAndLogin(page, request, registeredUser, [LOAN]);
    await openEditForm(page, rowFor(page, "Loan"));
    await fillEditForm(page, { amount: "20000" });
    await saveEdit(page);

    const total = page.getByTestId("total-liabilities");
    await expect(total).toHaveText("Total liabilities: $20,000.00");
    await expect(page.getByTestId("total-net-worth")).toHaveText(
      "Total net worth: -$20,000.00",
    );

    await page.reload();

    await expect(total).toHaveText("Total liabilities: $20,000.00");
  });

  test("editing one liability does not touch the others", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedLiabilitiesAndLogin(page, request, registeredUser, [
      { name: "Alpha", amount: 100000, interest: 100 },
      { name: "Beta", amount: 200000, interest: 0 },
    ]);
    await openEditForm(page, rowFor(page, "Alpha"));
    await fillEditForm(page, { amount: "2000", interest: "3" });
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    const alpha = rowFor(page, "Alpha");
    await expect(alpha.getByTestId("liability-amount")).toHaveText("$2,000.00");
    await expect(alpha.getByTestId("liability-interest")).toHaveText("3%");
    const beta = rowFor(page, "Beta");
    await expect(beta.getByTestId("liability-amount")).toHaveText("$2,000.00");
    await expect(beta.getByTestId("liability-interest")).toHaveText("0%");
    await expect(page.getByTestId("total-liabilities")).toHaveText(
      "Total liabilities: $4,000.00",
    );
  });

  test("cancel discards the changes and reopening shows the saved values", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedLiabilitiesAndLogin(
      page,
      request,
      registeredUser,
      [LOAN],
    );
    await openEditForm(page, rowFor(page, "Loan"));
    await fillEditForm(page, {
      name: "Never Saved",
      amount: "999",
      interest: "10",
    });
    await cancelEdit(page);

    await expect(page.getByText("Never Saved")).toHaveCount(0);
    await openEditForm(page, rowFor(page, "Loan"));
    await expect(nameInput(page)).toHaveValue("Loan");
    await expect(amountInput(page)).toHaveValue("1234.56");
    await expect(interestInput(page)).toHaveValue("1.25");

    const liabilities = await getLiabilitiesViaApi(request, token, planId);
    expect(liabilities[0]).toMatchObject(LOAN);
  });

  const invalidEdits = [
    { name: "a negative amount", edit: { amount: "-1" }, field: amountInput },
    { name: "an empty amount", edit: { amount: "" }, field: amountInput },
    {
      name: "a negative interest",
      edit: { interest: "-0.01" },
      field: interestInput,
    },
    {
      name: "an empty interest",
      edit: { interest: "" },
      field: interestInput,
    },
  ];
  for (const invalid of invalidEdits) {
    test(`the edit form blocks ${invalid.name}`, async ({
      page,
      request,
      registeredUser,
    }) => {
      const { token, planId } = await seedLiabilitiesAndLogin(
        page,
        request,
        registeredUser,
        [LOAN],
      );
      await openEditForm(page, rowFor(page, "Loan"));
      await fillEditForm(page, invalid.edit);
      await saveEdit(page);

      await expect(editForm(page)).toBeVisible();
      const isValid = await invalid
        .field(page)
        .evaluate((el) => (el as HTMLInputElement).validity.valid);
      expect(isValid).toBe(false);

      const liabilities = await getLiabilitiesViaApi(request, token, planId);
      expect(liabilities[0]).toMatchObject(LOAN);
    });
  }

  test("shows an error, keeps the form open and can retry when saving fails", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedLiabilitiesAndLogin(page, request, registeredUser, [LOAN]);
    await page.route("**/api/v0/liabilities/update", (route) =>
      route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "Internal Server Error",
      }),
    );
    await openEditForm(page, rowFor(page, "Loan"));
    await fillEditForm(page, { name: "Changed" });
    await saveEdit(page);

    await expect(page.getByText(UPDATE_ERROR)).toBeVisible();
    await expect(nameInput(page)).toHaveValue("Changed");

    await page.unroute("**/api/v0/liabilities/update");
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    await expect(rowFor(page, "Changed")).toHaveCount(1);
    await expect(page.getByText(UPDATE_ERROR)).toHaveCount(0);
  });
});

test.describe("update liability API", () => {
  test("the server rejects invalid updates and accepts the boundaries", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const created = await createLiabilityViaApi(request, token, planId, LOAN);
    expect(created.status()).toBe(200);
    const liabilityId = (await created.json()).liability.liabilityId as number;

    const invalid: Partial<ApiLiability>[] = [
      { amount: -1 },
      { amount: 1.5 },
      { amount: Number.MAX_SAFE_INTEGER + 1 },
      { interest: 1.5 },
      { interest: -1 },
      { interest: 2147483648 },
      { name: "a".repeat(256) },
      {}, // nothing to update
    ];
    for (const change of invalid) {
      const res = await updateLiabilityViaApi(request, token, {
        liabilityId,
        ...change,
      });
      expect(res.status(), JSON.stringify(change).slice(0, 80)).toBe(400);
    }
    for (const badId of [1.5, 0, -1, 1e12]) {
      const res = await updateLiabilityViaApi(request, token, {
        liabilityId: badId,
        amount: 100,
      });
      expect(res.status(), String(badId)).toBe(400);
    }
    const unchanged = await getLiabilitiesViaApi(request, token, planId);
    expect(unchanged[0]).toMatchObject(LOAN);

    const valid: Partial<ApiLiability>[] = [
      { amount: 0, interest: 0 },
      { amount: Number.MAX_SAFE_INTEGER, interest: 2147483647 },
      { amount: 100, interest: 0, name: "a".repeat(255) },
    ];
    for (const change of valid) {
      const res = await updateLiabilityViaApi(request, token, {
        liabilityId,
        ...change,
      });
      expect(res.status(), JSON.stringify(change).slice(0, 80)).toBe(200);
    }
    const updated = await getLiabilitiesViaApi(request, token, planId);
    expect(updated[0]).toMatchObject({ amount: 100, interest: 0 });
    expect(updated[0]!.name).toHaveLength(255);
  });

  test("an unknown liability id is unauthorized", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const res = await updateLiabilityViaApi(request, token, {
      liabilityId: 999999999,
      amount: 1,
    });
    expect(res.status()).toBe(401);
  });

  test("another user or no user cannot update my liability", async ({
    request,
    registeredUser,
  }) => {
    const ownerToken = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, ownerToken);
    const created = await createLiabilityViaApi(
      request,
      ownerToken,
      planId,
      LOAN,
    );
    expect(created.status()).toBe(200);
    const liabilityId = (await created.json()).liability.liabilityId as number;

    const intruder = uniqueUser();
    await createUserViaApi(request, intruder);
    const intruderToken = await loginViaApi(request, intruder);

    for (const token of [intruderToken, undefined]) {
      const res = await updateLiabilityViaApi(request, token, {
        liabilityId,
        name: "Hijacked",
        amount: 1,
      });
      expect(res.status()).toBe(401);
    }

    const liabilities = await getLiabilitiesViaApi(request, ownerToken, planId);
    expect(liabilities[0]).toMatchObject(LOAN);
  });
});
