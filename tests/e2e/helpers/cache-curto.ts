import { expect } from "@playwright/test";

import { TTL_CURTO_MS } from "../../../lib/auth/cache-curto";

export async function esperarEscritaDeFora(prova: () => Promise<void>): Promise<void> {
  await expect(prova).toPass({ timeout: TTL_CURTO_MS + 15_000, intervals: [1_000, 2_000, 5_000] });
}

export async function esperarCacheCurtoVencer(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, TTL_CURTO_MS + 1_000));
}
