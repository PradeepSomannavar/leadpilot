import * as fs from "node:fs";

import { expect, test } from "./helpers/test";

import {
  credsDoJev,
  drenar,
  escoarAFila,
  esperarEstado,
  esperarMedicaoEmExecucoes,
  ligarOJev,
  limparOJev,
  mandarMensagemDoCliente,
  mensagensMedidas,
} from "./helpers/jev";
import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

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
    if (orgId) await limparOJev(orgId);
  });

  test("the real key passes the test, and the first message is measured by TypeSafe AI", async ({ page }) => {
    await loginComoAdmin(page, lerCreds());
    orgId = credsDoJev().orgId;
    await limparOJev(orgId);

    const created = await page.request.post("/api/v1/ai/credentials", {
      data: { provider: "typesafe", label: "Jev E2E (chave real)", api_key: KEY },
    });
    expect(created.ok(), `cadastrar a chave respondeu ${created.status()}`).toBe(true);
    await esperarEstado(page, ["pronto"], 45_000);

    await escoarAFila(page);
    await ligarOJev(page);
    const before = await mensagensMedidas(page);

    await mandarMensagemDoCliente(
      page,
      "Obrigado pela ajuda de ontem, o pedido chegou certinho.",
      String(Date.now()).slice(-6),
    );
    await expect(async () => {
      await drenar(page);
      expect(await mensagensMedidas(page)).toBeGreaterThanOrEqual(before + 1);
    }).toPass({ timeout: 120_000, intervals: [3_000, 5_000] });

    await esperarMedicaoEmExecucoes(page, /typesafe\/jev-\d/);
  });
});
