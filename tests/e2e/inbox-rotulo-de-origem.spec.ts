import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCIA = path.join(process.cwd(), "evidence/inbox-rotulo-de-origem");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const PREFIXO = "Rotulo de Origem E2E";
const NOME_DO_CONTATO = `${PREFIXO} ${Date.now()}`;

let creds: Creds;
let conversaId = "";

async function login(page: Page, email: string, senha: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(senha);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

async function captura(page: Page, nome: string): Promise<void> {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCIA, `${nome}.png`), fullPage: true });
}

/** Apaga TODA fixture deste spec, por prefixo — ver o comentário de PREFIXO. */
async function limpar(): Promise<void> {
  const { data } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", creds.org_id)
    .like("display_name", `${PREFIXO}%`);
  const ids = ((data as Array<{ id: string }> | null) ?? []).map((c) => c.id);
  if (ids.length === 0) return;
  await admin.from("messages").delete().in("contact_id", ids);
  await admin.from("conversations").delete().in("contact_id", ids);
  await admin.from("contacts").delete().in("id", ids);
}

test.describe("Inbox — o balão diz de onde saiu a mensagem", () => {
  test.describe.configure({ timeout: 180_000 });

  test.beforeAll(async () => {
    if (!fs.existsSync(CREDS_PATH)) {
      execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    }
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    await limpar();

    const { data: sessaoExistente } = await admin
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", creds.org_id)
      .limit(1)
      .maybeSingle();
    let sessaoId = (sessaoExistente as { id: string } | null)?.id ?? null;
    if (!sessaoId) {
      const { data, error } = await admin
        .from("channel_sessions")
        .insert({
          organization_id: creds.org_id,
          waha_session_name: `e2e-rotulo-origem-${Date.now()}`,
          webhook_secret_encrypted: "e2e",
        })
        .select("id")
        .single();
      if (error) throw new Error(`channel_sessions: ${error.message}`);
      sessaoId = (data as { id: string }).id;
    }

    const { data: contato, error: erroContato } = await admin
      .from("contacts")
      .insert({
        organization_id: creds.org_id,
        display_name: NOME_DO_CONTATO,
        // E.164 com o `+`: `contacts_phone_e164_format` exige `^\+\d{8,15}$`.
        phone_number: `+55119${String(Date.now()).slice(-8)}`,
      })
      .select("id")
      .single();
    if (erroContato) throw new Error(`contacts: ${erroContato.message}`);
    const contatoId = (contato as { id: string }).id;

    const { data: conversa, error: erroConversa } = await admin
      .from("conversations")
      .insert({
        organization_id: creds.org_id,
        contact_id: contatoId,
        channel_session_id: sessaoId,
        status: "open",
        last_message_at: new Date().toISOString(),
        last_inbound_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (erroConversa) throw new Error(`conversations: ${erroConversa.message}`);
    conversaId = (conversa as { id: string }).id;

    const base = {
      organization_id: creds.org_id,
      conversation_id: conversaId,
      channel_session_id: sessaoId,
      contact_id: contatoId,
      type: "text" as const,
    };
    const t0 = Date.now();
    const linhas = [
      { ...base, direction: "inbound", status: "delivered", sent_via: "external_device", body: "PERGUNTA DO CLIENTE", sent_at: new Date(t0).toISOString() },
      { ...base, direction: "outbound", status: "sent", sent_via: "external_device", body: "RESPOSTA PELO CELULAR", sent_at: new Date(t0 + 1000).toISOString() },
      { ...base, direction: "outbound", status: "sent", sent_via: "ai", body: "RESPOSTA DO AGENTE", sent_at: new Date(t0 + 2000).toISOString() },
      { ...base, direction: "outbound", status: "sent", sent_via: "user", sent_by_user_id: creds.users.agent!.id, body: "RESPOSTA DIGITADA POR MIM", sent_at: new Date(t0 + 3000).toISOString() },
      { ...base, direction: "outbound", status: "sent", sent_via: "user", sent_by_user_id: creds.users.manager!.id, body: "RESPOSTA DIGITADA PELO COLEGA", sent_at: new Date(t0 + 4000).toISOString() },
    ];
    for (const linha of linhas) {
      const { error: erroMsg } = await admin.from("messages").insert(linha);
      if (erroMsg) throw new Error(`messages (${linha.body}): ${erroMsg.message}`);
    }
  });

  test.afterAll(async () => {
    await limpar();
  });

  test("cada balão enviado leva o nome da sua origem, e o recebido não leva nenhum", async ({
    page,
  }) => {
    await login(page, creds.users.agent!.email, creds.password);
    await page.goto(`/app/inbox/${conversaId}`);

    const doCliente = page.locator("text=PERGUNTA DO CLIENTE").first();
    await expect(doCliente).toBeVisible({ timeout: 60_000 });

    const balaoCom = (corpo: string) =>
      page.getByText(corpo, { exact: true }).locator("xpath=..");

    const esperado: Array<[string, string]> = [
      ["RESPOSTA PELO CELULAR", "Mobile"],
      ["RESPOSTA DO AGENTE", "AI"],
      ["RESPOSTA DIGITADA POR MIM", "You"],
      ["RESPOSTA DIGITADA PELO COLEGA", "Agent"],
    ];

    for (const [corpo, rotulo] of esperado) {
      const bolha = balaoCom(corpo);
      await expect(bolha, `a mensagem "${corpo}" não apareceu na conversa`).toBeVisible({
        timeout: 30_000,
      });
      await expect(
        bolha,
        `o balão de "${corpo}" devia dizer "${rotulo}" — é o que messages.sent_via gravou`,
      ).toContainText(rotulo);
    }

    await expect(
      balaoCom("RESPOSTA DIGITADA PELO COLEGA"),
      "o balão do colega não pode dizer 'Você' — sent_via='user' não diz QUAL humano digitou",
    ).not.toContainText("You");

    const bolhaDoCliente = balaoCom("PERGUNTA DO CLIENTE");
    for (const rotulo of ["Mobile", "AI", "You", "Agent"]) {
      await expect(
        bolhaDoCliente,
        `a mensagem do cliente não pode levar o rótulo "${rotulo}"`,
      ).not.toContainText(rotulo);
    }

    await captura(page, "conversa-com-rotulos-de-origem");
  });
});
