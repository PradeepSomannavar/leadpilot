import { createServer, type Server } from "node:http";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";
import { urlPublicaUsavel } from "../../lib/escalacao/url-publica";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDSPATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence", "casos-vivos", "aviso");
const WAIT = 60_000;
const NUMERODAEQUIPE = "+5531988887777";

interface credentials {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string }>;
  admin_totp?: { factor_id: string; secret: string };
  escalacao: { conversation_id: string; contact_id: string; contact_name: string };
}

const credentialsLocal1 = JSON.parse(fs.readFileSync(CREDSPATH, "utf8")) as credentials;
const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const TELEFONEDOCLIENTE = "+5531977776666";

interface Received {
  caminho: string;
  chaveDeApi: string | null;
  corpo: Record<string, unknown>;
}

const received: Received[] = [];
let server: Server | null = null;

function portOfTransport(): number {
  const bruto = env.WAHA_API_BASE_URL ?? "";
  const url = new URL(bruto);
  const port = Number(url.port);
  if (!Number.isFinite(port) || port === 0)
    throw new Error(`WAHA_API_BASE_URL sem porta utilizável: ${bruto}`);
  return port;
}

test.beforeAll(async () => {
  const port = portOfTransport();
  server = createServer((req, res) => {
    let bruto = "";
    req.on("data", (p) => (bruto += p));
    req.on("end", () => {
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(bruto || "{}") as Record<string, unknown>;
      } catch {
        body = { _naoEraJson: bruto };
      }
      received.push({
        caminho: req.url ?? "",
        chaveDeApi: (req.headers["x-api-key"] as string | undefined) ?? null,
        corpo: body,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: `receptor-${received.length}`, _data: {} }));
    });
  });
  await new Promise<void>((resolves, reject) => {
    server!.once("error", reject);
    server!.listen(port, "127.0.0.1", resolves);
  });
});

test.afterAll(async () => {
  if (server) await new Promise<void>((r) => server!.close(() => r()));
  await admin.from("entregas_de_aviso_de_caso").delete().eq("organization_id", credentialsLocal1.org_id);
  await admin.from("config_aviso_de_caso").delete().eq("organization_id", credentialsLocal1.org_id);
});

async function fillsLogin(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await expect(page.locator("#email")).toBeVisible({ timeout: WAIT });
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
}

async function loginwithTotp(page: Page, email: string, secret: string): Promise<void> {
  await fillsLogin(page, email);
  await page.waitForURL(/\/login\/mfa/, { timeout: WAIT });
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      await page.reload();
      await page.waitForURL(/\/login\/mfa/, { timeout: WAIT });
    }
    const firstDigit = page.locator('input[aria-label="Dígito 1"]');
    await expect(firstDigit).toBeEnabled({ timeout: WAIT });
    if (msUntilNextTotpWindow() < 3_000) await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    await firstDigit.click();
    await page.keyboard.type(generateTotp(secret), { delay: 40 });
    try {
      await page.waitForURL(/\/app\//, { timeout: 30_000 });
      return;
    } catch {
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
  }
  throw new Error("a verificação em duas etapas não passou em 3 tentativas");
}

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

function secretInternal(): string {
  const secret = env.INTERNAL_SECRET?.trim();
  if (!secret) throw new Error("INTERNAL_SECRET não encontrado no ambiente");
  return secret;
}

async function drena(page: Page): Promise<void> {
  const r = await page.request.post("/api/v1/cron/event-log-drain", {
    headers: { authorization: `Bearer ${secretInternal()}` },
  });
  expect(r.status(), "o dreno tem de responder 200").toBe(200);
}

function textsSent(): string[] {
  return received
    .filter((r) => r.caminho.includes("/api/sendText"))
    .map((r) => String(r.corpo.text ?? ""));
}

