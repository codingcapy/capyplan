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
  type ApiLiability,
} from "./fixtures";

// The server's HTTPException responses are plain text, so the client can't
// parse a message out of them and falls back to this generic one.
const CREATE_ERROR = /issue creating your liability/;

const nameInput = (page: Page) =>
  page.getByLabel("Liability name", { exact: true });
const amountInput = (page: Page) =>
  page.getByLabel("Liability amount", { exact: true });
const interestInput = (page: Page) =>
  page.getByLabel("Liability monthly interest percent", { exact: true });
const liabilityRows = (page: Page) => page.getByTestId("liability-item");

type LiabilityForm = { name?: string; amount: string; interest: string };

async function openCreateForm(page: Page) {
  await page.getByText("+ Add liability", { exact: true }).click();
  await expect(amountInput(page)).toBeVisible();
}

async function fillForm(page: Page, form: LiabilityForm) {
  await nameInput(page).fill(form.name ?? "");
  await amountInput(page).fill(form.amount);
  await interestInput(page).fill(form.interest);
}

async function submit(page: Page) {
  await page.getByRole("button", { name: "Create", exact: true }).click();
}

async function addLiabilityViaUi(page: Page, form: LiabilityForm) {
  await openCreateForm(page);
  await fillForm(page, form);
  await submit(page);
  await expect(amountInput(page)).toBeHidden();
}

