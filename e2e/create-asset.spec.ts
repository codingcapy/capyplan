import type { Page } from "@playwright/test";
import {
  test,
  expect,
  createAssetViaApi,
  createUserViaApi,
  getAssetsViaApi,
  getFirstPlanIdViaApi,
  loginViaApi,
  seedAssetsAndLogin,
  uniqueUser,
  type ApiAsset,
} from "./fixtures";

// The server's HTTPException responses are plain text, so the client can't
// parse a message out of them and falls back to this generic one.
const CREATE_ERROR = /issue creating your asset/;

const nameInput = (page: Page) =>
  page.getByLabel("Asset name", { exact: true });
const valueInput = (page: Page) =>
  page.getByLabel("Asset value", { exact: true });
const roiInput = (page: Page) =>
  page.getByLabel("Asset return on investment percent", { exact: true });
const assetRows = (page: Page) => page.getByTestId("asset-item");

type AssetForm = { name?: string; value: string; roi: string };

async function openCreateForm(page: Page) {
  await page.getByText("+ Add asset", { exact: true }).click();
  await expect(valueInput(page)).toBeVisible();
}

async function fillForm(page: Page, form: AssetForm) {
  await nameInput(page).fill(form.name ?? "");
  await valueInput(page).fill(form.value);
  await roiInput(page).fill(form.roi);
}

async function submit(page: Page) {
  await page.getByRole("button", { name: "Create", exact: true }).click();
}

async function addAssetViaUi(page: Page, form: AssetForm) {
  await openCreateForm(page);
  await fillForm(page, form);
  await submit(page);
  await expect(valueInput(page)).toBeHidden();
}

