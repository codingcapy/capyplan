import type { Page } from "@playwright/test";
import {
  test,
  expect,
  createPlanViaApi,
  loginViaApi,
  loginViaUi,
  uniquePlanTitle,
} from "./fixtures";

// The server's HTTPException responses are plain text, so the client can't
// parse a message out of them and falls back to this generic one.
const CREATE_ERROR = /issue creating your plan/;

const titleInput = (page: Page) => page.getByLabel("Financial plan name");

async function openCreatePlanModal(page: Page) {
  await page.getByTestId("current-plan").click();
  await page.getByText("+ create new plan").click();
  await expect(titleInput(page)).toBeVisible();
}

async function submitPlan(page: Page, title: string) {
  await titleInput(page).fill(title);
  await page.getByRole("button", { name: "CREATE", exact: true }).click();
}

async function openPlanList(page: Page) {
  await page.getByTestId("current-plan").click();
  await expect(page.getByTestId("plan-list")).toBeVisible();
}

test.describe("create plan", () => {
  test("creates a plan and makes it the current plan", async ({
    page,
    loggedInUser,
  }) => {
    const title = uniquePlanTitle();
    await openCreatePlanModal(page);
    await submitPlan(page, title);

    await expect(titleInput(page)).toBeHidden();
    await expect(page.getByTestId("current-plan")).toHaveText(title);
    await expect(page.getByTestId("plan-title")).toHaveText(title);
  });

  test("new plan is listed next to the original and survives a reload", async ({
    page,
    loggedInUser,
  }) => {
    const original = `${loggedInUser.username}'s plan`;
    const title = uniquePlanTitle();
    await openCreatePlanModal(page);
    await submitPlan(page, title);
    await expect(page.getByTestId("current-plan")).toHaveText(title);

    await page.reload();

    await expect(page.getByTestId("current-plan")).toHaveText(title);
    await openPlanList(page);
    const list = page.getByTestId("plan-list");
    await expect(list.getByText(title, { exact: true })).toBeVisible();
    await expect(list.getByText(original, { exact: true })).toBeVisible();
  });

  test("can switch back to the original plan", async ({
    page,
    loggedInUser,
  }) => {
    const original = `${loggedInUser.username}'s plan`;
    const title = uniquePlanTitle();
    await openCreatePlanModal(page);
    await submitPlan(page, title);
    await expect(page.getByTestId("current-plan")).toHaveText(title);

    await openPlanList(page);
    await page
      .getByTestId("plan-list")
      .getByText(original, { exact: true })
      .click();

    await expect(page.getByTestId("current-plan")).toHaveText(original);
    await expect(page.getByTestId("plan-title")).toHaveText(original);
  });

  test("cancel closes the modal without creating a plan", async ({
    page,
    loggedInUser,
  }) => {
    const original = `${loggedInUser.username}'s plan`;
    const title = uniquePlanTitle();
    await openCreatePlanModal(page);
    await titleInput(page).fill(title);
    await page.getByText("CANCEL", { exact: true }).click();

    await expect(titleInput(page)).toBeHidden();
    await expect(page.getByTestId("current-plan")).toHaveText(original);
    await openPlanList(page);
    await expect(
      page.getByTestId("plan-list").getByText(title, { exact: true }),
    ).toHaveCount(0);
  });

  test("an empty title is blocked by the form", async ({
    page,
    loggedInUser,
  }) => {
    await openCreatePlanModal(page);
    await page.getByRole("button", { name: "CREATE", exact: true }).click();

    await expect(titleInput(page)).toBeVisible();
    await expect(page.getByTestId("current-plan")).toHaveText(
      `${loggedInUser.username}'s plan`,
    );
  });

  test("rejects a title longer than 80 characters", async ({
    page,
    loggedInUser,
  }) => {
    await openCreatePlanModal(page);
    await submitPlan(page, "a".repeat(81));

    await expect(page.getByText(CREATE_ERROR)).toBeVisible();
    await expect(titleInput(page)).toBeVisible();
    await expect(page.getByTestId("current-plan")).toHaveText(
      `${loggedInUser.username}'s plan`,
    );
  });

  test("refuses a 21st plan", async ({ page, request, registeredUser }) => {
    // Signup already created plan #1; seed 19 more through the API.
    const token = await loginViaApi(request, registeredUser);
    for (let i = 1; i <= 19; i++) {
      const res = await createPlanViaApi(request, token, `Seed plan ${i}`);
      expect(res.status()).toBe(200);
    }

    await loginViaUi(page, registeredUser);
    await expect(page.getByTestId("current-plan")).toHaveText("Seed plan 19");

    const title = uniquePlanTitle();
    await openCreatePlanModal(page);
    await submitPlan(page, title);
    await expect(page.getByText(CREATE_ERROR)).toBeVisible();

    // The UI hides the real reason, so also check the server response.
    const res = await createPlanViaApi(request, token, title);
    expect(res.status()).toBe(400);
    expect(await res.text()).toContain("Plan limit of 20");
  });
});
