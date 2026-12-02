import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { test, expect, type Page } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

import { irParaASemanaSeguinte } from "./helpers/agenda-semana-integra";

const root = path.resolve(__dirname, "../..");
const TITULOSIGILOSO = "Sessao de terapia QUARTA 15h consultorio";
const EMAILDAaccount = "agenda-pessoal-qa@gmail.com";

interface credentials {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string } | undefined>;
}

function readcredentials(): credentials {
  return JSON.parse(fs.readFileSync(path.join(root, ".e2e-creds.json"), "utf8")) as credentials;
}

function admin() {
  const c = credenciaisSupabaseDeTeste();
  return createClient(c.url, c.serviceRole, { auth: { persistSession: false } });
}

async function signIn(page: Page, credentialsLocal1: credentials) {
  const user = credentialsLocal1.users.manager!;
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 25_000 });
}

async function instanteNoday(page: Page, day: string, hour: number): Promise<string> {
  return page.evaluate(
    ([d, h]) => {
      const [year, month, dayDomonth] = (d as string).split("-").map(Number);
      return new Date(year!, month! - 1, dayDomonth!, h as number, 0, 0, 0).toISOString();
    },
    [day, hour] as [string, number],
  );
}

test("Google occupation does not offer Redial or Cancel in history", async ({ page }) => {
  test.setTimeout(120_000);
  const credentialsLocal1 = readcredentials();
  const owner = credentialsLocal1.users.agent!;
  const db = admin();
  await signIn(page, credentialsLocal1);

  const days = await irParaASemanaSeguinte(page);
  const target = days[3]!;

  const { data: connection } = await db
    .from("calendar_connections")
    .select("id")
    .eq("organization_id", credentialsLocal1.org_id)
    .eq("user_id", owner.id)
    .eq("account_email", EMAILDAaccount)
    .maybeSingle();
  const connectionId =
    (connection as { id: string } | null)?.id ??
    ((
      await db
        .from("calendar_connections")
        .insert({
          organization_id: credentialsLocal1.org_id,
          user_id: owner.id,
          provider: "google_calendar",
          account_email: EMAILDAaccount,
          status: "healthy",
        } as never)
        .select("id")
        .single()
    ).data as { id: string }).id;

  await db
    .from("calendar_external_events")
    .delete()
    .eq("organization_id", credentialsLocal1.org_id)
    .eq("external_event_id", "qa-visual-historico");
  const { data: event, error: errorr } = await db
    .from("calendar_external_events")
    .insert({
      organization_id: credentialsLocal1.org_id,
      connection_id: connectionId,
      external_calendar_id: "primary",
      external_event_id: "qa-visual-historico",
      title: TITULOSIGILOSO,
      starts_at: await instanteNoday(page, target, 15),
      ends_at: await instanteNoday(page, target, 16),
      status: "confirmed",
      transparency: "opaque",
    } as never)
    .select("id")
    .single();
  if (errorr) throw new Error(`calendar_external_events: ${errorr.message}`);
  const eventId = (event as { id: string }).id;

  await page.reload();
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 25_000 });
  await irParaASemanaSeguinte(page);

  const line = page.getByTestId(`linha-${eventId}`);
  const appearsInHistory = await line.isVisible().catch(() => false);

  await page.screenshot({
    path: path.join(root, "evidence/agenda-historico-nao-oferece-acao.png"),
  });

  if (appearsInHistory) {
    await expect(
      page.getByTestId(`cancelar-${eventId}`),
      "«Cancelar» está habilitado numa ocupação do Google: o id é de " +
        "calendar_external_events e a rota DELETE procura em calendar_appointments",
    ).toBeDisabled();
    await expect(
      page.getByTestId(`remarcar-${eventId}`),
      "«Remarcar» está habilitado numa ocupação do Google — espelho somente-leitura",
    ).toBeDisabled();
  }

  const { data: our } = await db
    .from("calendar_appointments")
    .select("id")
    .eq("organization_id", credentialsLocal1.org_id)
    .gte("starts_at", new Date().toISOString())
    .order("starts_at")
    .limit(1)
    .maybeSingle();

  if (our) {
    const idour = (our as { id: string }).id;
    const lineour = page.getByTestId(`linha-${idour}`);
    if (await lineour.isVisible().catch(() => false)) {
      await expect(
        page.getByTestId(`cancelar-${idour}`),
        "«Cancelar» ficou desabilitado num agendamento NOSSO — o conserto da " +
          "ocupação do Google não pode desligar a ação de quem tem ação",
      ).toBeEnabled();
      await expect(
        page.getByTestId(`remarcar-${idour}`),
        "«Remarcar» ficou desabilitado num agendamento NOSSO",
      ).toBeEnabled();
    }
  }
});
