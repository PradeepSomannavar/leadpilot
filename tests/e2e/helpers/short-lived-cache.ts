import { expect } from "@playwright/test";

import { SHORT_TTL_MS } from "../../../lib/auth/short-lived-cache";

export async function waitForExternalWrite(prova: () => Promise<void>): Promise<void> {
  await expect(prova).toPass({ timeout: SHORT_TTL_MS + 15_000, intervals: [1_000, 2_000, 5_000] });
}

export async function waitForShortCacheExpiry(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, SHORT_TTL_MS + 1_000));
}
