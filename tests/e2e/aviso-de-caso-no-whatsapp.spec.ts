import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCIA = path.join(process.cwd(), "evidence", "casos-vivos", "aviso");
const ESPERA = 60_000;

/** Um número que não é de ninguém nesta bancada — só a equipe recebe aviso. */
const NUMERO_DA_EQUIPE = "+5531988887777";

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
  admin_totp?: { factor_id: string; secret: string };
  escalacao: { conversation_id: string; contact_id: string; case_id: string };
}

const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

/** Ver o comentário do helper homônimo em `conversa-do-caso.spec.ts`. */
async function preencheLogin(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await expect(page.locator("#email")).toBeVisible({ timeout: ESPERA });
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
}

async function loginSimples(page: Page, email: string): Promise<void> {
  let ultimo = "";
  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    await preencheLogin(page, email);
    try {
      await page.waitForURL(/\/app(\/|$)/, { timeout: 25_000 });
      return;
    } catch (erro) {
      ultimo = erro instanceof Error ? erro.message : String(erro);
      await page.waitForTimeout(1_500 * tentativa);
    }
  }
  throw new Error(`login de ${email} falhou nas 4 tentativas — última: ${ultimo}`);
}

async function loginComTotp(page: Page, email: string, secret: string): Promise<void> {
  await preencheLogin(page, email);
  await page.waitForURL(/\/login\/mfa/, { timeout: ESPERA });
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    if (tentativa > 0) {
      await page.reload();
      await page.waitForURL(/\/login\/mfa/, { timeout: ESPERA });
    }
    const primeiroDigito = page.locator('input[aria-label="Dígito 1"]');
    await expect(primeiroDigito).toBeEnabled({ timeout: ESPERA });
    if (msUntilNextTotpWindow() < 3_000) await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    await primeiroDigito.click();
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

async function captura(page: Page, nome: string): Promise<void> {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCIA, `${nome}.png`), fullPage: true });
}

function segredoInterno(): string {
  const secret = carregarEnvLocal().INTERNAL_SECRET?.trim();
  if (!secret) throw new Error("INTERNAL_SECRET não encontrado no ambiente");
  return secret;
}

