import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { loginComoAdmin, lerCreds, type CredsE2E } from "./helpers/login-admin";

const EVIDENCIA = path.join(process.cwd(), "evidence", "motivo-do-publicar-951");

/** Os oito motivos de `bloqueioDePublicacao`, como a tela escreve cada um. */
const MOTIVOS_DE_BLOQUEIO =
  /sem rascunho para publicar|resolva os erros do formulário|salve o rascunho antes de publicar|esta instalação não tem chave de|escolha a chave de acesso|credencial \w+|escolha por qual número de whatsapp|número whatsapp não está conectado/i;

let creds: CredsE2E = lerCreds();

test.use({ locale: "pt-BR" });

test.describe.configure({ timeout: 240_000 });

test.beforeEach(async ({ page }) => {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  creds = await loginComoAdmin(page, creds);
});

async function criarAgenteBloqueado(page: Page): Promise<string> {
  const criado = await page.request.post("/api/v1/ai/agents", {
    data: {
      name: `E2E Motivo do Publicar ${Date.now()}`,
      version: {
        system_prompt: "Você é um atendente de teste E2E. Responda de forma clara, em pt-BR.",
        provider: "anthropic",
        model: "claude-sonnet-4-6",
        credential_id: null,
        channel_session_id: null,
      },
    },
  });
  expect(criado.status(), "a fixture do teste não foi criada").toBe(201);
  const { data } = (await criado.json()) as { data: { agent: { id: string } } };
  return data.agent.id;
}

test.describe("O motivo do Publicar bloqueado aparece na tela", () => {
  test("sem passar o mouse, o motivo está escrito ao lado do botão", async ({ page }) => {
    const agentId = await criarAgenteBloqueado(page);

    try {
      await page.goto(`/app/ai/agents/${agentId}`);
      await expect(page.getByRole("heading", { name: /E2E Motivo do Publicar/ })).toBeVisible();

      const publicar = page.getByRole("button", { name: /^Publicar/ }).first();
      await expect(
        publicar,
        "a fixture deveria deixar o Publicar bloqueado — sem bloqueio não há motivo para medir",
      ).toBeDisabled();

      const motivo = page.getByTestId("motivo-do-publicar");
      await expect(motivo).toBeVisible();
      const texto = (await motivo.innerText()).trim();
      expect(texto, "o motivo na tela não é nenhum dos motivos de bloqueio").toMatch(
        MOTIVOS_DE_BLOQUEIO,
      );

      const textoDaTela = await page.locator("body").innerText();
      expect(textoDaTela, "o motivo não está no texto da tela").toContain(texto);

      await expect(publicar).toHaveAttribute("aria-describedby", "motivo-do-publicar");
      await expect(page.locator("#motivo-do-publicar")).toHaveText(texto);

      await page.screenshot({
        path: path.join(EVIDENCIA, "01-motivo-visivel-sem-hover.png"),
        fullPage: true,
      });
    } finally {
      // O agente é da organização de teste e fica arquivado, não publicado.
      await page.request.delete(`/api/v1/ai/agents/${agentId}`);
    }
  });
});
