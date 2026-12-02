import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page, type TestInfo } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { escolherDiaDesenhado, irParaASemanaSeguinte } from "./helpers/agenda-semana-integra";

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, { auth: { persistSession: false } });
const password = `Local-${randomUUID()}!`;

test.describe.configure({ timeout: 180_000 });

const orgs: string[] = [];
const users: string[] = [];

async function insert(table: string, value: Record<string, unknown>): Promise<string> {
  const { data: date, error } = await db.from(table).insert(value).select("id").single();
  if (error) throw error;
  return (date as { id: string }).id;
}

async function organizationOfTeste() {
  const email = `cliente-agenda-${randomUUID()}@invariant.test`;
  const { data: date, error } = await db.auth.admin.createUser({ email, password: password, email_confirm: true });
  if (error || !date.user) throw error ?? new Error("usuário não criado");
  const user = date.user.id;
  users.push(user);
  const org = await insert("organizations", {
    slug: `cliente-agenda-${randomUUID()}`,
    display_name: "Estúdio Cliente pela Agenda",
    legal_name: "Estúdio Cliente pela Agenda",
    onboarded_at: new Date().toISOString(),
  });
  orgs.push(org);
  await insert("user_organizations", {
    organization_id: org,
    user_id: user,
    role: "admin",
    accepted_at: new Date().toISOString(),
  });
  await insert("calendar_event_types", {
    organization_id: org,
    name: "Sessão de estúdio",
    slug: "sessao-de-estudio",
    duration_minutes: 30,
    minimum_notice_minutes: 60,
    booking_window_days: 60,
    is_active: true,
    default_owner_user_id: user,
  });
  const journey = await db.from("attendant_availability").upsert(
    {
      organization_id: org,
      user_id: user,
      is_available: true,
      schedule: {
        timezone: "America/Sao_Paulo",
        windows: [1, 2, 3, 4, 5].map((dow) => ({ dow, start: "09:00", end: "18:00" })),
      },
    },
    { onConflict: "organization_id,user_id" },
  );
  if (journey.error) throw journey.error;
  const contact = await insert("contacts", {
    organization_id: org,
    name: "Bruna Tatuada",
    display_name: "Bruna Tatuada",
    source: "manual",
  });
  return { org, email, contato: contact };
}

async function signIn(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: 60_000 });
}

async function evidence(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
}

function rowOfContact(page: Page) {
  return page.getByRole("row").filter({ hasText: "Bruna Tatuada" });
}

async function celulaOfTags(page: Page) {
  const headers = (await page.getByRole("columnheader").allInnerTexts()).map((c) => c.trim());
  const index = headers.indexOf("Tags");
  expect(index, `a lista de Contatos perdeu a coluna Tags: ${JSON.stringify(headers)}`).toBeGreaterThan(-1);
  return rowOfContact(page).getByRole("cell").nth(index);
}

test.afterAll(async () => {
  test.setTimeout(120_000);
  for (const org of orgs) {
    const r = await db.from("organizations").delete().eq("id", org);
    if (r.error) throw r.error;
  }
  for (const user of users) {
    const r = await db.auth.admin.deleteUser(user);
    if (r.error) throw r.error;
  }
});