test.describe("aviso de caso no WhatsApp", () => {
  test.afterAll(async () => {
    // A configuração e as entregas desta spec somem — ver o cabeçalho.
    await admin.from("entregas_de_aviso_de_caso").delete().eq("organization_id", creds.org_id);
    await admin.from("config_aviso_de_caso").delete().eq("organization_id", creds.org_id);
  });

  test("a tela de uma instalação nova: quem entra, o que ela recusa e por quê", async ({
    page,
  }) => {
    test.setTimeout(300_000);
    expect(creds.admin_totp?.secret, "o seed tem de gravar admin_totp").toBeTruthy();

    // ─── 1. a tela é de quem administra ───────────────────────────────────
    await loginSimples(page, creds.users.manager!.email);
    await page.goto("/app/ai/cases/avisos");
    await expect(
      page,
      "um manager não pode abrir a tela que escolhe o número e manda dado de cliente",
    ).toHaveURL(/\/403/, { timeout: ESPERA });
    await expect(page.getByRole("heading", { name: "WhatsApp alert" })).toHaveCount(0);
    await captura(page, "10-manager-nao-entra");
    await page.context().clearCookies();

    // ─── 2. o admin entra, com verificação em duas etapas ─────────────────
    await loginComTotp(page, creds.users.admin!.email, creds.admin_totp!.secret);
    await page.goto("/app/ai/cases/avisos");
    await expect(page.getByRole("heading", { name: "WhatsApp alert" })).toBeVisible({
      timeout: ESPERA,
    });
    await captura(page, "20-tela-do-aviso");

    const alerta = page.getByTestId("alerta-sem_endereco_publico");
    await expect(
      alerta,
      "sem endereço público o aviso não pode ser ligado — e a tela tem de dizer isso",
    ).toBeVisible({ timeout: ESPERA });
    await expect(alerta).toContainText("This system doesn't have an internet address yet");
    await expect(alerta).toContainText(/o link do aviso não abriria nada/i);
    // E o alerta vem antes do formulário no fio do DOM — medido, não suposto.
    const ordem = await page.evaluate(() => {
      const a = document.querySelector('[data-testid="alertas-do-aviso"]');
      const campo = document.querySelector("#conexao");
      if (!a || !campo) return null;
      return (a.compareDocumentPosition(campo) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    });
    expect(ordem, "o formulário tem de vir DEPOIS dos alertas").toBe(true);

    // ─── 4. o interruptor está travado, e o motivo está escrito ───────────
    const interruptor = page.getByRole("switch", { name: "Receive alerts on WhatsApp" });
    await expect(interruptor).toBeDisabled();
    const respostaWhatsApp = page.getByRole("switch", { name: "Reply to cases from this WhatsApp" });
    await expect(respostaWhatsApp).toBeDisabled();
    await expect(
      page.getByText(/Os avisos podem sair fora do horário comercial/),
      "a decisão de mandar fora do horário é do dono e mora na tela, não num comentário",
    ).toBeVisible();

    // ─── 5. o número: o produto recusa um telefone pela metade ────────────
    await page.locator("#telefone").fill("+5531");
    await expect(page.getByTestId("telefone-invalido")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Salvar$/ })).toBeDisabled();
    await page.locator("#telefone").fill(NUMERO_DA_EQUIPE);
    await expect(page.getByTestId("telefone-invalido")).toHaveCount(0);

    // ─── 6. o seletor fala de CAPACIDADE, nunca de provedor ───────────────
    await expect(
      page.getByText(
        "Listed here are the numbers that can send a message at any time and the official numbers that already have an approved template with one variable.",
      ),
    ).toBeVisible();
    await page.locator("#conexao").click();
    const opcoes = page.getByRole("option");
    await expect(opcoes.first()).toBeVisible({ timeout: ESPERA });
    await opcoes.first().click();
    await expect(page.getByRole("button", { name: /^Salvar$/ })).toBeEnabled();

    // ─── 7. o preço do teste vem ANTES do clique ──────────────────────────
    await expect(
      page.getByText(/O teste manda uma mensagem de verdade e conta no limite diário/),
    ).toBeVisible();
    // E sem nada salvo, o botão de teste nem se oferece.
    await expect(page.getByRole("button", { name: /Enviar aviso de teste/ })).toBeDisabled();

    await page.getByRole("button", { name: /^Salvar$/ }).click();
    await expect(page.getByText("Alert saved.").first()).toBeVisible({ timeout: ESPERA });
    await expect(respostaWhatsApp).toHaveAttribute("aria-checked", "false");
    await captura(page, "30-configurado-mas-recusado");

    // A opção começa desligada numa empresa nova, mas pode ser habilitada pelo
    // administrador depois que o número e a conexão foram salvos.
    await expect(respostaWhatsApp).toBeEnabled();
    await respostaWhatsApp.click();
    await expect(respostaWhatsApp).toHaveAttribute("aria-checked", "true");
    await page.getByRole("button", { name: /^Salvar$/ }).click();
    await expect(page.getByText("Alert saved.").first()).toBeVisible({ timeout: ESPERA });
    await expect(respostaWhatsApp).toHaveAttribute("aria-checked", "true");
    await captura(page, "35-resposta-pelo-whatsapp-habilitada");

    await page.getByRole("button", { name: /Enviar aviso de teste/ }).click();
    await expect(
      page.getByText(/endereço público do sistema ainda não foi configurado/i).first(),
      "a recusa do teste tem de dizer o que fazer, não só que falhou",
    ).toBeVisible({ timeout: ESPERA });
    await captura(page, "40-teste-recusado-com-motivo");

    // ─── 9. LAYOUT medido por ferramenta ──────────────────────────────────
    const medida = await page.evaluate(() => {
      const salvar = [...document.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "Save",
      );
      const campo = document.querySelector("#telefone") as HTMLElement | null;
      if (!salvar || !campo) return null;
      const r = salvar.getBoundingClientRect();
      const estilo = getComputedStyle(salvar);
      return {
        salvar: {
          x: Math.round(r.x),
          largura: Math.round(r.width),
          altura: Math.round(r.height),
          visivel: salvar.offsetParent !== null,
          fonte: estilo.fontFamily,
          fundo: estilo.backgroundColor,
        },
        campoLargura: Math.round(campo.getBoundingClientRect().width),
        rolagemHorizontal:
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
        janela: window.innerWidth,
      };
    });
    expect(medida, "o formulário tem de estar no DOM").not.toBeNull();
    const m = medida!;
    expect(m.salvar.visivel, "o botão Salvar não está alcançável").toBe(true);
    expect(m.salvar.altura).toBeGreaterThanOrEqual(32);
    expect(m.salvar.x + m.salvar.largura).toBeLessThanOrEqual(m.janela);
    expect(m.rolagemHorizontal, "a tela do aviso não pode rolar para o lado").toBeLessThanOrEqual(0);
    expect(m.salvar.fonte).toMatch(/Atkinson/i);
    expect(m.salvar.fundo).not.toBe("rgba(0, 0, 0, 0)");

    // Em largura de telefone continua sem rolagem lateral.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const noTelefone = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(noTelefone, "em 390px a tela do aviso não pode rolar para o lado").toBeLessThanOrEqual(0);
    await captura(page, "50-telefone");
    await page.setViewportSize({ width: 1440, height: 1000 });

    // ─── 10. sem jargão ───────────────────────────────────────────────────
    const texto = (await page.locator("main").innerText()).toLowerCase();
    for (const proibido of [
      "config_aviso_de_caso",
      "channel_session_id",
      "sem_endereco_publico",
      "undefined",
      "null",
      "waha",
      "http://",
    ])
      expect(texto, `jargão "${proibido}" visível na tela`).not.toContain(proibido);

    const ligou = await admin
      .from("config_aviso_de_caso")
      .update({ ligado: true })
      .eq("organization_id", creds.org_id);
    expect(ligou.error?.message ?? null, "não consegui ligar o aviso no banco").toBeNull();

    const { data: configuracao } = await admin
      .from("config_aviso_de_caso")
      .select("channel_session_id")
      .eq("organization_id", creds.org_id)
      .single();
    const canalId = (configuracao as { channel_session_id: string | null } | null)?.channel_session_id;
    expect(canalId, "a configuração salva pela tela não tem conexão — o passo anterior não pegou").toBeTruthy();
    const { data: canalAntes } = await admin
      .from("channel_sessions")
      .select("id, status")
      .eq("id", canalId!)
      .single();
    const canal = canalAntes as { id: string; status: string };
    await admin.from("channel_sessions").update({ status: "WORKING" }).eq("id", canal.id);

    const casoNovo = await admin
      .from("agent_cases")
      .insert({
        organization_id: creds.org_id,
        conversation_id: creds.escalacao.conversation_id,
        status: "awaiting_human",
        title: `Caso do aviso ${Date.now()}`,
        summary: "Cliente pediu algo fora da política.",
        blocker: "precisa de alguém com alçada",
        source: "agent",
      })
      .select("id")
      .single();
    expect(casoNovo.error?.message ?? null, "não consegui abrir o caso").toBeNull();
    const casoId = (casoNovo.data as { id: string }).id;

    try {
      // O MESMO dreno da produção, chamado à mão em vez de esperar o cron.
      const dreno = await page.request.post("/api/v1/cron/event-log-drain", {
        headers: { authorization: `Bearer ${segredoInterno()}` },
      });
      expect(dreno.status(), "o dreno tem de responder 200").toBe(200);

      // A entrega existe e NÃO foi enviada — com o motivo gravado, não um
      // genérico. É a diferença entre "recusou por endereço" e "sumiu".
      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from("entregas_de_aviso_de_caso")
              .select("status, erro_codigo")
              .eq("organization_id", creds.org_id)
              .eq("case_id", casoId)
              .maybeSingle();
            return (data as { status: string; erro_codigo: string | null } | null) ?? null;
          },
          { timeout: 30_000, message: "a tentativa de aviso tem de virar linha, mesmo recusada" },
        )
        .toEqual({ status: "falhou", erro_codigo: "sem_endereco_publico" });

      // E a tela mostra a linha — o registro do sistema, em português.
      await page.reload();
      await expect(page.getByTestId("lista-de-entregas")).toBeVisible({ timeout: ESPERA });
      await expect(
        page.getByText(/endereço público do sistema ainda não foi configurado/i).first(),
        "a lista de entregas tem de explicar por que aquele aviso não saiu",
      ).toBeVisible({ timeout: ESPERA });
      await captura(page, "60-entrega-recusada-na-tela");
    } finally {
      await admin.from("entregas_de_aviso_de_caso").delete().eq("case_id", casoId);
      await admin.from("agent_cases").delete().eq("id", casoId);
      // O canal volta ao estado em que estava — ele é da organização inteira.
      await admin
        .from("channel_sessions")
        .update({ status: canal.status })
        .eq("id", canal.id);
    }
  });
});
