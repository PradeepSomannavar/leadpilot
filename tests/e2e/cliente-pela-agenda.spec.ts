import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page, type TestInfo } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { escolherDiaDesenhado, irParaASemanaSeguinte } from "./helpers/agenda-semana-integra";

const credenciais = credenciaisSupabaseDeTeste();
const db = createClient(credenciais.url, credenciais.serviceRole, { auth: { persistSession: false } });
const senha = `Local-${randomUUID()}!`;

test.describe.configure({ timeout: 180_000 });

const orgs: string[] = [];
const usuarios: string[] = [];

async function inserir(tabela: string, valor: Record<string, unknown>): Promise<string> {
  const { data, error } = await db.from(tabela).insert(valor).select("id").single();
  if (error) throw error;
  return (data as { id: string }).id;
}

async function organizacaoDeTeste() {
  const email = `cliente-agenda-${randomUUID()}@invariant.test`;
  const { data, error } = await db.auth.admin.createUser({ email, password: senha, email_confirm: true });
  if (error || !data.user) throw error ?? new Error("usuário não criado");
  const usuario = data.user.id;
  usuarios.push(usuario);
  const org = await inserir("organizations", {
    slug: `cliente-agenda-${randomUUID()}`,
    display_name: "Estúdio Cliente pela Agenda",
    legal_name: "Estúdio Cliente pela Agenda",
    onboarded_at: new Date().toISOString(),
  });
  orgs.push(org);
  await inserir("user_organizations", {
    organization_id: org,
    user_id: usuario,
    role: "admin",
    accepted_at: new Date().toISOString(),
  });
  await inserir("calendar_event_types", {
    organization_id: org,
    name: "Sessão de estúdio",
    slug: "sessao-de-estudio",
    duration_minutes: 30,
    minimum_notice_minutes: 60,
    booking_window_days: 60,
    is_active: true,
    default_owner_user_id: usuario,
  });
  const jornada = await db.from("attendant_availability").upsert(
    {
      organization_id: org,
      user_id: usuario,
      is_available: true,
      schedule: {
        timezone: "America/Sao_Paulo",
        windows: [1, 2, 3, 4, 5].map((dow) => ({ dow, start: "09:00", end: "18:00" })),
      },
    },
    { onConflict: "organization_id,user_id" },
  );
  if (jornada.error) throw jornada.error;
  const contato = await inserir("contacts", {
    organization_id: org,
    name: "Bruna Tatuada",
    display_name: "Bruna Tatuada",
    source: "manual",
  });
  return { org, email, contato };
}

async function entrar(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(senha);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: 60_000 });
}

async function evidencia(page: Page, info: TestInfo, nome: string) {
  await page.screenshot({ path: info.outputPath(`${nome}.png`), fullPage: true });
}

/** A linha do contato na lista de Contatos. */
function linhaDoContato(page: Page) {
  return page.getByRole("row").filter({ hasText: "Bruna Tatuada" });
}

async function celulaDeTags(page: Page) {
  const cabecalhos = (await page.getByRole("columnheader").allInnerTexts()).map((c) => c.trim());
  const indice = cabecalhos.indexOf("Tags");
  expect(indice, `a lista de Contatos perdeu a coluna Tags: ${JSON.stringify(cabecalhos)}`).toBeGreaterThan(-1);
  return linhaDoContato(page).getByRole("cell").nth(indice);
}

test.afterAll(async () => {
  // Apagar a organização atravessa a cascata de todas as tabelas dela; sob carga
  // passou dos 30 s padrão do hook (medido numa rodada local).
  test.setTimeout(120_000);
  for (const org of orgs) {
    const r = await db.from("organizations").delete().eq("id", org);
    if (r.error) throw r.error;
  }
  for (const usuario of usuarios) {
    const r = await db.auth.admin.deleteUser(usuario);
    if (r.error) throw r.error;
  }
});

