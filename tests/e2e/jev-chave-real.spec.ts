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

const CHAVE = process.env.JEV_API_KEY ?? "";

test.use({ trace: "off" });

/** O JEV_API_BASE_URL que o SERVIDOR recebe — o do arquivo, não o do shell. */
function baseDoServidor(): string {
  const linha = fs
    .readFileSync(".env.e2e", "utf8")
    .split("\n")
    .find((l) => l.startsWith("JEV_API_BASE_URL="));
  return (linha ?? "JEV_API_BASE_URL=").slice("JEV_API_BASE_URL=".length).trim();
}

let orgId = "";

function apontaParaAApiReal(base: string): boolean {
  if (base === "") return true;
  try {
    return new URL(base).origin === "https://api.typesafe.ai";
  } catch {
    return false;
  }
}

test.describe("Jev — contra a API de verdade", () => {
  test.describe.configure({ timeout: 240_000 });

  test.skip(CHAVE === "", "exige JEV_API_KEY (chave paga da TypeSafe AI) no ambiente");

  test.beforeAll(() => {
    const base = baseDoServidor();
    // Falha alto em vez de pular: com a chave em mãos e o servidor apontado
    // para o dublê, um verde provaria o dublê, não a API.
    expect(
      apontaParaAApiReal(base),
      `o servidor sob teste aponta o Jev para ${base}. Deixe JEV_API_BASE_URL= vazio no .env.e2e ` +
        "e suba o servidor de novo (o cabeçalho desta spec tem a receita).",
    ).toBe(true);
  });

  test.afterAll(async () => {
    if (orgId) await limparOJev(orgId);
  });

  test("a chave real passa no teste, e a primeira mensagem é medida pela TypeSafe AI", async ({ page }) => {
    await loginComoAdmin(page, lerCreds());
    orgId = credsDoJev().orgId;
    await limparOJev(orgId);

    const criada = await page.request.post("/api/v1/ai/credentials", {
      data: { provider: "typesafe", label: "Jev E2E (chave real)", api_key: CHAVE },
    });
    expect(criada.ok(), `cadastrar a chave respondeu ${criada.status()}`).toBe(true);
    await esperarEstado(page, ["pronto"], 45_000);

    // O que outra spec deixou na fila seria medido junto com a nossa mensagem.
    await escoarAFila(page);
    await ligarOJev(page);
    const antes = await mensagensMedidas(page);

    // Mensagem calma de propósito: uma irritada abriria a passagem para humano,
    // e o aviso ao cliente sairia pelo WAHA de mentira do ambiente de teste.
    await mandarMensagemDoCliente(
      page,
      "Obrigado pela ajuda de ontem, o pedido chegou certinho.",
      String(Date.now()).slice(-6),
    );
    // `>=`, pelo mesmo motivo da spec do dublê: um evento que voltou à fila
    // depois do escoamento também é medido, e isso não é defeito do cartão.
    await expect(async () => {
      await drenar(page);
      expect(await mensagensMedidas(page)).toBeGreaterThanOrEqual(antes + 1);
    }).toPass({ timeout: 120_000, intervals: [3_000, 5_000] });

    await esperarMedicaoEmExecucoes(page, /typesafe\/jev-\d/);
  });
});
