import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { loginAsAdmin, readCredentials, type E2eCredentials } from "./helpers/login-admin";

const EVIDENCE = path.join(process.cwd(), "evidence", "motivo-do-publicar-951");

const REASONS_OF_LOCK =
  /sem rascunho para publicar|resolva os erros do formulário|salve o rascunho antes de publicar|esta instalação não tem chave de|escolha a chave de acesso|credencial \w+|escolha por qual número de whatsapp|número whatsapp não está conectado/i;

let creds: E2eCredentials = readCredentials();

test.use({ locale: "pt-BR" });

test.describe.configure({ timeout: 240_000 });

test.beforeEach(async ({ page }) => {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  creds = await loginAsAdmin(page, creds);
});

async function createAgentBlocked(page: Page): Promise<string> {
  const created = await page.request.post("/api/v1/ai/agents", {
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
  expect(created.status(), "a fixture do teste não foi criada").toBe(201);
  const { data: date } = (await created.json()) as { data: { agent: { id: string } } };
  return date.agent.id;
}

test.describe("The reason for Post blocked appears on the screen", () => {
  test("without hovering the mouse, the reason is written next to the button", async ({ page }) => {
    const agentId = await createAgentBlocked(page);

    try {
      await page.goto(`/app/ai/agents/${agentId}`);
      await expect(page.getByRole("heading", { name: /E2E Motivo do Publicar/ })).toBeVisible();

      const publish = page.getByRole("button", { name: /^Publicar/ }).first();
      await expect(
        publish,
        "a fixture deveria deixar o Publicar bloqueado — sem bloqueio não há motivo para medir",
      ).toBeDisabled();

      const motivo = page.getByTestId("motivo-do-publicar");
      await expect(motivo).toBeVisible();
      const text = (await motivo.innerText()).trim();
      expect(text, "o motivo na tela não é nenhum dos motivos de bloqueio").toMatch(
        REASONS_OF_LOCK,
      );

      const textOfScreen = await page.locator("body").innerText();
      expect(textOfScreen, "o motivo não está no texto da tela").toContain(text);

      await expect(publish).toHaveAttribute("aria-describedby", "motivo-do-publicar");
      await expect(page.locator("#motivo-do-publicar")).toHaveText(text);

      await page.screenshot({
        path: path.join(EVIDENCE, "01-motivo-visivel-sem-hover.png"),
        fullPage: true,
      });
    } finally {
      await page.request.delete(`/api/v1/ai/agents/${agentId}`);
    }
  });
});
