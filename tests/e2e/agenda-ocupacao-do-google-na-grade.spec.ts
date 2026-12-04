import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { test, expect, type Page } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

import { irParaASemanaSeguinte } from "./helpers/agenda-semana-integra";

const blockOfGoogle = (page: Page) => page.locator('[data-origem="google_sync"]');

const chipOfGoogleNomonth = (page: Page) =>
  page.locator('[data-testid^="chip-mes-"][data-origem="google_sync"]');

const root = path.resolve(__dirname, "../..");

const TITULOSIGILOSO = "Sessao de terapia QUARTA 15h consultorio";
const EMAILDAaccount = "agenda-pessoal-qa@gmail.com";

interface credentials {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string } | undefined>;
  agenda?: { tipo_id: string; tipo_nome: string; contato_id: string };
}

function readcredentials(): credentials {
  const p = path.join(root, ".e2e-creds.json");
  if (!fs.existsSync(p))
    throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  if (!c.agenda) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-agenda.ts"], { stdio: "inherit", cwd: root });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  }
  if (!c.agenda) throw new Error("seed-e2e-agenda não gravou o bloco `agenda`");
  return c;
}

function admin() {
  const c = credenciaisSupabaseDeTeste();
  return createClient(c.url, c.serviceRole, { auth: { persistSession: false } });
}

async function signIn(page: Page, credentialsLocal1: credentials) {
  const user = credentialsLocal1.users.manager;
  if (!user) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 25_000 });
}

