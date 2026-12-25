import type { Page } from "@playwright/test";
import {
  test,
  expect,
  createLiabilityViaApi,
  createUserViaApi,
  deleteLiabilityViaApi,
  getFirstPlanIdViaApi,
  getLiabilitiesViaApi,
  loginViaApi,
  seedLiabilitiesAndLogin,
  uniqueUser,
  type ApiLiability,
} from "./fixtures";

// The server's HTTPException responses are plain text, so the client can't
// parse a message out of them and falls back to this generic one.
const DELETE_ERROR = /issue deleting your liability/;

const liabilityRows = (page: Page) => page.getByTestId("liability-item");
const rowFor = (page: Page, name: string) =>
  liabilityRows(page).filter({ hasText: name });
const deleteButton = (row: ReturnType<typeof rowFor>) =>
  row.getByRole("button", { name: "Delete liability", exact: true });

const LOAN: ApiLiability = {
  name: "Loan",
  amount: 123456, // $1,234.56
  interest: 125, // 1.25%
};

async function createLiabilityAndGetId(
  request: Parameters<typeof createLiabilityViaApi>[0],
  token: string,
  planId: number,
) {
  const res = await createLiabilityViaApi(request, token, planId, LOAN);
  expect(res.status()).toBe(200);
  return (await res.json()).liability.liabilityId as number;
}

test.describe("delete liability", () => {
  test("deleting one liability leaves the others alone", async ({
    page,
    request,
    registeredUser,
  }) => {
    const { token, planId } = await seedLiabilitiesAndLogin(
      page,
      request,
      registeredUser,
      [
        { name: "Alpha", amount: 100000, interest: 100 },
        { name: "Beta", amount: 200000, interest: 0 },
        { name: "Gamma", amount: 50000, interest: 250 },
      ],
    );
    const total = page.getByTestId("total-liabilities");
    await expect(total).toHaveText("Total liabilities: $3,500.00");

    await deleteButton(rowFor(page, "Beta")).click();

    await expect(liabilityRows(page)).toHaveCount(2);
    await expect(rowFor(page, "Beta")).toHaveCount(0);
    await expect(total).toHaveText("Total liabilities: $1,500.00");

    const liabilities = await getLiabilitiesViaApi(request, token, planId);
    expect(liabilities.map((l) => l.name).sort()).toEqual(["Alpha", "Gamma"]);
  });

  test("totals and net worth update after a delete and survive a reload", async ({
    page,
    request,
    registeredUser,
  }) => {
    await seedLiabilitiesAndLogin(page, request, registeredUser, [LOAN]);
    const netWorth = page.getByTestId("total-net-worth");
    await expect(netWorth).toHaveText("Total net worth: -$1,234.56");

    await deleteButton(rowFor(page, "Loan")).click();

    await expect(liabilityRows(page)).toHaveCount(0);
    await expect(netWorth).toHaveText("Total net worth: $0.00");

    await page.reload();

    await expect(netWorth).toHaveText("Total net worth: $0.00");
    await expect(liabilityRows(page)).toHaveCount(0);
  });

  test("deleting a liability frees a slot under the 20 liability limit", async ({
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
    const blocked = await createLiabilityViaApi(request, token, planId, LOAN);
    expect(blocked.status()).toBe(400);

    await deleteButton(rowFor(page, "Seed 20")).click();
    await expect(liabilityRows(page)).toHaveCount(19);

    const allowed = await createLiabilityViaApi(request, token, planId, LOAN);
    expect(allowed.status()).toBe(200);
  });

  test("shows an error, keeps the row and can retry when deleting fails", async ({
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
    await page.route("**/api/v0/liabilities/delete", (route) =>
      route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "Internal Server Error",
      }),
    );
    await deleteButton(rowFor(page, "Loan")).click();

    await expect(page.getByText(DELETE_ERROR)).toBeVisible();
    await expect(liabilityRows(page)).toHaveCount(1);

    await page.unroute("**/api/v0/liabilities/delete");
    await deleteButton(rowFor(page, "Loan")).click();

    await expect(liabilityRows(page)).toHaveCount(0);
    await expect(page.getByText(DELETE_ERROR)).toHaveCount(0);
    expect(await getLiabilitiesViaApi(request, token, planId)).toHaveLength(0);
  });
});

test.describe("delete liability API", () => {
  test("deletes the liability, returns it, and a second delete is unauthorized", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, token);
    const liabilityId = await createLiabilityAndGetId(request, token, planId);

    const res = await deleteLiabilityViaApi(request, token, liabilityId);
    expect(res.status()).toBe(200);
    expect((await res.json()).liability).toMatchObject({
      liabilityId,
      ...LOAN,
    });
    expect(await getLiabilitiesViaApi(request, token, planId)).toHaveLength(0);

    const again = await deleteLiabilityViaApi(request, token, liabilityId);
    expect(again.status()).toBe(401);
  });

  test("the server rejects invalid liability ids", async ({
    request,
    registeredUser,
  }) => {
    const token = await loginViaApi(request, registeredUser);
    const invalidIds: unknown[] = [1.5, "abc", undefined, null, 0, -1, 1e12];
    for (const liabilityId of invalidIds) {
      const res = await deleteLiabilityViaApi(request, token, liabilityId);
      expect(res.status(), String(liabilityId)).toBe(400);
    }
  });

  test("another user or no user cannot delete my liability", async ({
    request,
    registeredUser,
  }) => {
    const ownerToken = await loginViaApi(request, registeredUser);
    const planId = await getFirstPlanIdViaApi(request, ownerToken);
    const liabilityId = await createLiabilityAndGetId(
      request,
      ownerToken,
      planId,
    );

    const intruder = uniqueUser();
    await createUserViaApi(request, intruder);
    const intruderToken = await loginViaApi(request, intruder);

    for (const token of [intruderToken, undefined]) {
      const res = await deleteLiabilityViaApi(request, token, liabilityId);
      expect(res.status()).toBe(401);
    }
    expect(
      await getLiabilitiesViaApi(request, ownerToken, planId),
    ).toHaveLength(1);
  });
});