test.describe("the case notice arrives on the team's WhatsApp", () => {
  test("the test on the screen comes out, the case triggers the right warning, and it does not repeat itself", async ({
    page,
  }) => {
    test.setTimeout(300_000);

    const responsesRuins: string[] = [];
    page.on("response", (r) => {
      if (r.url().includes("/api/v1/") && r.status() >= 400)
        responsesRuins.push(`${r.status()} ${new URL(r.url()).pathname}`);
    });
    page.on("requestfailed", (r) => {
      if (r.url().includes("/api/v1/"))
        responsesRuins.push(`FALHOU ${new URL(r.url()).pathname}: ${r.failure()?.errorText ?? "?"}`);
    });

    expect(
      urlPublicaUsavel(env.NEXT_PUBLIC_APP_URL),
      "Esta spec precisa de NEXT_PUBLIC_APP_URL público — o produto recusa mandar " +
        "um aviso com link que não abre. A receita está no cabeçalho do arquivo. " +
        `Valor atual: ${env.NEXT_PUBLIC_APP_URL ?? "(ausente)"}`,
    ).toBe(true);
    const urlpublish = env.NEXT_PUBLIC_APP_URL!.replace(/\/+$/, "");
    expect(credentialsLocal1.admin_totp?.secret, "o seed tem de gravar admin_totp").toBeTruthy();

    const { data: channelbefore } = await admin
      .from("channel_sessions")
      .select("id, status")
      .eq("organization_id", credentialsLocal1.org_id)
      .limit(1)
      .single();
    const channel = channelbefore as { id: string; status: string };
    await admin.from("channel_sessions").update({ status: "WORKING" }).eq("id", channel.id);

    let caseId = "";
    try {
      await loginwithTotp(page, credentialsLocal1.users.admin!.email, credentialsLocal1.admin_totp!.secret);

      await drena(page);
      await drena(page);
      await page.goto("/app/ai/cases/avisos");
      await expect(page.getByRole("heading", { name: "WhatsApp alert" })).toBeVisible({
        timeout: WAIT,
      });
      await expect(page.getByTestId("alerta-sem_endereco_publico")).toHaveCount(0);

      try {
        await expect(page.locator("#conexao")).toBeVisible({ timeout: WAIT });
      } catch (error) {
        throw new Error(
          `o formulário do aviso não montou. Respostas ruins da API: ${
            responsesRuins.length === 0 ? "(nenhuma)" : responsesRuins.join(" · ")
          }. Original: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await page.locator("#conexao").click();
      await page.getByRole("option").first().click();
      await page.locator("#telefone").fill(NUMERODAEQUIPE);
      await page.locator("#rotulo").fill("Plantão E2E");
      const switchValue = page.getByRole("switch", { name: "Receive alerts on WhatsApp" });
      await expect(switchValue).toBeEnabled();
      await switchValue.click();
      await page.getByRole("button", { name: /^Salvar$/ }).click();
      await expect(page.getByText("Alert saved.").first()).toBeVisible({ timeout: WAIT });
      await capture(page, "70-configurado-e-ligado");

      const beforeOfTeste = textsSent().length;
      await page.getByRole("button", { name: /Enviar aviso de teste/ }).click();
      await expect(
        page.getByText(/Aviso de teste enviado/i).first(),
        "a tela tem de confirmar o envio de teste",
      ).toBeVisible({ timeout: WAIT });
      await expect
        .poll(() => textsSent().length, {
          timeout: 20_000,
          message: "o receptor tinha de ter recebido UM envio do teste",
        })
        .toBe(beforeOfTeste + 1);
      await capture(page, "71-teste-enviado");

      const textOfTeste = textsSent().at(-1)!;
      expect(textOfTeste).toContain("test alert");
      expect(textOfTeste).not.toContain("new case waiting for you");
      expect(textOfTeste).toContain(`${urlpublish}/app/ai/cases`);
      expect(textOfTeste).toContain("Responder aqui não chega ao cliente");
      const last = received.at(-1)!;
      expect(last.chaveDeApi, "a chave do transporte tem de ir no cabeçalho").toBeTruthy();
      expect(last.caminho).not.toContain("api_key");

      await page.waitForTimeout(3_000);
      const beforeOfCase = textsSent().length;
      const brand = Math.random().toString(36).slice(2, 8).replace(/[0-9]/g, "x");
      const titulo = `Desconto fora da alçada lote ${brand}`;
      const caseValue = await admin
        .from("agent_cases")
        .insert({
          organization_id: credentialsLocal1.org_id,
          conversation_id: credentialsLocal1.escalacao.conversation_id,
          status: "awaiting_human",
          title: titulo,
          summary: "Cliente de 200 unidades pedindo 20% de desconto.",
          blocker: "a política do agente vai até 10%",
          source: "agent",
        })
        .select("id")
        .single();
      expect(caseValue.error?.message ?? null).toBeNull();
      caseId = (caseValue.data as { id: string }).id;

      await expect
        .poll(
          async () => {
            await drena(page);
            const { data: date } = await admin
              .from("entregas_de_aviso_de_caso")
              .select("status, erro_codigo")
              .eq("case_id", caseId)
              .maybeSingle();
            const line = date as { status: string; erro_codigo: string | null } | null;
            return {
              enviados: textsSent().length,
              entrega: line === null ? "(sem linha)" : `${line.status}/${line.erro_codigo ?? "-"}`,
            };
          },
          {
            timeout: 240_000,
            intervals: [2_000],
            message: "o caso aberto tinha de produzir UM aviso, e a entrega tinha de ficar enviada",
          },
        )
        .toEqual({ enviados: beforeOfCase + 1, entrega: "enviado/-" });

      const notice = textsSent().at(-1)!;
      expect(notice, "o aviso tem de dizer o assunto").toContain(titulo);
      expect(notice, "o aviso tem de dizer o PRIMEIRO nome do cliente").toContain("Escalação");
      expect(
        notice,
        "o sobrenome identifica a pessoa se a mensagem for encaminhada",
      ).not.toContain(credentialsLocal1.escalacao.contact_name);
      expect(notice, "o link tem de abrir o caso").toContain(`${urlpublish}/app/ai/cases?caso=${caseId}`);
      expect(notice, "responder ali não chega a ninguém, e isso precisa estar escrito").toContain(
        "Responder aqui não chega ao cliente",
      );
      expect(notice, "o telefone do cliente NUNCA sai no aviso").not.toContain(TELEFONEDOCLIENTE);
      expect(notice, "o telefone do cliente NUNCA sai no aviso").not.toContain("977776666");
      expect(notice, "trecho de conversa do cliente não sai no aviso").not.toContain("Oi, tudo bem");
      fs.mkdirSync(EVIDENCE, { recursive: true });
      fs.writeFileSync(path.join(EVIDENCE, "aviso-que-saiu.txt"), notice, "utf8");

      await drena(page);
      await drena(page);
      await page.waitForTimeout(2_000);
      expect(
        textsSent().length,
        "avisar duas vezes o mesmo caso ensina a equipe a ignorar o aviso",
      ).toBe(beforeOfCase + 1);

      await page.reload();
      await expect(page.getByTestId("lista-de-entregas")).toBeVisible({ timeout: WAIT });
      await expect(page.getByTestId("entrega-situacao-enviado").first()).toBeVisible({
        timeout: WAIT,
      });
      await capture(page, "72-entrega-enviada");

      await page.goto(`/app/ai/cases?caso=${caseId}`);
      await expect(
        page.getByText("We notified support on WhatsApp").first(),
        "quem abre o caso precisa saber que a equipe já foi avisada",
      ).toBeVisible({ timeout: WAIT });
      await capture(page, "73-linha-do-tempo-do-caso");
    } finally {
      if (caseId) {
        await admin.from("entregas_de_aviso_de_caso").delete().eq("case_id", caseId);
        await admin.from("agent_cases").delete().eq("id", caseId);
      }
      await admin.from("channel_sessions").update({ status: channel.status }).eq("id", channel.id);
    }
  });
});
