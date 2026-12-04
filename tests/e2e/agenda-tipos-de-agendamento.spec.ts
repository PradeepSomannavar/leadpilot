import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect } from "./helpers/test";

const root = path.resolve(__dirname, "../..");

test.describe.configure({ timeout: 120_000 });

interface credentials {
  org_id: string;
  password: string;
  users: Record<string, { email: string } | undefined>;
  agenda?: { tipo_nome: string; tipo_slug: string };
}

function readcredentials(): credentials {
  const p = path.join(root, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  if (!c.agenda) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-agenda.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  }
  return c;
}

async function signIn(page: import("@playwright/test").Page, credentialsLocal1: credentials) {
  const user = credentialsLocal1.users.manager;
  if (!user) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

test("I get to the types by CLICKING on the menu, and the list shows what there is", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);

  await page.goto("/app/settings");
  const item = page.getByRole("link", { name: /Tipos de agendamento/ }).first();
  await expect(item, "a tela não aparece no hub de Configurações").toBeVisible({ timeout: 20_000 });
  await item.click();

  await expect(page).toHaveURL(/\/app\/settings\/tenant\/agenda/, { timeout: 20_000 });
  await expect(page.getByTestId("tipos-de-agendamento-config")).toBeVisible();
  await expect(
    page.getByTestId("lista-de-tipos").getByRole("listitem").first(),
    "a lista veio vazia — a organização de teste tem tipos semeados",
  ).toBeVisible({ timeout: 15_000 });
});

test("I create a responsible type, and it becomes bookable in the Agenda", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);
  await page.goto("/app/settings/tenant/agenda");
  await expect(page.getByTestId("tipos-de-agendamento-config")).toBeVisible({ timeout: 20_000 });

  const name = `Retorno E2E ${Date.now().toString().slice(-6)}`;

  await page.getByTestId("abrir-novo-tipo").click();
  await expect(page.getByTestId("form-novo-tipo")).toBeVisible();
  await page.getByTestId("novo-tipo-nome").fill(name);
  await page.getByTestId("novo-tipo-categoria").selectOption("retorno");
  await page.getByTestId("novo-tipo-duracao").fill("15");

  const owner = page.getByTestId("novo-tipo-dono");
  const options = await owner.locator("option").count();
  expect(options, "o seletor de responsável não listou ninguém — não há o que escolher").toBeGreaterThan(1);
  await owner.selectOption({ index: 1 });

  await page.getByTestId("salvar-novo-tipo").click();

  const line = page.getByTestId("lista-de-tipos").getByRole("listitem").filter({ hasText: name });
  await expect(line, "criei o tipo e ele não apareceu na lista").toBeVisible({ timeout: 20_000 });
  await expect(line).toContainText("15 min");
  await expect(
    line.getByText("sem responsável"),
    "criei COM responsável e a lista diz que está sem",
  ).toHaveCount(0);

  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /novo agendamento/i }).click();
  await expect(page.getByTestId("tipos-de-agendamento")).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByRole("button", { name: new RegExp(`^${name}`) }),
    "o tipo foi criado em Configurações e não apareceu na tela de marcar — " +
      "configurar e usar ficaram em mundos separados",
  ).toBeVisible({ timeout: 15_000 });
});

test("the type is BORN with a responsible person — and whoever chooses 'Define later' receives the output", async ({
  page,
}) => {
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);
  await page.goto("/app/settings/tenant/agenda");
  await expect(page.getByTestId("tipos-de-agendamento-config")).toBeVisible({ timeout: 20_000 });

  const withowner = `Nasce Com Dono E2E ${Date.now().toString().slice(-6)}`;
  await page.getByTestId("abrir-novo-tipo").click();
  await page.getByTestId("novo-tipo-nome").fill(withowner);
  await page.getByTestId("salvar-novo-tipo").click();

  const linewithowner = page
    .getByTestId("lista-de-tipos")
    .getByRole("listitem")
    .filter({ hasText: withowner });
  await expect(linewithowner).toBeVisible({ timeout: 20_000 });
  await expect(
    linewithowner.getByText("sem responsável"),
    "criei um tipo sem mexer no seletor e ele nasceu órfão — é exatamente o defeito D6",
  ).toHaveCount(0);

  await linewithowner.getByRole("button", { name: "Edit" }).click();
  const selector = page.getByTestId(/^editar-dono-/).first();
  await expect(selector).toBeVisible({ timeout: 15_000 });
  const labels = await selector.locator("option").allInnerTexts();
  const deperson = labels.filter((r) => r !== "No owner");
  expect(deperson.length, "o seletor não oferece pessoa nenhuma").toBeGreaterThan(0);
  expect(
    deperson.every((r) => /^[0-9a-f]{8} · \w+$/.test(r.trim())),
    `o seletor ainda rotula por fragmento de UUID: ${JSON.stringify(deperson)}`,
  ).toBe(false);

  const withoutowner = `Definir Depois E2E ${Date.now().toString().slice(-6)}`;
  await page.goto("/app/settings/tenant/agenda");
  await page.getByTestId("abrir-novo-tipo").click();
  await page.getByTestId("novo-tipo-nome").fill(withoutowner);
  await page.getByTestId("novo-tipo-dono").selectOption({ index: 0 });
  await page.getByTestId("salvar-novo-tipo").click();

  const linewithoutowner = page
    .getByTestId("lista-de-tipos")
    .getByRole("listitem")
    .filter({ hasText: withoutowner });
  await expect(linewithoutowner).toBeVisible({ timeout: 20_000 });

  const notice = linewithoutowner.getByText("sem responsável");
  await expect(notice, "escolhi 'Definir depois' e a tela não avisou").toBeVisible();

  await notice.click();
  const selectorOfOrphan = linewithoutowner.getByTestId(/^editar-dono-/).first();
  await expect(
    selectorOfOrphan,
    "cliquei no aviso e ele não abriu nada — continua acusando sem oferecer caminho",
  ).toBeVisible({ timeout: 15_000 });

  await selectorOfOrphan.selectOption({ index: 1 });
  await linewithoutowner.getByTestId(/^salvar-/).first().click();
  await expect(
    linewithoutowner.getByText("sem responsável"),
    "defini o responsável pelo caminho que a tela ofereceu e o aviso continuou lá",
  ).toHaveCount(0, { timeout: 20_000 });

  await page.screenshot({ path: "evidence/calendario/d6-tipo-com-responsavel.png", fullPage: true });
});

