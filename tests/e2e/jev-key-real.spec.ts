import * as fs from "node:fs";

import { expect, test } from "./helpers/test";

import {
  jevCredentials,
  drain,
  drainQueue,
  waitForState,
  waitForRunMeasurement,
  enableJev,
  resetJev,
  sendCustomerMessage,
  measuredMessages,
} from "./helpers/jev";
import { readCredentials, loginAsAdmin } from "./helpers/login-admin";

const KEY = process.env.JEV_API_KEY ?? "";

test.use({ trace: "off" });

function baseOfServer(): string {
  const row = fs
    .readFileSync(".env.e2e", "utf8")
    .split("\n")
    .find((l) => l.startsWith("JEV_API_BASE_URL="));
  return (row ?? "JEV_API_BASE_URL=").slice("JEV_API_BASE_URL=".length).trim();
}

let orgId = "";

function pointsToApiReal(base: string): boolean {
  if (base === "") return true;
  try {
    return new URL(base).origin === "https://api.typesafe.ai";
  } catch {
    return false;
  }
}

test.describe("Jev — against the real API", () => {
  test.describe.configure({ timeout: 240_000 });

  test.skip(KEY === "", "exige JEV_API_KEY (chave paga da TypeSafe AI) no ambiente");

  test.beforeAll(() => {
    const base = baseOfServer();
    expect(
      pointsToApiReal(base),
      `o servidor sob teste aponta o Jev para ${base}. Deixe JEV_API_BASE_URL= vazio no .env.e2e ` +
        "e suba o servidor de novo (o cabeçalho desta spec tem a receita).",
    ).toBe(true);
  });

  test.afterAll(async () => {
    if (orgId) await resetJev(orgId);
  });

  test("the real key passes the test, and the first message is measured by TypeSafe AI", async ({ page }) => {
    await loginAsAdmin(page, readCredentials());
    orgId = jevCredentials().orgId;
    await resetJev(orgId);

    const created = await page.request.post("/api/v1/ai/credentials", {
      data: { provider: "typesafe", label: "Jev E2E (chave real)", api_key: KEY },
    });
    expect(created.ok(), `cadastrar a chave respondeu ${created.status()}`).toBe(true);
    await waitForState(page, ["pronto"], 45_000);

    await drainQueue(page);
    await enableJev(page);
    const before = await measuredMessages(page);

    await sendCustomerMessage(
      page,
      "Obrigado pela ajuda de ontem, o pedido chegou certinho.",
      String(Date.now()).slice(-6),
    );
    await expect(async () => {
      await drain(page);
      expect(await measuredMessages(page)).toBeGreaterThanOrEqual(before + 1);
    }).toPass({ timeout: 120_000, intervals: [3_000, 5_000] });

    await waitForRunMeasurement(page, /typesafe\/jev-\d/);
  });
});
