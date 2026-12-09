import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "./helpers/test";
import pg from "pg";

import { testSupabaseCredentials } from "../../scripts/lib/env-de-teste";
import { ensureScriptQuestion, prepareTurnScript } from "../../lib/agent-engine/agent/roteiro-no-turno";
import { isModuleEnabled } from "../../lib/installation/modulos";
import { readCredentials, loginAsOwner } from "./helpers/login-admin";
import { zoomTo } from "./utils/canvas-do-fluxo";

const credentials = testSupabaseCredentials();
const db = createClient(credentials.url, credentials.serviceRole, { auth: { persistSession: false } });
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface CredsOfBirth {
  password: string;
  users: Record<string, { email: string }>;
  nascimento?: { webhook_token: string; session_name: string };
}

function credsWithWebhook(): CredsOfBirth {
  readCredentials();
  let c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as CredsOfBirth;
  if (!c.nascimento?.webhook_token) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-nascimento-do-lead.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as CredsOfBirth;
  }
  return c;
}

const EVIDENCE = path.join(process.cwd(), "evidence", "fluxo-de-atendimento");
function evidence(name: string): string {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  return path.join(EVIDENCE, name);
}

const suffix = randomUUID().slice(0, 6);
const NAME_OF_SCRIPT = `Cadastro E2E ${suffix}`;
const TRIGGER = `financiar${suffix}`;
const PHONE = `55318${String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0")}`;

test.use({ viewport: { width: 1600, height: 900 } });
test.describe.configure({ timeout: 300_000 });

test.afterAll(async () => {
  await db.from("platform_config").delete().eq("chave", "MODULO_FLUXOS_DE_ATENDIMENTO");
});

async function loginManager(page: Page, creds: CredsOfBirth): Promise<void> {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 30_000 });
}

async function connect(page: Page, origem: string, destination: string): Promise<void> {
  const source = page.locator(`.react-flow__node[data-id="${origem}"] .react-flow__handle.source`).first();
  const target = page.locator(`.react-flow__node[data-id="${destination}"] .react-flow__handle.target`);
  const a = await source.boundingBox();
  const b = await target.boundingBox();
  if (!a || !b) throw new Error(`bolinha não encontrada: ${origem} -> ${destination}`);
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 5, a.y + a.height / 2 + 5, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(200);
}

async function idOfIn(page: Page, type: string, index = 0): Promise<string> {
  const id = await page.locator(`.react-flow__node[data-id^="${type}-"]`).nth(index).getAttribute("data-id");
  if (!id) throw new Error(`nó ${type} #${index} não encontrado`);
  return id;
}

async function configureQuestion(
  page: Page,
  id: string,
  field: { pergunta: string; chave: string; tipo: string; opcoes?: string },
): Promise<void> {
  await page.locator(`.react-flow__node[data-id="${id}"]`).click();
  const panel = page.getByTestId("node-config-panel");
  await panel.locator("#collect-label").fill(field.pergunta);
  await panel.locator("#collect-key").fill(field.chave);
  await panel.locator("#collect-type").click();
  await page.getByRole("option", { name: field.tipo }).click();
  if (field.opcoes !== undefined) await panel.locator("#collect-options").fill(field.opcoes);
}

async function messageOfCustomer(page: Page, creds: CredsOfBirth, text: string): Promise<string> {
  const externalId = `e2e-roteiro-${randomUUID()}`;
  const r = await page.request.post(`/api/v1/webhooks/waha/${creds.nascimento!.webhook_token}`, {
    data: {
      event: "message",
      session: creds.nascimento!.session_name,
      payload: {
        id: externalId,
        from: `${PHONE}@c.us`,
        fromMe: false,
        body: text,
        timestamp: Math.floor(Date.now() / 1000),
        _data: { notifyName: `Cliente Roteiro ${suffix}` },
      },
    },
  });
  expect(r.status(), "o webhook precisa ACEITAR a mensagem").toBe(200);
  return externalId;
}