test("deactivating removes the type from the marking screen, and reactivating brings it back", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);
  await page.goto("/app/settings/tenant/agenda");
  await expect(page.getByTestId("tipos-de-agendamento-config")).toBeVisible({ timeout: 20_000 });

  const name = `Temporario E2E ${Date.now().toString().slice(-6)}`;
  await page.getByTestId("abrir-novo-tipo").click();
  await page.getByTestId("novo-tipo-nome").fill(name);
  await page.getByTestId("salvar-novo-tipo").click();

  const line = page.getByTestId("lista-de-tipos").getByRole("listitem").filter({ hasText: name });
  await expect(line).toBeVisible({ timeout: 20_000 });

  await line.getByRole("button", { name: "Disable" }).click();

  await expect(
    line,
    "o tipo sumiu da lista ao desativar — desativar não é apagar",
  ).toBeVisible({ timeout: 20_000 });
  await expect(line).toContainText("desativado");
  await expect(
    line.getByRole("button", { name: "Reactivate" }),
    "desativei e não há caminho de volta",
  ).toBeVisible();

  await page.goto("/app/agenda");
  await page.getByRole("button", { name: /novo agendamento/i }).click();
  await expect(page.getByTestId("tipos-de-agendamento")).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByRole("button", { name: new RegExp(`^${name}`) }),
    "tipo desativado continua oferecido para marcar",
  ).toHaveCount(0);

  await page.goto("/app/settings/tenant/agenda");
  await expect(page.getByTestId("tipos-de-agendamento-config")).toBeVisible({ timeout: 20_000 });
  await line.getByRole("button", { name: "Reactivate" }).click();

  await expect(
    line.getByText("desativado"),
    "cliquei em Reativar e o tipo continua marcado como desativado",
  ).toHaveCount(0, { timeout: 20_000 });
  await expect(
    line.getByRole("button", { name: "Disable" }),
    "o tipo voltou mas a lista não oferece desligar de novo",
  ).toBeVisible();

  await page.goto("/app/agenda");
  await page.getByRole("button", { name: /novo agendamento/i }).click();
  await expect(page.getByTestId("tipos-de-agendamento")).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByRole("button", { name: new RegExp(`^${name}`) }),
    "reativei o tipo e ele não voltou para a tela de marcar",
  ).toHaveCount(1);
});

