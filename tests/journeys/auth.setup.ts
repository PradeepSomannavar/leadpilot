import * as fs from "node:fs";
import * as path from "node:path";

import { test as setup } from "@playwright/test";

import { loginAdmin } from "./_login";

export const ADMIN_STATE = path.join(process.cwd(), ".auth", "journeys-admin.json");

setup("autentica o admin uma vez para as jornadas", async ({ page }) => {
  fs.mkdirSync(path.dirname(ADMIN_STATE), { recursive: true });
  await loginAdmin(page);
  await page.context().storageState({ path: ADMIN_STATE });
});
