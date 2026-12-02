import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Locator, type Page } from "./helpers/test";

import { VALORES_DE_WIRE_NA_TELA_PROIBIDOS } from "../support/enums-do-grafo";

const DEADLINE_UNDER_LOAD = 60_000;
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence", "followup-vivo");
fs.mkdirSync(EVIDENCE, { recursive: true });

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
}

function creds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
    throw new Error(
      "Falta .e2e-creds.json. NÃO rode o seed (rotaciona o TOTP do admin e derruba o run de outra frente).\n" +
        "Copie o do maestro: cp /Users/rafaelmelgaco/fv-integra/.e2e-creds.json .",
    );
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//, { timeout: DEADLINE_UNDER_LOAD });
}

function appearsHowWord(text: string, value: string): boolean {
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${value}([^\\p{L}\\p{N}_]|$)`, "iu").test(text);
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

async function thatPanelShows(panel: Locator): Promise<{ texto: string; valoresDeCampo: string[] }> {
  const text = (await panel.innerText()).trim();
  const valuesOfField = await panel.locator("input[type='text'], input:not([type]), textarea").evaluateAll(
    (fields) => fields.map((c) => (c as HTMLInputElement | HTMLTextAreaElement).value),
  );
  return { texto: text, valoresDeCampo: valuesOfField };
}

test.describe("follow-up builder — the screen does not speak in code (W2-LANGUAGE)", () => {
  test.use({ viewport: { width: 1600, height: 900 } });
  test.describe.configure({ timeout: 240_000 });

  test("no wire values and no UUIDs appear in the panel for any node type", async ({ page }) => {
    const c = creds();

    expect(
      VALORES_DE_WIRE_NA_TELA_PROIBIDOS.length,
      "a derivação do schema devolveu lista vazia — instrumento quebrado",
    ).toBeGreaterThan(8);
    expect(VALORES_DE_WIRE_NA_TELA_PROIBIDOS).toContain("lead_stage");
    expect(VALORES_DE_WIRE_NA_TELA_PROIBIDOS).toContain("eq");

    await login(page, c.users.manager!.email, c.password);

    const createsTemplate = await page.request.post("/api/v1/message-templates", {
      data: { title: `E2E Linguagem ${Date.now()}`, body: "Hi {{nome}}, how are you?" },
    });
    expect(createsTemplate.status(), "o seletor de modelo só existe se houver ao menos um").toBe(201);

    await page.goto("/app/ai/followups");
    const nameOfFlow = `E2E Linguagem ${Date.now()}`;
    await page.getByRole("button", { name: "New flow" }).click();
    const dialog = page.getByRole("dialog");
    const fieldName = dialog.getByLabel("Name");
    await expect(fieldName).toBeFocused({ timeout: DEADLINE_UNDER_LOAD });
    await fieldName.fill(nameOfFlow);
    await expect(fieldName).toHaveValue(nameOfFlow);
    await dialog.getByRole("button", { name: "Create flow" }).click();
    await expect(dialog).not.toBeVisible({ timeout: DEADLINE_UNDER_LOAD });

    await page.locator("li", { hasText: nameOfFlow }).getByRole("link").click();
    await page.waitForURL(/\/app\/ai\/followups\/[0-9a-f-]+$/);
    const flowId = page.url().split("/").pop()!;
    await expect(page.locator(".react-flow")).toBeVisible({ timeout: DEADLINE_UNDER_LOAD });

    try {
      const types = ["trigger", "wait", "condition", "ai_classify", "action", "end"] as const;
      for (const type of types) await page.getByTestId(`palette-add-${type}`).click();

      const vazamentos: string[] = [];
      for (const type of types) {
        await page.locator(`.react-flow__node[data-id^="${type}-"]`).first().click();
        const panel = page.getByTestId("node-config-panel");
        await expect(panel).toBeVisible({ timeout: DEADLINE_UNDER_LOAD });

        const { texto: text, valoresDeCampo: valuesOfField } = await thatPanelShows(panel);
        for (const value of VALORES_DE_WIRE_NA_TELA_PROIBIDOS) {
          if (appearsHowWord(text, value)) vazamentos.push(`${type}: mostra o valor de wire "${value}"`);
        }
        for (const written of valuesOfField) {
          if (UUID.test(written)) vazamentos.push(`${type}: campo de texto com UUID (${written})`);
        }

        await page.screenshot({ path: path.join(EVIDENCE, `linguagem-painel-${type}.png`), fullPage: true });
      }

      expect(vazamentos, "o painel ainda fala em código").toEqual([]);

      await page.locator('.react-flow__node[data-id^="action-"]').first().click();
      const panelOfAction = page.getByTestId("node-config-panel");
      await expect(panelOfAction.locator("#action-fallback")).toBeVisible({ timeout: DEADLINE_UNDER_LOAD });
      await expect(panelOfAction.locator("input#action-fallback")).toHaveCount(0);
    } finally {
      await page.request.post(`/api/v1/ai/followup-flows/${flowId}/disable`, { data: {} });
    }
  });
});
