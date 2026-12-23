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
  updateAssetViaApi,
  type ApiAsset,
} from "./fixtures";

// The server's HTTPException responses are plain text, so the client can't
// parse a message out of them and falls back to this generic one.
const UPDATE_ERROR = /issue updating your asset/;

const editForm = (page: Page) => page.getByTestId("asset-edit-form");
const nameInput = (page: Page) =>
  page.getByLabel("Edit asset name", { exact: true });
const valueInput = (page: Page) =>
  page.getByLabel("Edit asset value", { exact: true });
const roiInput = (page: Page) =>
  page.getByLabel("Edit asset return on investment percent", { exact: true });
const assetRows = (page: Page) => page.getByTestId("asset-item");
// While a row is being edited it is replaced by the edit form, so rows are
// looked up by their content rather than by index.
const rowFor = (page: Page, name: string) =>
  assetRows(page).filter({ hasText: name });

type AssetEdit = { name?: string; value?: string; roi?: string };

const SAVINGS: ApiAsset = {
  name: "Savings",
  value: 123456, // $1,234.56
  roi: 1250, // 12.5%
};

async function openEditForm(page: Page, row: ReturnType<typeof rowFor>) {
  await row.getByRole("button", { name: "Edit asset", exact: true }).click();
  await expect(editForm(page)).toBeVisible();
}

async function fillEditForm(page: Page, edit: AssetEdit) {
  if (edit.name !== undefined) await nameInput(page).fill(edit.name);
  if (edit.value !== undefined) await valueInput(page).fill(edit.value);
  if (edit.roi !== undefined) await roiInput(page).fill(edit.roi);
}

async function saveEdit(page: Page) {
  await page.getByRole("button", { name: "Save asset", exact: true }).click();
}

async function cancelEdit(page: Page) {
  await page
    .getByRole("button", { name: "Cancel editing asset", exact: true })
    .click();
}