test.describe("create asset", () => {
  test("creates an asset and lists it with the right values", async ({
    page,
    request,
    loggedInUser,
  }) => {
    await addAssetViaUi(page, {
      name: "Savings",
      value: "1234.56",
      roi: "12.5",
    });

    const row = assetRows(page);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("asset-name")).toHaveText("Savings");
    await expect(row.getByTestId("asset-value")).toHaveText("$1,234.56");
    await expect(row.getByTestId("asset-roi")).toHaveText("12.5%");

    // The UI shows dollars and percent; the DB stores cents and hundredths.
    const token = await loginViaApi(request, loggedInUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const assets = await getAssetsViaApi(request, token, planId);
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      name: "Savings",
      value: 123456,
      roi: 1250,
    });
  });

  test("allows an empty name", async ({ page, loggedInUser }) => {
    await addAssetViaUi(page, { value: "100", roi: "0" });

    const row = assetRows(page);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("asset-name")).toHaveText("");
    await expect(row.getByTestId("asset-value")).toHaveText("$100.00");
    await expect(row.getByTestId("asset-roi")).toHaveText("0%");
  });

  test("allows a negative return on investment", async ({
    page,
    request,
    loggedInUser,
  }) => {
    await addAssetViaUi(page, { name: "Stocks", value: "500", roi: "-12.5" });

    await expect(assetRows(page).getByTestId("asset-roi")).toHaveText("-12.5%");
    const token = await loginViaApi(request, loggedInUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const assets = await getAssetsViaApi(request, token, planId);
    expect(assets[0]).toMatchObject({ roi: -1250 });
  });

  test("total assets sums the rows and survives a reload", async ({
    page,
    loggedInUser,
  }) => {
    await expect(page.getByTestId("total-assets")).toHaveText(
      "Total assets: $0.00",
    );

    await addAssetViaUi(page, { name: "Savings", value: "1500.50", roi: "2" });
    await expect(page.getByTestId("total-assets")).toHaveText(
      "Total assets: $1,500.50",
    );
    await addAssetViaUi(page, { name: "Stocks", value: "250.25", roi: "8" });
    await expect(assetRows(page)).toHaveCount(2);
    await expect(page.getByTestId("total-assets")).toHaveText(
      "Total assets: $1,750.75",
    );

    await page.reload();

    await expect(assetRows(page)).toHaveCount(2);
    await expect(page.getByTestId("total-assets")).toHaveText(
      "Total assets: $1,750.75",
    );
  });

  test("cancel closes the form without creating an asset", async ({
    page,
    loggedInUser,
  }) => {
    await openCreateForm(page);
    await fillForm(page, { name: "Never Saved Inc", value: "999", roi: "10" });
    await page.getByRole("button", { name: "Cancel", exact: true }).click();

    await expect(valueInput(page)).toBeHidden();
    await expect(assetRows(page)).toHaveCount(0);
    await expect(page.getByText("Never Saved Inc")).toHaveCount(0);
    await expect(page.getByTestId("total-assets")).toHaveText(
      "Total assets: $0.00",
    );
  });

  const invalidInputs = [
    { name: "an empty value", value: "", roi: "5", field: valueInput },
    {
      name: "an empty return on investment",
      value: "100",
      roi: "",
      field: roiInput,
    },
    { name: "a negative value", value: "-100", roi: "5", field: valueInput },
    {
      name: "a return on investment below -100%",
      value: "100",
      roi: "-100.01",
      field: roiInput,
    },
  ];
  for (const invalid of invalidInputs) {
    test(`the form blocks ${invalid.name}`, async ({ page, loggedInUser }) => {
      await openCreateForm(page);
      await fillForm(page, {
        name: "Savings",
        value: invalid.value,
        roi: invalid.roi,
      });
      await submit(page);

      await expect(valueInput(page)).toBeVisible();
      await expect(assetRows(page)).toHaveCount(0);
      const isValid = await invalid
        .field(page)
        .evaluate((el) => (el as HTMLInputElement).validity.valid);
      expect(isValid).toBe(false);
    });
  }

  test("the server rejects invalid assets and accepts the boundaries", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);

    const invalid: ApiAsset[] = [
      { name: "x", value: -1, roi: 0 },
      { name: "x", value: 1.5, roi: 0 },
      { name: "x", value: Number.MAX_SAFE_INTEGER + 1, roi: 0 },
      { name: "x", value: 100, roi: 1.5 },
      { name: "x", value: 100, roi: -10001 },
      { name: "x", value: 100, roi: 2147483648 },
      { name: "a".repeat(256), value: 100, roi: 0 },
    ];
    for (const asset of invalid) {
      const res = await createAssetViaApi(request, token, planId, asset);
      expect(
        res.status(),
        `${asset.value} / ${asset.roi} / ${asset.name?.length} chars`,
      ).toBe(400);
    }
    expect(await getAssetsViaApi(request, token, planId)).toHaveLength(0);

    // The boundaries themselves are valid.
    const valid: ApiAsset[] = [
      { name: "", value: 0, roi: 0 },
      { name: "max", value: Number.MAX_SAFE_INTEGER, roi: 2147483647 },
      { name: "a".repeat(255), value: 100, roi: -10000 },
    ];
    for (const asset of valid) {
      const res = await createAssetViaApi(request, token, planId, asset);
      expect(
        res.status(),
        `${asset.value} / ${asset.roi} / ${asset.name?.length} chars`,
      ).toBe(200);
    }
    expect(await getAssetsViaApi(request, token, planId)).toHaveLength(3);
  });

  test("refuses a 21st asset", async ({ page, request, registeredUser }) => {
    const { token, planId } = await seedAssetsAndLogin(
      page,
      request,
      registeredUser,
      Array.from({ length: 20 }, (_, i) => ({
        name: `Seed ${i + 1}`,
        value: 10000,
        roi: 0,
      })),
    );

    await openCreateForm(page);
    await fillForm(page, { name: "One too many", value: "100", roi: "0" });
    await submit(page);

    await expect(page.getByText(/Asset limit of 20/)).toBeVisible();
    await expect(valueInput(page)).toBeVisible();
    await expect(assetRows(page)).toHaveCount(20);

    // The UI hides the real reason, so also check the server response.
    const res = await createAssetViaApi(request, token, planId, {
      value: 100,
      roi: 0,
    });
    expect(res.status()).toBe(400);
    expect(await res.text()).toContain("Asset limit of 20");
  });

  test("concurrent creates cannot exceed the 20 asset limit", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    for (let i = 0; i < 18; i++) {
      const res = await createAssetViaApi(request, token, planId, {
        value: 100,
        roi: 0,
      });
      expect(res.status()).toBe(200);
    }

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        createAssetViaApi(request, token, planId, { value: 100, roi: 0 }),
      ),
    );
    const statuses = responses.map((r) => r.status());

    expect(statuses.filter((s) => s === 200)).toHaveLength(2);
    expect(statuses.filter((s) => s === 400)).toHaveLength(3);
    expect(await getAssetsViaApi(request, token, planId)).toHaveLength(20);
  });

  test("another user cannot add an asset to my plan", async ({
    request,
    registeredUser,
  }) => {
    const ownerToken = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, ownerToken);

    const intruder = uniqueUser();
    await createUserViaApi(request, intruder);
    const intruderToken = await loginViaApi(request, intruder);

    const res = await createAssetViaApi(request, intruderToken, planId, {
      value: 100,
      roi: 0,
    });
    expect(res.status()).toBe(401);
    expect(await getAssetsViaApi(request, ownerToken, planId)).toHaveLength(0);
  });

  test("rejects an unauthenticated create", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);

    const res = await createAssetViaApi(request, undefined, planId, {
      value: 100,
      roi: 0,
    });
    expect(res.status()).toBe(401);
    expect(await getAssetsViaApi(request, token, planId)).toHaveLength(0);
  });
});

test.describe("dashboard net worth from created assets", () => {
  test("net worth and recommendations follow each new asset", async ({
    page,
    request,
    registeredUser,
  }) => {
    // 5000 at 20% tax = 4000 of income, so net worth under 12000 means
    // "build an emergency fund".
    await seedAssetsAndLogin(
      page,
      request,
      registeredUser,
      [],
      [{ amount: 500000, tax: 2000 }],
    );
    await expect(page.getByTestId("total-net-worth")).toHaveText(
      "Total net worth: $0.00",
    );

    await addAssetViaUi(page, { name: "Savings", value: "5000", roi: "2" });
    await expect(page.getByTestId("total-assets")).toHaveText(
      "Total assets: $5,000.00",
    );
    await expect(page.getByTestId("total-net-worth")).toHaveText(
      "Total net worth: $5,000.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Build an emergency fund",
    );

    await addAssetViaUi(page, { name: "House", value: "8000", roi: "4" });
    await expect(page.getByTestId("total-net-worth")).toHaveText(
      "Total net worth: $13,000.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Your net worth is healthy",
    );
  });
});