test("ligar 'Clientes pela agenda' transforma quem tem horário marcado em cliente, e só depois de ligar", async ({
  page,
}, info) => {
  const f = await organizacaoDeTeste();
  await entrar(page, f.email);

  // ── 1 · marca o horário PELA TELA, com a regra desligada ─────────────────
  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 30_000 });
  const dias = await irParaASemanaSeguinte(page);
  await page.getByRole("button", { name: /novo agendamento/i }).click();
  await expect(page.getByTestId("painel-de-marcacao")).toBeVisible({ timeout: 15_000 });
  const quem = page.getByTestId("quem-sera-atendido");
  await quem.click();
  await expect(page.getByRole("option", { name: "Bruna Tatuada" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("option", { name: "Bruna Tatuada" }).click();
  await page.getByRole("button", { name: /^Sessão de estúdio/ }).click();
  await escolherDiaDesenhado(page, dias);
  await page.locator('[data-testid^="horario-"]').first().click();
  const marcou = page.waitForResponse(
    (r) => r.url().includes("/api/v1/agenda/agendamentos") && r.request().method() === "POST",
  );
  await page.getByTestId("confirmar-marcacao").click();
  const resposta = await marcou;
  expect(resposta.ok(), `a marcação foi recusada: ${await resposta.text()}`).toBe(true);
  const { data: agendamento } = await db
    .from("calendar_appointments")
    .select("contact_id")
    .eq("organization_id", f.org)
    .single();
  expect(agendamento?.contact_id, "o horário nasceu sem o contato escolhido").toBe(f.contato);

  await page.goto("/app/contacts");
  await expect(linhaDoContato(page)).toBeVisible({ timeout: 30_000 });
  await expect(linhaDoContato(page).getByText("Client", { exact: true })).toHaveCount(0);
  const tagsDesligada = await celulaDeTags(page);
  await expect(tagsDesligada).toBeVisible();
  await expect(tagsDesligada.getByText("cliente", { exact: true })).toHaveCount(0);
  await evidencia(page, info, "1-contatos-regra-desligada");

  await page.goto(`/app/contacts/${f.contato}`);
  await expect(page.getByRole("heading", { name: "Bruna Tatuada" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("cliente", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Client since")).toHaveCount(0);

  // ── 3 · a porta: Configurações › Tipos de agendamento ───────────────────
  await page.goto("/app/settings");
  await page.getByRole("link", { name: /Tipos de agendamento/ }).first().click();
  await expect(page).toHaveURL(/\/app\/settings\/tenant\/agenda/, { timeout: 30_000 });
  await page.getByText("General calendar rules", { exact: true }).click();
  const secao = page.getByTestId("cliente-pela-agenda");
  await expect(secao).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("cliente-pela-agenda-estado")).toContainText("Desligado:");
  await secao.scrollIntoViewIfNeeded();
  await evidencia(page, info, "2-regra-desligada");

  await page.getByTestId("cliente-pela-agenda-interruptor").click();
  await expect(page.getByRole("alertdialog")).toContainText("Turn on clients by calendar?");
  await expect(page.getByRole("alertdialog")).toContainText("Desligar depois não tira a etiqueta de ninguém.");
  await evidencia(page, info, "3-confirmacao");
  await page.getByTestId("cliente-pela-agenda-confirmar").click();

  await expect(page.getByTestId("cliente-pela-agenda-resultado")).toHaveText(
    "1 contact got the “client” tag.",
    { timeout: 30_000 },
  );
  await expect(page.getByTestId("cliente-pela-agenda-estado")).toContainText("Ligado:");
  const interruptor = page.getByTestId("cliente-pela-agenda-interruptor");
  await expect(interruptor).toHaveAttribute("aria-checked", "true");
  // Medido, não olhado: o interruptor volta a responder depois de salvar (um
  // `disabled` preso pela transição deixaria a regra impossível de desligar).
  await expect(interruptor).toBeEnabled();
  const medida = await interruptor.evaluate((el) => ({
    opacidade: getComputedStyle(el).opacity,
    estado: el.getAttribute("data-state"),
  }));
  expect(medida).toEqual({ opacidade: "1", estado: "checked" });
  await evidencia(page, info, "4-regra-ligada");

  // ── 4 · ligada: selo, filtro, ficha e funil ─────────────────────────────
  await page.goto("/app/contacts");
  await expect(linhaDoContato(page).getByText("Client", { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Tag:/ }).click();
  // Checkbox (#1274): marca e NÃO fecha o menu; fecha-se para o gatilho sair
  // do aria-hidden que o Radix põe no resto da página.
  await page.getByRole("menuitemcheckbox", { name: "cliente", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Tag: cliente" })).toBeVisible();
  await expect(linhaDoContato(page)).toBeVisible({ timeout: 30_000 });
  await evidencia(page, info, "5-contatos-filtro-cliente");

  const { data: fatos } = await db
    .from("contacts")
    .select("first_service_at")
    .eq("id", f.contato)
    .single();
  const { data: horario } = await db
    .from("calendar_appointments")
    .select("created_at, starts_at")
    .eq("organization_id", f.org)
    .single();
  const desde = (fatos as { first_service_at: string | null } | null)?.first_service_at;
  const { created_at: combinado, starts_at: inicio } = horario as { created_at: string; starts_at: string };
  expect(desde, "ligada, o contato tem data de cliente").not.toBeNull();
  expect(new Date(desde!).getTime(), "a data é a do combinado").toBe(new Date(combinado).getTime());
  expect(new Date(desde!).getTime()).toBeLessThanOrEqual(Date.now());
  expect(new Date(inicio).getTime(), "controle: o horário é mesmo futuro").toBeGreaterThan(Date.now());

  await page.goto(`/app/contacts/${f.contato}`);
  await expect(page.getByText("Client since")).toBeVisible({ timeout: 30_000 });
  // O mesmo `dd/MM/yyyy` no fuso do navegador que a ficha usa.
  const [diaCombinado, diaDoHorario] = await page.evaluate(
    ([a, b]) =>
      [a, b].map((iso) => {
        const d = new Date(iso);
        const dois = (n: number) => String(n).padStart(2, "0");
        return `${dois(d.getDate())}/${dois(d.getMonth() + 1)}/${d.getFullYear()}`;
      }),
    [desde!, inicio] as const,
  );
  const fichaDeCliente = page.getByText("Client since").locator("xpath=..");
  await expect(fichaDeCliente).toContainText(diaCombinado!);
  await expect(fichaDeCliente).not.toContainText(diaDoHorario!);
  await evidencia(page, info, "6-ficha-cliente-desde");

  await page.goto("/app/kanban");
  const botaoDeClientes = page.locator('[data-testid^="clientes-"]').first();
  await expect(botaoDeClientes).toBeVisible({ timeout: 60_000 });
  await expect(botaoDeClientes).toContainText("Client pipeline");
  await expect(page.getByTestId("funis-rodape-clientes")).toBeVisible();
  await expect(page.getByTestId("funis-rodape-clientes")).toContainText(
    "Quem já tem atendimento marcado entra pelo funil de clientes.",
  );

  const idDoFunil = (await botaoDeClientes.getAttribute("data-testid"))!.replace(/^clientes-/, "");
  const marcouOFunil = page.waitForResponse(
    (r) => r.url().includes(`/api/v1/pipelines/${idDoFunil}`) && r.request().method() === "PATCH",
  );
  await botaoDeClientes.click();
  expect((await marcouOFunil).ok(), "marcar o funil de clientes foi recusado").toBe(true);
  await expect(page.getByTestId(`clientes-${idDoFunil}`)).toContainText("Stop being the client pipeline");

  await page.reload();
  const botaoRecarregado = page.getByTestId(`clientes-${idDoFunil}`);
  await expect(botaoRecarregado).toBeVisible({ timeout: 60_000 });
  await expect(botaoRecarregado).toContainText("Stop being the client pipeline");
  await expect(page.getByTestId(`abrir-${idDoFunil}`).getByText("Clients", { exact: true })).toBeVisible();
  await evidencia(page, info, "7-funis-com-funil-de-clientes");
});