test.describe("edit asset", () => {
  test("the edit form is prefilled with the current values", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedAssetsAndLogin(page, request, registeredUser, [SAVINGS]);
    await openEditForm(page, rowFor(page, "Savings"));

    await expect(nameInput(page)).toHaveValue("Savings");
    await expect(valueInput(page)).toHaveValue("1234.56");
    await expect(roiInput(page)).toHaveValue("12.5");
    await expect(assetRows(page)).toHaveCount(0);
  });

  test("updates every field and shows the new values", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedAssetsAndLogin(
      page,
      request,
      registeredUser,
      [SAVINGS],
    );
    await openEditForm(page, rowFor(page, "Savings"));
    await fillEditForm(page, {
      name: "Brokerage",
      value: "2000.75",
      roi: "7.25",
    });
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    const row = assetRows(page);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("asset-name")).toHaveText("Brokerage");
    await expect(row.getByTestId("asset-value")).toHaveText("$2,000.75");
    await expect(row.getByTestId("asset-roi")).toHaveText("7.25%");

    // The UI shows dollars and percent; the DB stores cents and hundredths.
    const assets = await getAssetsViaApi(request, token, planId);
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      name: "Brokerage",
      value: 200075,
      roi: 725,
    });
  });

  test("changing one field leaves the others alone", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedAssetsAndLogin(
      page,
      request,
      registeredUser,
      [SAVINGS],
    );
    await openEditForm(page, rowFor(page, "Savings"));
    await fillEditForm(page, { name: "Emergency savings" });
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    const row = assetRows(page);
    await expect(row.getByTestId("asset-name")).toHaveText("Emergency savings");
    await expect(row.getByTestId("asset-value")).toHaveText("$1,234.56");
    await expect(row.getByTestId("asset-roi")).toHaveText("12.5%");

    const assets = await getAssetsViaApi(request, token, planId);
    expect(assets[0]).toMatchObject({
      name: "Emergency savings",
      value: 123456,
      roi: 1250,
    });
  });

  test("allows clearing the name and a negative return on investment", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedAssetsAndLogin(
      page,
      request,
      registeredUser,
      [SAVINGS],
    );
    await openEditForm(page, rowFor(page, "Savings"));
    await fillEditForm(page, { name: "", roi: "-3.5" });
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    const row = assetRows(page);
    await expect(row.getByTestId("asset-name")).toHaveText("");
    await expect(row.getByTestId("asset-roi")).toHaveText("-3.5%");

    const assets = await getAssetsViaApi(request, token, planId);
    expect(assets[0]).toMatchObject({ name: "", roi: -350 });
  });

  test("totals and net worth update after an edit and survive a reload", async ({
    page,
    request,
    registeredUser,
  }) => {
    // 4000 of income after tax, so net worth under 12000 is "emergency fund".
    await seedAssetsAndLogin(
      page,
      request,
      registeredUser,
      [{ name: "Savings", value: 500000, roi: 200 }],
      [{ amount: 500000, tax: 2000 }],
    );
    await expect(page.getByTestId("total-net-worth")).toHaveText(
      "Total net worth: $5,000.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Build an emergency fund",
    );

    await openEditForm(page, rowFor(page, "Savings"));
    await fillEditForm(page, { value: "20000" });
    await saveEdit(page);

    await expect(page.getByTestId("total-assets")).toHaveText(
      "Total assets: $20,000.00",
    );
    await expect(page.getByTestId("total-net-worth")).toHaveText(
      "Total net worth: $20,000.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Your net worth is healthy",
    );

    await page.reload();

    await expect(assetRows(page)).toHaveCount(1);
    await expect(page.getByTestId("total-assets")).toHaveText(
      "Total assets: $20,000.00",
    );
  });

  test("editing one asset does not touch the others", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedAssetsAndLogin(page, request, registeredUser, [
      { name: "Alpha", value: 100000, roi: 1000 },
      { name: "Beta", value: 200000, roi: 0 },
    ]);
    await expect(page.getByTestId("total-assets")).toHaveText(
      "Total assets: $3,000.00",
    );

    await openEditForm(page, rowFor(page, "Alpha"));
    await fillEditForm(page, { value: "2000", roi: "0" });
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    await expect(assetRows(page)).toHaveCount(2);
    const alpha = rowFor(page, "Alpha");
    await expect(alpha.getByTestId("asset-value")).toHaveText("$2,000.00");
    await expect(alpha.getByTestId("asset-roi")).toHaveText("0%");
    const beta = rowFor(page, "Beta");
    await expect(beta.getByTestId("asset-value")).toHaveText("$2,000.00");
    await expect(beta.getByTestId("asset-roi")).toHaveText("0%");
    await expect(page.getByTestId("total-assets")).toHaveText(
      "Total assets: $4,000.00",
    );
  });

  test("cancel discards the changes and reopening shows the saved values", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedAssetsAndLogin(
      page,
      request,
      registeredUser,
      [SAVINGS],
    );
    await openEditForm(page, rowFor(page, "Savings"));
    await fillEditForm(page, {
      name: "Never Saved Inc",
      value: "999",
      roi: "10",
    });
    await cancelEdit(page);

    await expect(editForm(page)).toBeHidden();
    await expect(page.getByText("Never Saved Inc")).toHaveCount(0);
    const row = rowFor(page, "Savings");
    await expect(row.getByTestId("asset-value")).toHaveText("$1,234.56");
    await expect(row.getByTestId("asset-roi")).toHaveText("12.5%");

    await openEditForm(page, row);
    await expect(nameInput(page)).toHaveValue("Savings");
    await expect(valueInput(page)).toHaveValue("1234.56");
    await expect(roiInput(page)).toHaveValue("12.5");

    const assets = await getAssetsViaApi(request, token, planId);
    expect(assets[0]).toMatchObject({
      name: "Savings",
      value: 123456,
      roi: 1250,
    });
  });

  const invalidEdits = [
    { name: "a negative value", edit: { value: "-100" }, field: valueInput },
    { name: "an empty value", edit: { value: "" }, field: valueInput },
    {
      name: "a return on investment below -100%",
      edit: { roi: "-100.01" },
      field: roiInput,
    },
    {
      name: "an empty return on investment",
      edit: { roi: "" },
      field: roiInput,
    },
  ];
  for (const invalid of invalidEdits) {
    test(`the edit form blocks ${invalid.name}`, async ({
      page,
      request,
      registeredUser,
    }) => {
      const { token, planId } = await seedAssetsAndLogin(
        page,
        request,
        registeredUser,
        [SAVINGS],
      );
      await openEditForm(page, rowFor(page, "Savings"));
      await fillEditForm(page, invalid.edit);
      await saveEdit(page);

      await expect(editForm(page)).toBeVisible();
      const isValid = await invalid
        .field(page)
        .evaluate((el) => (el as HTMLInputElement).validity.valid);
      expect(isValid).toBe(false);

      const assets = await getAssetsViaApi(request, token, planId);
      expect(assets[0]).toMatchObject({ value: 123456, roi: 1250 });
    });
  }

  test("shows an error, keeps the form open and can retry when saving fails", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedAssetsAndLogin(page, request, registeredUser, [SAVINGS]);
    await page.route("**/api/v0/assets/update", (route) =>
      route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "Internal Server Error",
      }),
    );
    await openEditForm(page, rowFor(page, "Savings"));
    await fillEditForm(page, { name: "Changed Inc" });
    await saveEdit(page);

    await expect(page.getByText(UPDATE_ERROR)).toBeVisible();
    await expect(editForm(page)).toBeVisible();
    await expect(nameInput(page)).toHaveValue("Changed Inc");

    await page.unroute("**/api/v0/assets/update");
    await saveEdit(page);

    await expect(editForm(page)).toBeHidden();
    await expect(rowFor(page, "Changed Inc")).toHaveCount(1);
    await expect(page.getByText(UPDATE_ERROR)).toHaveCount(0);
  });
});

