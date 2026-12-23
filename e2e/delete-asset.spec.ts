import type { Page } from "@playwright/test";
import {
  test,
  expect,
  createAssetViaApi,
  createUserViaApi,
  deleteAssetViaApi,
  getAssetsViaApi,
  getFirstPlanIdViaApi,
  loginViaApi,
  seedAssetsAndLogin,
  uniqueUser,
  type ApiAsset,
} from "./fixtures";

// The server's HTTPException responses are plain text, so the client can't
// parse a message out of them and falls back to this generic one.
const DELETE_ERROR = /issue deleting your asset/;

const assetRows = (page: Page) => page.getByTestId("asset-item");
const rowFor = (page: Page, name: string) =>
  assetRows(page).filter({ hasText: name });
const deleteButton = (row: ReturnType<typeof rowFor>) =>
  row.getByRole("button", { name: "Delete asset", exact: true });

const SAVINGS: ApiAsset = {
  name: "Savings",
  value: 123456, // $1,234.56
  roi: 1250, // 12.5%
};

async function createAssetAndGetId(
  request: Parameters<typeof createAssetViaApi>[0],
  token: string,
  planId: number,
  asset: ApiAsset = SAVINGS,
) {
  const res = await createAssetViaApi(request, token, planId, asset);
  expect(res.status()).toBe(200);
  return (await res.json()).asset.assetId as number;
}

test.describe("delete asset", () => {
  test("deletes an asset from the list and the database", async ({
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
    await deleteButton(rowFor(page, "Savings")).click();

    await expect(assetRows(page)).toHaveCount(0);
    await expect(page.getByText("Savings", { exact: true })).toHaveCount(0);
    expect(await getAssetsViaApi(request, token, planId)).toHaveLength(0);
  });

  test("deleting one asset leaves the others alone", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedAssetsAndLogin(
      page,
      request,
      registeredUser,
      [
        { name: "Alpha", value: 100000, roi: 1000 },
        { name: "Beta", value: 200000, roi: 0 },
        { name: "Gamma", value: 50000, roi: -500 },
      ],
    );
    await expect(page.getByTestId("total-assets")).toHaveText(
      "Total assets: $3,500.00",
    );

    await deleteButton(rowFor(page, "Beta")).click();

    await expect(assetRows(page)).toHaveCount(2);
    await expect(rowFor(page, "Beta")).toHaveCount(0);
    const alpha = rowFor(page, "Alpha");
    await expect(alpha.getByTestId("asset-value")).toHaveText("$1,000.00");
    await expect(alpha.getByTestId("asset-roi")).toHaveText("10%");
    const gamma = rowFor(page, "Gamma");
    await expect(gamma.getByTestId("asset-value")).toHaveText("$500.00");
    await expect(gamma.getByTestId("asset-roi")).toHaveText("-5%");
    await expect(page.getByTestId("total-assets")).toHaveText(
      "Total assets: $1,500.00",
    );

    const assets = await getAssetsViaApi(request, token, planId);
    expect(assets.map((a) => a.name).sort()).toEqual(["Alpha", "Gamma"]);
  });

  test("totals and net worth update after a delete and survive a reload", async ({
    page,
    request,
    registeredUser,
  }) => {
    // 4000 of income after tax, so 20000 of assets is a healthy net worth.
    await seedAssetsAndLogin(
      page,
      request,
      registeredUser,
      [{ name: "Savings", value: 2000000, roi: 200 }],
      [{ amount: 500000, tax: 2000 }],
    );
    await expect(page.getByTestId("total-net-worth")).toHaveText(
      "Total net worth: $20,000.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Your net worth is healthy",
    );

    await deleteButton(rowFor(page, "Savings")).click();

    await expect(assetRows(page)).toHaveCount(0);
    await expect(page.getByTestId("total-assets")).toHaveText(
      "Total assets: $0.00",
    );
    await expect(page.getByTestId("total-net-worth")).toHaveText(
      "Total net worth: $0.00",
    );
    await expect(page.getByTestId("recommendations")).toContainText(
      "Build an emergency fund",
    );

    await page.reload();

    await expect(assetRows(page)).toHaveCount(0);
    await expect(page.getByTestId("total-net-worth")).toHaveText(
      "Total net worth: $0.00",
    );
  });

  test("deleting an asset frees a slot under the 20 asset limit", async ({
    page,
    request,
    registeredUser,
  }) => {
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
    const blocked = await createAssetViaApi(request, token, planId, SAVINGS);
    expect(blocked.status()).toBe(400);

    await deleteButton(rowFor(page, "Seed 20")).click();
    await expect(assetRows(page)).toHaveCount(19);

    const allowed = await createAssetViaApi(request, token, planId, SAVINGS);
    expect(allowed.status()).toBe(200);
    expect(await getAssetsViaApi(request, token, planId)).toHaveLength(20);
  });

  test("shows an error, keeps the row and can retry when deleting fails", async ({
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
    await page.route("**/api/v0/assets/delete", (route) =>
      route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "Internal Server Error",
      }),
    );
    await deleteButton(rowFor(page, "Savings")).click();

    await expect(page.getByText(DELETE_ERROR)).toBeVisible();
    await expect(assetRows(page)).toHaveCount(1);
    expect(await getAssetsViaApi(request, token, planId)).toHaveLength(1);

    await page.unroute("**/api/v0/assets/delete");
    await deleteButton(rowFor(page, "Savings")).click();

    await expect(assetRows(page)).toHaveCount(0);
    await expect(page.getByText(DELETE_ERROR)).toHaveCount(0);
    expect(await getAssetsViaApi(request, token, planId)).toHaveLength(0);
  });
});

