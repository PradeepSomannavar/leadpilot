import * as fs from "node:fs";
import * as path from "node:path";

import { test as setup } from "@playwright/test";

import { loginAdmin } from "./_login";

export const ESTADO_ADMIN = path.join(process.cwd(), ".auth", "journeys-admin.json");

setup("autentica o admin uma vez para as jornadas", async ({ page }) => {
  fs.mkdirSync(path.dirname(ESTADO_ADMIN), { recursive: true });
  await loginAdmin(page);
  await page.context().storageState({ path: ESTADO_ADMIN });
});