async function shiftOfAgent(pool: pg.Pool, externalId: string): Promise<string> {
  const { data: msg, error } = await db
    .from("messages")
    .select("id, organization_id, conversation_id, contact_id, body")
    .eq("external_id", externalId)
    .single();
  if (error || !msg) throw new Error(`mensagem não gravada pelo webhook: ${error?.message ?? "ausente"}`);
  const text = msg.body as string;
  const log = { info: () => {}, debug: () => {}, warn: console.warn, error: console.error };
  const script = await prepareTurnScript(
    {
      pool,
      moduloLigado: () => isModuleEnabled(db, "fluxos_atendimento"),
      validar: async () => ({ resultado: "indefinido" as const }),
      log: log as never,
    },
    {
      organizationId: msg.organization_id as string,
      contactId: msg.contact_id as string,
      conversationId: msg.conversation_id as string,
      texto: text,
      messageId: msg.id as string,
      flowPointerDoRoteador: null,
      mensagens: [{ de: "cliente", texto: text }],
    },
  );
  if (script !== null) {
    await ensureScriptQuestion(
      { pool, log: log as never },
      { organizationId: msg.organization_id as string, roteiro: script, corposEnviados: [], enviar: async () => true },
    );
  }
  return msg.contact_id as string;
}

test("turns on the module, creates a script on the screen, the customer responds via WhatsApp and the form shows", async ({
  page,
}) => {
  const creds = credsWithWebhook();
  const pool = new pg.Pool({ connectionString: credentials.dbUrl, max: 2 });

  try {
    await test.step("the server owner connects the module to /admin/sistema", async () => {
      await loginAsOwner(page, readCredentials());
      await page.goto("/admin/sistema");
      const key = page.getByRole("switch", { name: "Support flows" });
      await expect(key).toBeVisible();
      if ((await key.getAttribute("aria-checked")) !== "true") await key.click();
      await expect(key).toHaveAttribute("aria-checked", "true");
      await expect
        .poll(async () => isModuleEnabled(db, "fluxos_atendimento"), { timeout: 15_000 })
        .toBe(true);
      await page.screenshot({ path: evidence("01-modulo-ligado.png"), fullPage: true });
    });

    await test.step("the manager creates and publishes the script on the screen", async () => {
      await loginManager(page, creds);
      await page.goto("/app/ai/atendimento");
      await expect(page.getByRole("heading", { name: "Support flows", exact: true })).toBeVisible();

      await page.getByRole("button", { name: "New support flow" }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Name").fill(NAME_OF_SCRIPT);
      await dialog.getByRole("button", { name: "Create flow" }).click();
      await expect(dialog).not.toBeVisible();
      await page.locator("li", { hasText: NAME_OF_SCRIPT }).getByRole("link").click();
      await page.waitForURL(/\/app\/ai\/atendimento\/[0-9a-f-]+$/);
      await expect(page.locator(".react-flow")).toBeVisible();

      const palette = page.getByTestId("node-palette").locator('[data-testid^="palette-add-"]');
      await expect(palette).toHaveCount(4);
      expect(
        await palette.evaluateAll((els) => els.map((e) => e.getAttribute("data-testid"))),
      ).toEqual(["palette-add-trigger", "palette-add-collect", "palette-add-skill", "palette-add-end"]);

      await page.getByTestId("palette-add-trigger").click();
      await page.getByTestId("palette-add-collect").click();
      await page.getByTestId("palette-add-collect").click();
      await page.getByTestId("palette-add-end").click();
      await zoomTo(page, 0.85);

      const start = await idOfIn(page, "trigger");
      const cpf = await idOfIn(page, "collect", 0);
      const template = await idOfIn(page, "collect", 1);
      const end = await idOfIn(page, "end");

      await page.locator(`.react-flow__node[data-id="${start}"]`).click();
      await page.getByTestId("configuracoes-do-roteiro").locator("#roteiro-gatilhos").fill(TRIGGER);

      await configureQuestion(page, cpf, { pergunta: "Qual é o seu CPF?", chave: "cpf", tipo: "Tax ID (CPF, checks the digit)" });
      await configureQuestion(page, template, {
        pergunta: "Qual modelo te interessa?",
        chave: "modelo_interesse",
        tipo: "Choose from a list",
        opcoes: "CG 160, XRE 300",
      });

      const pointFree = await page.locator(".react-flow__pane").evaluate((pane) => {
        const r = pane.getBoundingClientRect();
        for (const fy of [0.6, 0.8, 0.4]) for (const fx of [0.4, 0.6, 0.2, 0.8]) {
          const x = r.left + r.width * fx;
          const y = r.top + r.height * fy;
          if (document.elementFromPoint(x, y) === pane) return { x, y };
        }
        return null;
      });
      expect(pointFree, "o canvas precisa ter fundo exposto para fechar o painel").not.toBeNull();
      await page.mouse.click(pointFree!.x, pointFree!.y);
      await expect(page.getByTestId("node-config-sheet")).toHaveCount(0);
      await connect(page, start, cpf);
      await connect(page, cpf, template);
      await connect(page, template, end);
      await expect(page.locator(".react-flow__edge")).toHaveCount(3);

      await page.getByTestId("publish-button").click();
      await expect(page.getByText("Flow published.")).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('[aria-label="status: Ativo"]')).toBeVisible();
      await page.screenshot({ path: evidence("02-roteiro-publicado.png"), fullPage: true });

      const { data: pointer } = await db
        .from("followup_flow_pointers")
        .select("surface, status, active_version_id")
        .eq("name", NAME_OF_SCRIPT)
        .single();
      expect(pointer?.surface).toBe("atendimento");
      expect(pointer?.status).toBe("active");
      const { data: version } = await db
        .from("followup_flow_versions")
        .select("graph")
        .eq("id", pointer!.active_version_id as string)
        .single();
      expect(JSON.stringify(version?.graph)).toContain(TRIGGER);
    });

    let contactId = "";
    await test.step("the customer writes via WhatsApp and the script collects", async () => {
      contactId = await shiftOfAgent(pool, await messageOfCustomer(page, creds, `oi, quero ${TRIGGER} uma moto`));
      await shiftOfAgent(pool, await messageOfCustomer(page, creds, "meu cpf é 529.982.247-25"));
      await shiftOfAgent(pool, await messageOfCustomer(page, creds, "quero a XRE 300"));
    });

    await test.step("the contact sheet shows what the script collected", async () => {
      const { data: contact } = await db.from("contacts").select("id, custom_fields").eq("id", contactId).single();
      expect(contact?.custom_fields).toMatchObject({ cpf: "52998224725", modelo_interesse: "XRE 300" });

      await page.goto(`/app/contacts/${contact!.id}`);
      const card = page.getByTestId("roteiros-do-contato");
      await expect(card).toBeVisible({ timeout: 20_000 });
      await expect(card.getByText(NAME_OF_SCRIPT)).toBeVisible();
      await expect(card.getByText("Completed")).toBeVisible();
      await expect(page.getByTestId("roteiro-campo-cpf")).toContainText("52998224725");
      await expect(page.getByTestId("roteiro-campo-modelo_interesse")).toContainText("XRE 300");

      const box = await card.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThan(200);
      expect(box?.height ?? 0).toBeGreaterThan(60);
      expect(
        await card.evaluate((el) => {
          const s = getComputedStyle(el);
          return s.visibility === "visible" && s.display !== "none" && Number(s.opacity) > 0;
        }),
      ).toBe(true);
      await page.screenshot({ path: evidence("03-ficha-do-contato.png"), fullPage: true });
    });
  } finally {
    await pool.end();
  }
});