test.describe("delete asset API", () => {
  test("deletes the asset, returns it, and a second delete is unauthorized", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const assetId = await createAssetAndGetId(request, token, planId);

    const res = await deleteAssetViaApi(request, token, assetId);
    expect(res.status()).toBe(200);
    expect((await res.json()).asset).toMatchObject({
      assetId,
      name: "Savings",
      value: 123456,
      roi: 1250,
    });
    expect(await getAssetsViaApi(request, token, planId)).toHaveLength(0);

    // The asset no longer exists, so ownership can't be established.
    const again = await deleteAssetViaApi(request, token, assetId);
    expect(again.status()).toBe(401);
  });

  test("the server rejects invalid asset ids", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    await createAssetAndGetId(request, token, planId);

    const invalidIds: unknown[] = [1.5, "abc", undefined, null, 0, -1, 1e12];
    for (const assetId of invalidIds) {
      const res = await deleteAssetViaApi(request, token, assetId);
      expect(res.status(), String(assetId)).toBe(400);
    }
    expect(await getAssetsViaApi(request, token, planId)).toHaveLength(1);
  });

  test("an unknown asset id is unauthorized", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const res = await deleteAssetViaApi(request, token, 999999999);
    expect(res.status()).toBe(401);
  });

  test("another user cannot delete my asset", async ({
    request,
    registeredUser,
  }) => {
    const ownerToken = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, ownerToken);
    const assetId = await createAssetAndGetId(request, ownerToken, planId);

    const intruder = uniqueUser();
    await createUserViaApi(request, intruder);
    const intruderToken = await loginViaApi(request, intruder);

    const res = await deleteAssetViaApi(request, intruderToken, assetId);
    expect(res.status()).toBe(401);
    expect(await getAssetsViaApi(request, ownerToken, planId)).toHaveLength(1);
  });

  test("rejects an unauthenticated delete", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const assetId = await createAssetAndGetId(request, token, planId);

    const res = await deleteAssetViaApi(request, undefined, assetId);
    expect(res.status()).toBe(401);
    expect(await getAssetsViaApi(request, token, planId)).toHaveLength(1);
  });
});
