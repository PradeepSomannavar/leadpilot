import { loginAsAdmin, loginAsOwner, readCredentials } from "./helpers/login-admin";
import { expect, test } from "./helpers/test";

test("the installation owner sees manual instructions and old update requests are retired", async ({ page }) => {
  await loginAsOwner(page, readCredentials());
  await page.goto("/app/settings/atualizacao");

  await expect(page.getByRole("heading", { name: "Manual Docker updates" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Read the deployment instructions" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Go back to the previous version" })).toHaveCount(0);

  const response = await page.request.post("/api/v1/system/update", { data: {} });
  expect(response.status()).toBe(410);
});

test("organization administrators cannot open the owner's deployment screen", async ({ page }) => {
  await loginAsAdmin(page, readCredentials());
  await page.goto("/app/settings/atualizacao");

  await expect(page.getByRole("heading", { name: "Manual Docker updates" })).toHaveCount(0);
  const response = await page.request.post("/api/v1/system/update", { data: {} });
  expect(response.status()).toBe(403);
});