test("I turn on the appointment notification on the screen, and it stays on", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);
  await page.goto("/app/settings/tenant/agenda");
  await expect(page.getByTestId("tipos-de-agendamento-config")).toBeVisible({ timeout: 20_000 });

  const name = `Lembrete E2E ${Date.now().toString().slice(-6)}`;
  await page.getByTestId("abrir-novo-tipo").click();
  await page.getByTestId("novo-tipo-nome").fill(name);
  await page.getByTestId("salvar-novo-tipo").click();

  const line = page.getByTestId("lista-de-tipos").getByRole("listitem").filter({ hasText: name });
  await expect(line).toBeVisible({ timeout: 20_000 });

  await expect(
    line.getByTestId(/^lembrete-ligado-/),
    "o tipo nasceu com o aviso LIGADO — ninguém escolheu isso",
  ).toHaveCount(0);

  await line.getByRole("button", { name: "Edit" }).click();
  const box = line.getByTestId(/^editar-lembrete-[0-9a-f]/).first();
  const minutes = line.getByTestId(/^editar-lembrete-minutos-/).first();
  await expect(box).toBeVisible({ timeout: 15_000 });

  await expect(
    minutes,
    "o campo de minutos está ativo com o aviso desligado — controle decorativo",
  ).toBeDisabled();

  await box.check();
  await expect(minutes, "marquei o aviso e o campo continuou travado").toBeEnabled();
  await line.getByTestId(/^editar-lembrete-unidade-/).first().selectOption("minutos");
  await minutes.fill("60");
  await line.getByTestId(/^salvar-/).first().click();

  await expect(
    line.getByTestId(/^lembrete-ligado-/),
    "liguei o aviso e a lista não conta isso — quem olha a tela não sabe que mensagem vai sair",
  ).toBeVisible({ timeout: 20_000 });
  await expect(line).toContainText("60 min");

  await page.reload();
  const after = page.getByTestId("lista-de-tipos").getByRole("listitem").filter({ hasText: name });
  await expect(
    after.getByTestId(/^lembrete-ligado-/),
    "o aviso voltou desligado depois de recarregar — não chegou ao banco",
  ).toBeVisible({ timeout: 20_000 });
  await expect(after).toContainText("60 min");

  await after.getByRole("button", { name: "Edit" }).click();
  const text = after.getByTestId(/^editar-lembrete-texto-/).first();
  await expect(text).toBeEnabled();
  await text.fill("Oi {{nome}}, te espero {{dia}} às {{hora}}.");
  await after.getByTestId(/^salvar-/).first().click();

  await expect(after).toContainText("custom text", { timeout: 20_000 });
  await page.reload();
  const recorded = page.getByTestId("lista-de-tipos").getByRole("listitem").filter({ hasText: name });
  await expect(recorded).toContainText("custom text", { timeout: 20_000 });
  await recorded.getByRole("button", { name: "Edit" }).click();
  await expect(recorded.getByTestId(/^editar-lembrete-texto-/).first()).toHaveValue(
    "Oi {{nome}}, te espero {{dia}} às {{hora}}.",
  );

  await page.screenshot({ path: "evidence/calendario/lembrete-ligado.png", fullPage: true });
});


test("I choose the reminder channel, reload and return to automatic", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  const local = credenciaisSupabaseDeTeste();
  const db = createClient(local.url, local.serviceRole, { auth: { persistSession: false } });
  const id = randomUUID();
  const created = await db.from("channel_sessions").insert({
    id, organization_id: credentialsLocal1.org_id, waha_session_name: `remetente-${id}`,
    display_name: "Remetente da agenda E2E", webhook_secret_encrypted: "\\x00", status: "WORKING",
  });
  if (created.error) throw created.error;
  const name = `Canal lembrete ${id.slice(0, 8)}`;
  try {
    await signIn(page, credentialsLocal1);
    await page.goto("/app/settings/tenant/agenda");
    await page.getByTestId("abrir-novo-tipo").click();
    await page.getByTestId("novo-tipo-nome").fill(name);
    await page.getByTestId("salvar-novo-tipo").click();
    const line = page.getByTestId("lista-de-tipos").getByRole("listitem").filter({ hasText: name });
    await expect(line).toBeVisible();
    await line.getByRole("button", { name: "Edit", exact: true }).click();
    const channel = line.getByTestId(/^editar-lembrete-canal-/);
    await expect(channel).toBeDisabled();
    await line.getByTestId(/^editar-lembrete-[0-9a-f]/).first().check();
    await expect(channel).toBeEnabled();
    await channel.selectOption(id);
    await line.getByTestId(/^salvar-/).first().click();
    await expect(line.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await page.reload();
    await line.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(channel).toHaveValue(id);
    const persistido = await db.from("calendar_event_types").select("reminder_channel_session_id")
      .eq("organization_id", credentialsLocal1.org_id).eq("name", name).single();
    if (persistido.error) throw persistido.error;
    expect(persistido.data.reminder_channel_session_id).toBe(id);
    await page.screenshot({ path: "evidence/calendario/remetente-do-lembrete.png", fullPage: true });
    await channel.selectOption("");
    await line.getByTestId(/^salvar-/).first().click();
    await expect(line.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await page.reload();
    await line.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(channel).toHaveValue("");
    const limpo = await db.from("calendar_event_types").select("reminder_channel_session_id")
      .eq("organization_id", credentialsLocal1.org_id).eq("name", name).single();
    if (limpo.error) throw limpo.error;
    expect(limpo.data.reminder_channel_session_id).toBeNull();
  } finally {
    const type = await db.from("calendar_event_types").delete().eq("organization_id", credentialsLocal1.org_id).eq("name", name);
    if (type.error) throw type.error;
    const channel = await db.from("channel_sessions").delete().eq("organization_id", credentialsLocal1.org_id).eq("id", id);
    if (channel.error) throw channel.error;
  }
});