test.describe("update asset API", () => {
  test("the server rejects invalid updates and accepts the boundaries", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const created = await createAssetViaApi(request, token, planId, SAVINGS);
    expect(created.status()).toBe(200);
    const assetId = (await created.json()).asset.assetId as number;

    const invalid: Partial<ApiAsset>[] = [
      { value: -1 },
      { value: 1.5 },
      { value: Number.MAX_SAFE_INTEGER + 1 },
      { roi: 1.5 },
      { roi: -10001 },
      { roi: 2147483648 },
      { name: "a".repeat(256) },
      {}, // nothing to update
    ];
    for (const change of invalid) {
      const res = await updateAssetViaApi(request, token, {
        assetId,
        ...change,
      });
      expect(res.status(), JSON.stringify(change).slice(0, 80)).toBe(400);
    }
    for (const badId of [1.5, 0, -1, 1e12]) {
      const res = await updateAssetViaApi(request, token, {
        assetId: badId,
        value: 100,
      });
      expect(res.status(), String(badId)).toBe(400);
    }

    const unchanged = await getAssetsViaApi(request, token, planId);
    expect(unchanged).toHaveLength(1);
    expect(unchanged[0]).toMatchObject({
      name: "Savings",
      value: 123456,
      roi: 1250,
    });

    // The boundaries themselves are valid.
    const valid: Partial<ApiAsset>[] = [
      { value: 0, roi: 0 },
      { value: Number.MAX_SAFE_INTEGER, roi: 2147483647 },
      { value: 100, roi: -10000, name: "a".repeat(255) },
    ];
    for (const change of valid) {
      const res = await updateAssetViaApi(request, token, {
        assetId,
        ...change,
      });
      expect(res.status(), JSON.stringify(change).slice(0, 80)).toBe(200);
    }
    const updated = await getAssetsViaApi(request, token, planId);
    expect(updated[0]).toMatchObject({ value: 100, roi: -10000 });
    expect(updated[0]!.name).toHaveLength(255);
  });

  test("an unknown asset id is unauthorized", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const res = await updateAssetViaApi(request, token, {
      assetId: 999999999,
      value: 1,
    });
    expect(res.status()).toBe(401);
  });

  test("another user cannot update my asset", async ({
    request,
    registeredUser,
  }) => {
    const ownerToken = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, ownerToken);
    const created = await createAssetViaApi(
      request,
      ownerToken,
      planId,
      SAVINGS,
    );
    expect(created.status()).toBe(200);
    const assetId = (await created.json()).asset.assetId as number;

    const intruder = uniqueUser();
    await createUserViaApi(request, intruder);
    const intruderToken = await loginViaApi(request, intruder);

    const res = await updateAssetViaApi(request, intruderToken, {
      assetId,
      name: "Hijacked",
      value: 1,
    });
    expect(res.status()).toBe(401);

    const assets = await getAssetsViaApi(request, ownerToken, planId);
    expect(assets[0]).toMatchObject({ name: "Savings", value: 123456 });
  });

  test("rejects an unauthenticated update", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const created = await createAssetViaApi(request, token, planId, SAVINGS);
    expect(created.status()).toBe(200);
    const assetId = (await created.json()).asset.assetId as number;

    const res = await updateAssetViaApi(request, undefined, {
      assetId,
      value: 1,
    });
    expect(res.status()).toBe(401);

    const assets = await getAssetsViaApi(request, token, planId);
    expect(assets[0]).toMatchObject({ value: 123456 });
  });
});
