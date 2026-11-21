import { expect, test, type Page } from "./helpers/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";
import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const env = carregarEnvLocal();
const admin: SupabaseClient = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL!,
  env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } },
);

/** Nome próprio: a fixture é desta spec e não empresta canal de nenhum seed. */
const CANAL = "Canal da prova de domingo";

async function criarCanal(orgId: string): Promise<string> {
  await admin.from("channel_sessions").delete().eq("display_name", CANAL);
  const { data, error } = await admin
    .from("channel_sessions")
    .insert({
      organization_id: orgId,
      display_name: CANAL,
      waha_session_name: `prova-domingo-${Date.now()}`,
      status: "WORKING",
      // NOT NULL sem default; o conteúdo é irrelevante para esta spec.
      webhook_secret_encrypted: "\\x00",
    })
    .select("id")
    .single();
  if (error) throw new Error(`fixture de canal falhou: ${error.message}`);
  return (data as { id: string }).id;
}

/** Lê o knob CRU — `null` e `false` são respostas diferentes, e é essa a questão. */
async function lerAllowSunday(sessionId: string): Promise<boolean | null | undefined> {
  const { data } = await admin
    .from("channel_knobs")
    .select("allow_sunday")
    .eq("channel_session_id", sessionId)
    .maybeSingle();
  return data === null ? undefined : (data as { allow_sunday: boolean | null }).allow_sunday;
}

async function abrirFicha(page: Page): Promise<void> {
  await expect(page.getByText(CANAL).first()).toBeVisible({ timeout: 20_000 });
  const cartao = page
    .locator("div")
    .filter({ hasText: CANAL })
    .filter({ has: page.getByRole("button", { name: /Proteção de envio/i }) })
    .last();
  await cartao.getByRole("button", { name: /Proteção de envio/i }).click();
  await expect(
    page.getByText(`Proteção de envio — ${CANAL}`),
    "abriu a ficha de outro canal — a medição seria do knob errado",
  ).toBeVisible({ timeout: 10_000 });
}

test.describe.configure({ timeout: 120_000 });

test.describe("Proteção de envio: o Switch sabe dizer 'não mexi'", () => {
  let sessionId = "";
  let orgId = "";

  test.beforeEach(async () => {
    const creds = lerCreds() as unknown as { org_id: string };
    orgId = creds.org_id;
    sessionId = await criarCanal(orgId);
  });

  test.afterEach(async () => {
    if (sessionId) await admin.from("channel_sessions").delete().eq("id", sessionId);
  });

  test("salvar sem tocar no domingo devolve o knob para herdado", async ({ page }) => {
    // ── ANTES: o estado exato medido na instalação real, um override explícito
    // que COINCIDE com o default vigente do produto (`allowSunday: true`).
    await admin.from("channel_knobs").upsert(
      { organization_id: orgId, channel_session_id: sessionId, allow_sunday: true },
      { onConflict: "organization_id,channel_session_id" },
    );
    expect(await lerAllowSunday(sessionId), "fixture não ficou como o previsto").toBe(true);

    await loginComoAdmin(page, lerCreds());
    await page.goto("/app/connections");

    await abrirFicha(page);

    // A tela precisa REFLETIR o estado antes de a gente concluir algo do save.
    const sw = page.locator("#allow-sunday");
    await expect(sw).toBeVisible({ timeout: 10_000 });
    await expect(sw).toHaveAttribute("data-state", "checked");

    // O gesto do defeito: salvar a ficha SEM tocar no Switch.
    await page.getByTestId("anti-ban-save").click();
    await expect(page.getByText("Sending protection updated.")).toBeVisible({ timeout: 15_000 });

    // ── DEPOIS: `null`, e não `true`. É a diferença entre herdar e congelar.
    await expect
      .poll(() => lerAllowSunday(sessionId), {
        timeout: 10_000,
        message: "o save congelou o padrão do dia como override — o defeito voltou",
      })
      .toBeNull();
  });

  test("desligar o domingo de verdade continua virando override explícito", async ({ page }) => {
    await admin.from("channel_knobs").upsert(
      { organization_id: orgId, channel_session_id: sessionId, allow_sunday: null },
      { onConflict: "organization_id,channel_session_id" },
    );

    await loginComoAdmin(page, lerCreds());
    await page.goto("/app/connections");
    await abrirFicha(page);

    const sw = page.locator("#allow-sunday");
    await expect(sw).toBeVisible({ timeout: 10_000 });
    await expect(sw).toHaveAttribute("data-state", "checked"); // herdando o default `true`
    await sw.click(); // AGORA sim: uma escolha de verdade
    await expect(sw).toHaveAttribute("data-state", "unchecked");

    await page.getByTestId("anti-ban-save").click();
    await expect(page.getByText("Sending protection updated.")).toBeVisible({ timeout: 15_000 });

    // `false`, não `null`: quem escolheu desligar precisa continuar desligado.
    await expect
      .poll(() => lerAllowSunday(sessionId), {
        timeout: 10_000,
        message: "o Switch virou decorativo — a tela oferece e o banco ignora",
      })
      .toBe(false);
  });
});