test.describe("create liability", () => {
  test("creates a liability and lists it with the right values", async ({
    page,
    request,
    loggedInUser,
  }) => {
    await addLiabilityViaUi(page, {
      name: "Car loan",
      amount: "1234.56",
      interest: "1.25",
    });

    const row = liabilityRows(page);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("liability-name")).toHaveText("Car loan");
    await expect(row.getByTestId("liability-amount")).toHaveText("$1,234.56");
    await expect(row.getByTestId("liability-interest")).toHaveText("1.25%");

    // The UI shows dollars and percent; the DB stores cents and hundredths.
    const token = await loginViaApi(request, loggedInUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const liabilities = await getLiabilitiesViaApi(request, token, planId);
    expect(liabilities).toHaveLength(1);
    expect(liabilities[0]).toMatchObject({
      name: "Car loan",
      amount: 123456,
      interest: 125,
    });
  });

  test("allows an empty name and zero interest", async ({
    page,
    loggedInUser,
  }) => {
    await addLiabilityViaUi(page, { amount: "100", interest: "0" });

    const row = liabilityRows(page);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("liability-name")).toHaveText("");
    await expect(row.getByTestId("liability-amount")).toHaveText("$100.00");
    await expect(row.getByTestId("liability-interest")).toHaveText("0%");
  });

  test("total liabilities sums the rows and survives a reload", async ({
    page,
    loggedInUser,
  }) => {
    const total = page.getByTestId("total-liabilities");
    await expect(total).toHaveText("Total liabilities: $0.00");

    await addLiabilityViaUi(page, {
      name: "Car",
      amount: "1500.50",
      interest: "1",
    });
    await expect(total).toHaveText("Total liabilities: $1,500.50");
    await addLiabilityViaUi(page, {
      name: "Card",
      amount: "250.25",
      interest: "2",
    });
    await expect(liabilityRows(page)).toHaveCount(2);
    await expect(total).toHaveText("Total liabilities: $1,750.75");

    await page.reload();

    await expect(liabilityRows(page)).toHaveCount(2);
    await expect(total).toHaveText("Total liabilities: $1,750.75");
  });

  test("cancel closes the form without creating a liability", async ({
    page,
    loggedInUser,
  }) => {
    await openCreateForm(page);
    await fillForm(page, { name: "Never Saved", amount: "999", interest: "1" });
    await page.getByRole("button", { name: "Cancel", exact: true }).click();

    await expect(amountInput(page)).toBeHidden();
    await expect(liabilityRows(page)).toHaveCount(0);
    await expect(page.getByText("Never Saved")).toHaveCount(0);
  });

  const invalidInputs = [
    { name: "an empty amount", amount: "", interest: "1", field: amountInput },
    {
      name: "an empty interest",
      amount: "100",
      interest: "",
      field: interestInput,
    },
    {
      name: "a negative amount",
      amount: "-100",
      interest: "1",
      field: amountInput,
    },
    {
      name: "a negative interest",
      amount: "100",
      interest: "-0.01",
      field: interestInput,
    },
  ];
  for (const invalid of invalidInputs) {
    test(`the form blocks ${invalid.name}`, async ({ page, loggedInUser }) => {
      await openCreateForm(page);
      await fillForm(page, {
        name: "Loan",
        amount: invalid.amount,
        interest: invalid.interest,
      });
      await submit(page);

      await expect(amountInput(page)).toBeVisible();
      await expect(liabilityRows(page)).toHaveCount(0);
      const isValid = await invalid
        .field(page)
        .evaluate((el) => (el as HTMLInputElement).validity.valid);
      expect(isValid).toBe(false);
    });
  }

  test("shows an error, keeps the form open and can retry when creating fails", async ({
    page,
    loggedInUser,
  }) => {
    await page.route("**/api/v0/liabilities", (route) =>
      route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "Internal Server Error",
      }),
    );
    await openCreateForm(page);
    await fillForm(page, { name: "Loan", amount: "100", interest: "1" });
    await submit(page);

    await expect(page.getByText(CREATE_ERROR)).toBeVisible();
    await expect(nameInput(page)).toHaveValue("Loan");
    await expect(liabilityRows(page)).toHaveCount(0);

    await page.unroute("**/api/v0/liabilities");
    await submit(page);

    await expect(amountInput(page)).toBeHidden();
    await expect(liabilityRows(page)).toHaveCount(1);
  });

  test("the server rejects invalid liabilities and accepts the boundaries", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);

    const invalid: ApiLiability[] = [
      { name: "x", amount: -1, interest: 0 },
      { name: "x", amount: 1.5, interest: 0 },
      { name: "x", amount: Number.MAX_SAFE_INTEGER + 1, interest: 0 },
      { name: "x", amount: 100, interest: 1.5 },
      { name: "x", amount: 100, interest: -1 },
      { name: "x", amount: 100, interest: 2147483648 },
      { name: "a".repeat(256), amount: 100, interest: 0 },
    ];
    for (const liability of invalid) {
      const res = await createLiabilityViaApi(
        request,
        token,
        planId,
        liability,
      );
      expect(
        res.status(),
        `${liability.amount} / ${liability.interest} / ${liability.name?.length} chars`,
      ).toBe(400);
    }
    expect(await getLiabilitiesViaApi(request, token, planId)).toHaveLength(0);

    const valid: ApiLiability[] = [
      { name: "", amount: 0, interest: 0 },
      { name: "max", amount: Number.MAX_SAFE_INTEGER, interest: 2147483647 },
      { name: "a".repeat(255), amount: 100, interest: 0 },
    ];
    for (const liability of valid) {
      const res = await createLiabilityViaApi(
        request,
        token,
        planId,
        liability,
      );
      expect(
        res.status(),
        `${liability.amount} / ${liability.interest} / ${liability.name?.length} chars`,
      ).toBe(200);
    }
    expect(await getLiabilitiesViaApi(request, token, planId)).toHaveLength(3);
  });

  test("refuses a 21st liability", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedLiabilitiesAndLogin(
      page,
      request,
      registeredUser,
      Array.from({ length: 20 }, (_, i) => ({
        name: `Seed ${i + 1}`,
        amount: 10000,
        interest: 0,
      })),
    );

    await openCreateForm(page);
    await fillForm(page, {
      name: "One too many",
      amount: "100",
      interest: "0",
    });
    await submit(page);

    await expect(page.getByText(/Liability limit of 20/)).toBeVisible();
    await expect(liabilityRows(page)).toHaveCount(20);

    // The UI hides the real reason, so also check the server response.
    const res = await createLiabilityViaApi(request, token, planId, {
      amount: 100,
      interest: 0,
    });
    expect(res.status()).toBe(400);
    expect(await res.text()).toContain("Liability limit of 20");
  });

  test("concurrent creates cannot exceed the 20 liability limit", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const liability = { amount: 100, interest: 0 };
    for (let i = 0; i < 18; i++) {
      const res = await createLiabilityViaApi(
        request,
        token,
        planId,
        liability,
      );
      expect(res.status()).toBe(200);
    }

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        createLiabilityViaApi(request, token, planId, liability),
      ),
    );
    const statuses = responses.map((r) => r.status());

    expect(statuses.filter((s) => s === 200)).toHaveLength(2);
    expect(statuses.filter((s) => s === 400)).toHaveLength(3);
    expect(await getLiabilitiesViaApi(request, token, planId)).toHaveLength(20);
  });

  test("another user cannot add a liability to my plan", async ({
    request,
    registeredUser,
  }) => {
    const ownerToken = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, ownerToken);

    const intruder = uniqueUser();
    await createUserViaApi(request, intruder);
    const intruderToken = await loginViaApi(request, intruder);

    const res = await createLiabilityViaApi(request, intruderToken, planId, {
      amount: 100,
      interest: 0,
    });
    expect(res.status()).toBe(401);
    expect(
      await getLiabilitiesViaApi(request, ownerToken, planId),
    ).toHaveLength(0);
  });

  test("rejects an unauthenticated create", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);

    const res = await createLiabilityViaApi(request, undefined, planId, {
      amount: 100,
      interest: 0,
    });
    expect(res.status()).toBe(401);
    expect(await getLiabilitiesViaApi(request, token, planId)).toHaveLength(0);
  });
});

test.describe("dashboard net worth from liabilities", () => {
  test("a new liability turns net worth negative", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedLiabilitiesAndLogin(
      page,
      request,
      registeredUser,
      [],
      [{ amount: 500000, tax: 2000 }],
    );
    await addLiabilityViaUi(page, {
      name: "Loan",
      amount: "5000",
      interest: "1",
    });

    await expect(page.getByTestId("total-net-worth")).toHaveText(
      "Total net worth: -$5,000.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Payoff your debts",
    );
  });

  test("assets that exactly cover liabilities are not treated as debt", async ({
    page,
    request,
    registeredUser,
  }) => {
    // $0.10 + $0.70 - $0.80 is slightly below zero in floating point dollars.
    await seedLiabilitiesAndLogin(
      page,
      request,
      registeredUser,
      [{ name: "Loan", amount: 80, interest: 0 }],
      [{ amount: 500000, tax: 2000 }],
      [
        { name: "A", value: 10, roi: 0 },
        { name: "B", value: 70, roi: 0 },
      ],
    );

    await expect(page.getByTestId("total-net-worth")).toHaveText(
      "Total net worth: $0.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Build an emergency fund",
    );
  });
});
