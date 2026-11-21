import { expect, test } from "./helpers/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { agenteAtende } from "../../lib/ai/agents/no-ar";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";
import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const env = carregarEnvLocal();
const admin: SupabaseClient = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL!,
  env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } },
);

/** Nomes próprios e improváveis: a org de teste é compartilhada entre specs. */
const ESPERANDO = "Zoraide Fila-Humana";
const ROBO = "Xisto Robo-Conduzindo";
const SESSAO = "aaaaaaaa-e2e0-4000-8000-00000000ab01";

async function limpar(orgId: string) {
  for (const nome of [ESPERANDO, ROBO]) {
    const { data } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", orgId)
      .eq("display_name", nome);
    for (const c of data ?? []) {
      await admin
        .from("conversations")
        .delete()
        .eq("contact_id", (c as { id: string }).id);
      await admin
        .from("contacts")
        .delete()
        .eq("id", (c as { id: string }).id);
    }
  }
  await admin.from("channel_sessions").delete().eq("id", SESSAO);
}

async function orgTemAutomaticoNoAr(orgId: string): Promise<boolean> {
  const { data } = await admin
    .from("ai_agents")
    .select("kind, is_active, paused_at, published_version_id, archived_at")
    .eq("organization_id", orgId)
    .is("archived_at", null);
  return (data ?? []).some(agenteAtende);
}

async function semear(orgId: string) {
  await limpar(orgId);
  const { error: eSess } = await admin.from("channel_sessions").insert({
    id: SESSAO,
    organization_id: orgId,
    waha_session_name: `abas-comando-${Date.now()}`,
    webhook_secret_encrypted: "\\x00",
    status: "WORKING",
  });
  if (eSess) throw new Error(`fixture de canal falhou: ${eSess.message}`);

  const agora = new Date().toISOString();
  for (const [nome, silencio] of [
    // Escalada: o silêncio é o que a põe esperando uma pessoa — e não o status.
    [ESPERANDO, "infinity"],
    // Aberta e sem trava: é o robô que responde a próxima mensagem dela.
    [ROBO, null],
  ] as const) {
    const { data: ct, error: eCt } = await admin
      .from("contacts")
      .insert({ organization_id: orgId, display_name: nome })
      .select("id")
      .single();
    if (eCt) throw new Error(`fixture de contato falhou: ${eCt.message}`);
    const { error: eConv } = await admin.from("conversations").insert({
      organization_id: orgId,
      contact_id: (ct as { id: string }).id,
      channel_session_id: SESSAO,
      status: "open",
      assigned_to_user_id: null,
      bot_silenced_until: silencio,
      last_inbound_at: agora,
      last_message_at: agora,
      // A prévia NÃO repete o nome: `getByText(NOME)` casaria o título E a
      // prévia, e uma contagem de 2 onde se espera 1 vira ruído no diagnóstico.
      last_message_preview: "mensagem de teste",
    });
    if (eConv) throw new Error(`fixture de conversa falhou: ${eConv.message}`);
  }
}

test.describe("Inbox: as abas perguntam quem manda", () => {
  // O teto global é 30 s e não cabe: só o login com MFA já consome uma boa parte
  // dele. Mesmo número da spec irmã `inbox-quem-manda.spec.ts`.
  test.describe.configure({ timeout: 180_000 });

  let orgId = "";

  test.beforeEach(async () => {
    orgId = (lerCreds() as unknown as { org_id: string }).org_id;
    await semear(orgId);
  });

  test.afterEach(async () => {
    if (orgId) await limpar(orgId);
  });

  test("Fila mostra só quem espera uma PESSOA; Automático mostra o que o robô conduz", async ({
    page,
  }) => {
    await loginComoAdmin(page, lerCreds());
    await page.goto("/app/inbox");

    const lista = page.getByRole("main").or(page.locator("body"));
    await expect(lista.getByText(ESPERANDO).first()).toBeVisible({ timeout: 30_000 });

    const temAutomatico = await orgTemAutomaticoNoAr(orgId);

    await page.getByRole("tab", { name: /Fila/i }).first().click();
    // A escalada está na Fila nos DOIS casos — é o que não depende do fato.
    await expect(page.getByText(ESPERANDO).first()).toBeVisible({ timeout: 15_000 });
    if (temAutomatico) {
      await expect(
        page.getByText(ROBO),
        "a Fila listou uma conversa que o automático está conduzindo — o defeito voltou",
      ).toHaveCount(0);
    } else {
      // Sem robô no ar, `automatico` TAMBÉM é "esperando gente", e listá-lo é o
      // certo. Asserir o contrário aqui reprovaria o comportamento correto.
      await expect(page.getByText(ROBO).first()).toBeVisible({ timeout: 15_000 });
    }

    await page.getByRole("tab", { name: /Autom/i }).first().click();
    await expect(page.getByText(ROBO).first()).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByText(ESPERANDO),
      "a aba do automático listou uma conversa escalada para humano",
    ).toHaveCount(0);
  });
});