test("calling 'Customers by appointment' turns anyone who has an appointment into a customer, and only after calling", async ({
  page,
}, info) => {
  const f = await organizationOfTeste();
  await signIn(page, f.email);

  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 30_000 });
  const days = await irParaASemanaSeguinte(page);
  await page.getByRole("button", { name: /novo agendamento/i }).click();
  await expect(page.getByTestId("painel-de-marcacao")).toBeVisible({ timeout: 15_000 });
  const who = page.getByTestId("quem-sera-atendido");
  await who.click();
  await expect(page.getByRole("option", { name: "Bruna Tatuada" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("option", { name: "Bruna Tatuada" }).click();
  await page.getByRole("button", { name: /^Sessão de estúdio/ }).click();
  await escolherDiaDesenhado(page, days);
  await page.locator('[data-testid^="horario-"]').first().click();
  const marked = page.waitForResponse(
    (r) => r.url().includes("/api/v1/agenda/agendamentos") && r.request().method() === "POST",
  );
  await page.getByTestId("confirmar-marcacao").click();
  const response = await marked;
  expect(response.ok(), `a marcação foi recusada: ${await response.text()}`).toBe(true);
  const { data: appointment } = await db
    .from("calendar_appointments")
    .select("contact_id")
    .eq("organization_id", f.org)
    .single();
  expect(appointment?.contact_id, "o horário nasceu sem o contato escolhido").toBe(f.contato);

  await page.goto("/app/contacts");
  await expect(rowOfContact(page)).toBeVisible({ timeout: 30_000 });
  await expect(rowOfContact(page).getByText("Client", { exact: true })).toHaveCount(0);
  const tagsDisabled = await celulaOfTags(page);
  await expect(tagsDisabled).toBeVisible();
  await expect(tagsDisabled.getByText("cliente", { exact: true })).toHaveCount(0);
  await evidence(page, info, "1-contatos-regra-desligada");

  await page.goto(`/app/contacts/${f.contato}`);
  await expect(page.getByRole("heading", { name: "Bruna Tatuada" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("cliente", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Client since")).toHaveCount(0);

  await page.goto("/app/settings");
  await page.getByRole("link", { name: /Tipos de agendamento/ }).first().click();
  await expect(page).toHaveURL(/\/app\/settings\/tenant\/agenda/, { timeout: 30_000 });
  await page.getByText("General calendar rules", { exact: true }).click();
  const section = page.getByTestId("cliente-pela-agenda");
  await expect(section).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("cliente-pela-agenda-estado")).toContainText("Desligado:");
  await section.scrollIntoViewIfNeeded();
  await evidence(page, info, "2-regra-desligada");

  await page.getByTestId("cliente-pela-agenda-interruptor").click();
  await expect(page.getByRole("alertdialog")).toContainText("Turn on clients by calendar?");
  await expect(page.getByRole("alertdialog")).toContainText("Desligar depois não tira a etiqueta de ninguém.");
  await evidence(page, info, "3-confirmacao");
  await page.getByTestId("cliente-pela-agenda-confirmar").click();

  await expect(page.getByTestId("cliente-pela-agenda-resultado")).toHaveText(
    "1 contact got the “client” tag.",
    { timeout: 30_000 },
  );
  await expect(page.getByTestId("cliente-pela-agenda-estado")).toContainText("Ligado:");
  const switchValue = page.getByTestId("cliente-pela-agenda-interruptor");
  await expect(switchValue).toHaveAttribute("aria-checked", "true");
  await expect(switchValue).toBeEnabled();
  const measurement = await switchValue.evaluate((el) => ({
    opacidade: getComputedStyle(el).opacity,
    estado: el.getAttribute("data-state"),
  }));
  expect(measurement).toEqual({ opacidade: "1", estado: "checked" });
  await evidence(page, info, "4-regra-ligada");

  await page.goto("/app/contacts");
  await expect(rowOfContact(page).getByText("Client", { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Tag:/ }).click();
  await page.getByRole("menuitemcheckbox", { name: "cliente", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Tag: cliente" })).toBeVisible();
  await expect(rowOfContact(page)).toBeVisible({ timeout: 30_000 });
  await evidence(page, info, "5-contatos-filtro-cliente");

  const { data: facts } = await db
    .from("contacts")
    .select("first_service_at")
    .eq("id", f.contato)
    .single();
  const { data: schedule } = await db
    .from("calendar_appointments")
    .select("created_at, starts_at")
    .eq("organization_id", f.org)
    .single();
  const since = (facts as { first_service_at: string | null } | null)?.first_service_at;
  const { created_at: combined, starts_at: start } = schedule as { created_at: string; starts_at: string };
  expect(since, "ligada, o contato tem data de cliente").not.toBeNull();
  expect(new Date(since!).getTime(), "a data é a do combinado").toBe(new Date(combined).getTime());
  expect(new Date(since!).getTime()).toBeLessThanOrEqual(Date.now());
  expect(new Date(start).getTime(), "controle: o horário é mesmo futuro").toBeGreaterThan(Date.now());

  await page.goto(`/app/contacts/${f.contato}`);
  await expect(page.getByText("Client since")).toBeVisible({ timeout: 30_000 });
  const [dayCombined, dayOfSchedule] = await page.evaluate(
    ([a, b]) =>
      [a, b].map((iso) => {
        const d = new Date(iso);
        const two = (n: number) => String(n).padStart(2, "0");
        return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()}`;
      }),
    [since!, start] as const,
  );
  const fichaOfCustomer = page.getByText("Client since").locator("xpath=..");
  await expect(fichaOfCustomer).toContainText(dayCombined!);
  await expect(fichaOfCustomer).not.toContainText(dayOfSchedule!);
  await evidence(page, info, "6-ficha-cliente-desde");

  await page.goto("/app/kanban");
  const buttonOfCustomers = page.locator('[data-testid^="clientes-"]').first();
  await expect(buttonOfCustomers).toBeVisible({ timeout: 60_000 });
  await expect(buttonOfCustomers).toContainText("Client pipeline");
  await expect(page.getByTestId("funis-rodape-clientes")).toBeVisible();
  await expect(page.getByTestId("funis-rodape-clientes")).toContainText(
    "Quem já tem atendimento marcado entra pelo funil de clientes.",
  );

  const idOfPipeline = (await buttonOfCustomers.getAttribute("data-testid"))!.replace(/^clientes-/, "");
  const markedPipeline = page.waitForResponse(
    (r) => r.url().includes(`/api/v1/pipelines/${idOfPipeline}`) && r.request().method() === "PATCH",
  );
  await buttonOfCustomers.click();
  expect((await markedPipeline).ok(), "marcar o funil de clientes foi recusado").toBe(true);
  await expect(page.getByTestId(`clientes-${idOfPipeline}`)).toContainText("Stop being the client pipeline");

  await page.reload();
  const buttonRecarregado = page.getByTestId(`clientes-${idOfPipeline}`);
  await expect(buttonRecarregado).toBeVisible({ timeout: 60_000 });
  await expect(buttonRecarregado).toContainText("Stop being the client pipeline");
  await expect(page.getByTestId(`abrir-${idOfPipeline}`).getByText("Clients", { exact: true })).toBeVisible();
  await evidence(page, info, "7-funis-com-funil-de-clientes");
});