async function connectionOfGoogle(orgId: string, userId: string): Promise<string> {
  const db = admin();
  const { data: existing } = await db
    .from("calendar_connections")
    .select("id")
    .eq("organization_id", orgId)
    .eq("user_id", userId)
    .eq("account_email", EMAILDAaccount)
    .maybeSingle();
  if (existing) return (existing as { id: string }).id;
  const { data: date, error: errorr } = await db
    .from("calendar_connections")
    .insert({
      organization_id: orgId,
      user_id: userId,
      provider: "google_calendar",
      account_email: EMAILDAaccount,
      status: "healthy",
    } as never)
    .select("id")
    .single();
  if (errorr) throw new Error(`calendar_connections: ${errorr.message}`);
  return (date as { id: string }).id;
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

test.describe("Google's occupation of the calendar grid", () => {
  test("is designed, just says “Busy”, and does not leak the title of the event", async ({ page }) => {
    const credentialsLocal1 = readcredentials();
    const owner = credentialsLocal1.users.agent!;
    await signIn(page, credentialsLocal1);

    const days = await irParaASemanaSeguinte(page);
    const target = days[3]!;
    const starts = await instanteNoday(page, target, 15);
    const ends = await instanteNoday(page, target, 16);

    const connectionId = await connectionOfGoogle(credentialsLocal1.org_id, owner.id);
    const db = admin();
    await db
      .from("calendar_external_events")
      .delete()
      .eq("organization_id", credentialsLocal1.org_id)
      .eq("external_event_id", "qa-visual-ocupacao");
    const { data: event, error: errorr } = await db
      .from("calendar_external_events")
      .insert({
        organization_id: credentialsLocal1.org_id,
        connection_id: connectionId,
        external_calendar_id: "primary",
        external_event_id: "qa-visual-ocupacao",
        title: TITULOSIGILOSO,
        starts_at: starts,
        ends_at: ends,
        status: "confirmed",
        transparency: "opaque",
      } as never)
      .select("id")
      .single();
    if (errorr) throw new Error(`calendar_external_events: ${errorr.message}`);
    const eventId = (event as { id: string }).id;
    expect(eventId, "o evento externo não ganhou id").toBeTruthy();

    await page.reload();
    await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 25_000 });
    const daysafter = await irParaASemanaSeguinte(page);
    expect(daysafter, "a semana desenhada mudou entre as duas passadas").toContain(target);

    const block = blockOfGoogle(page);
    await expect(
      block,
      "a ocupação vinda do Google não foi desenhada na grade depois do refetch",
    ).toBeVisible({ timeout: 20_000 });

    const box = await block.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { w: r.width, h: r.height, top: r.top };
    });
    expect(box.w, "o bloco tem largura zero — está no DOM e não na tela").toBeGreaterThan(20);
    expect(box.h, "a altura do bloco não corresponde a uma hora de grade").toBeGreaterThan(40);

    await expect(block).toContainText(/ocupado/i);
    await expect(block).toHaveAttribute("data-origem", "google_sync");
    expect(
      await page.content(),
      "o título do evento do Google VAZOU para o DOM da tela de trabalho",
    ).not.toContain(TITULOSIGILOSO);
    const label = (await block.getAttribute("aria-label")) ?? "";
    expect(label, "o rótulo acessível não avisa que a origem é o Google").toMatch(
      /ocupado na agenda do google/i,
    );
    expect(label, "o rótulo acessível carrega o título do evento").not.toContain(TITULOSIGILOSO);

    await expect(block, "o bloco do Google aceita clique").toBeDisabled();
    await expect(block).toHaveAttribute("data-arrastavel", "false");

    await page.screenshot({
      path: path.join(root, "evidence/agenda-ocupacao-google-desenhada.png"),
      fullPage: false,
    });
  });

  test("survives week switch and month view", async ({ page }) => {
    const credentialsLocal1 = readcredentials();
    const owner = credentialsLocal1.users.agent!;
    await signIn(page, credentialsLocal1);

    const days = await irParaASemanaSeguinte(page);
    const target = days[3]!;
    const starts = await instanteNoday(page, target, 15);
    const ends = await instanteNoday(page, target, 16);
    const connectionId = await connectionOfGoogle(credentialsLocal1.org_id, owner.id);
    const db = admin();
    await db
      .from("calendar_external_events")
      .delete()
      .eq("organization_id", credentialsLocal1.org_id)
      .eq("external_event_id", "qa-visual-ocupacao");
    const { data: event, error: errorr } = await db
      .from("calendar_external_events")
      .insert({
        organization_id: credentialsLocal1.org_id,
        connection_id: connectionId,
        external_calendar_id: "primary",
        external_event_id: "qa-visual-ocupacao",
        title: TITULOSIGILOSO,
        starts_at: starts,
        ends_at: ends,
        status: "confirmed",
        transparency: "opaque",
      } as never)
      .select("id")
      .single();
    if (errorr) throw new Error(`calendar_external_events: ${errorr.message}`);
    const eventId = (event as { id: string }).id;
    expect(eventId, "o evento externo não ganhou id").toBeTruthy();

    await page.reload();
    await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 25_000 });
    await irParaASemanaSeguinte(page);
    await expect(blockOfGoogle(page)).toBeVisible({ timeout: 20_000 });

    await page.getByTestId("periodo-seguinte").click();
    await expect(blockOfGoogle(page)).toHaveCount(0, { timeout: 15_000 });
    await page.getByTestId("periodo-anterior").click();
    await expect(
      blockOfGoogle(page),
      "o bloco do Google sumiu ao voltar para a semana dele — o refetch o apagou",
    ).toBeVisible({ timeout: 20_000 });

    await page.getByTestId("visao-mes").click();
    await expect(
      chipOfGoogleNomonth(page),
      "a ocupação do Google não aparece na visão Mês",
    ).toBeVisible({ timeout: 20_000 });
    await expect(chipOfGoogleNomonth(page)).toContainText(/ocupado/i);
    expect(
      await page.content(),
      "o título do evento do Google VAZOU na visão Mês",
    ).not.toContain(TITULOSIGILOSO);

    await page.screenshot({
      path: path.join(root, "evidence/agenda-ocupacao-google-mes.png"),
      fullPage: false,
    });
  });

  test("It doesn't ruin our schedule, which is still alive on the same screen", async ({ page }) => {
    const credentialsLocal1 = readcredentials();
    const owner = credentialsLocal1.users.agent!;
    await signIn(page, credentialsLocal1);

    const days = await irParaASemanaSeguinte(page);
    const target = days[3]!;
    const db = admin();
    const connectionId = await connectionOfGoogle(credentialsLocal1.org_id, owner.id);

    await db
      .from("calendar_external_events")
      .delete()
      .eq("organization_id", credentialsLocal1.org_id)
      .eq("external_event_id", "qa-visual-ocupacao");
    const { data: event } = await db
      .from("calendar_external_events")
      .insert({
        organization_id: credentialsLocal1.org_id,
        connection_id: connectionId,
        external_calendar_id: "primary",
        external_event_id: "qa-visual-ocupacao",
        title: TITULOSIGILOSO,
        starts_at: await instanteNoday(page, target, 15),
        ends_at: await instanteNoday(page, target, 16),
        status: "confirmed",
        transparency: "opaque",
      } as never)
      .select("id")
      .single();
    expect((event as { id: string } | null)?.id, "o evento externo não ganhou id").toBeTruthy();

    await db
      .from("calendar_appointments")
      .delete()
      .eq("organization_id", credentialsLocal1.org_id)
      .eq("title", "Compromisso nosso QA");
    const { data: our, error: errorrour } = await db
      .from("calendar_appointments")
      .insert({
        organization_id: credentialsLocal1.org_id,
        event_type_id: credentialsLocal1.agenda!.tipo_id,
        title: "Compromisso nosso QA",
        starts_at: await instanteNoday(page, target, 10),
        ends_at: await instanteNoday(page, target, 11),
        time_zone: "America/Sao_Paulo",
        status: "confirmed",
        owner_user_id: owner.id,
        contact_id: credentialsLocal1.agenda!.contato_id,
      } as never)
      .select("id")
      .single();
    if (errorrour) throw new Error(`calendar_appointments: ${errorrour.message}`);
    const ourId = (our as { id: string }).id;

    await page.reload();
    await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 25_000 });
    await irParaASemanaSeguinte(page);

    const ofGoogle = blockOfGoogle(page);
    const my = page.getByTestId(`agendamento-${ourId}`);
    await expect(ofGoogle).toBeVisible({ timeout: 20_000 });
    await expect(my, "o nosso agendamento sumiu da grade").toBeVisible({ timeout: 20_000 });

    await expect(ofGoogle).toBeDisabled();
    await expect(my, "o nosso agendamento nasceu inerte junto com o do Google").toBeEnabled();
    await expect(my).toHaveAttribute("data-origem", "ui");
    await expect(
      my,
      "o nosso agendamento perdeu o arraste — a origem contaminou o que era nosso",
    ).toHaveAttribute("data-arrastavel", "true");
    await expect(ofGoogle).toHaveAttribute("data-arrastavel", "false");
    await expect(my).toContainText(/compromisso nosso qa/i);

    await page.screenshot({
      path: path.join(root, "evidence/agenda-nosso-x-google.png"),
      fullPage: false,
    });
  });
});
