import { randomUUID } from "node:crypto";

import { test, expect } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

const URL_SUPABASE = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const svc = createClient(URL_SUPABASE, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});

const SENHA = "CadastroSemConfirmar!2026#Deskcomm";
const NOME_DA_EMPRESA = "Plata Iphones E2E";

/** Usuários e organizações criados pela jornada — limpos no fim. */
const usuariosCriados: string[] = [];
const orgsCriadas: string[] = [];

test.beforeAll(async () => {
  const r = await fetch(`${URL_SUPABASE}/auth/v1/settings`, {
    headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
  });
  const settings = (await r.json()) as { mailer_autoconfirm?: boolean };
  // Sem a precondição, TODOS os casos abaixo passariam pelo caminho de sempre e
  // a spec ficaria verde sem ter medido nada do defeito.
  expect(
    settings.mailer_autoconfirm,
    "precondição ausente: o provedor local ainda exige confirmação de e-mail " +
      "(GOTRUE_MAILER_AUTOCONFIRM=false). Ver o cabeçalho desta spec.",
  ).toBe(true);
});

test.afterAll(async () => {
  for (const id of orgsCriadas) {
    await svc.from("user_organizations").delete().eq("organization_id", id);
    await svc.from("crm_stages").delete().eq("organization_id", id);
    await svc.from("crm_pipelines").delete().eq("organization_id", id);
    await svc.from("organizations").delete().eq("id", id);
  }
  for (const id of usuariosCriados) await svc.auth.admin.deleteUser(id);
});

async function idDoUsuario(email: string): Promise<string> {
  const { data } = await svc.auth.admin.listUsers();
  const u = data.users.find((x) => x.email === email);
  if (!u) throw new Error(`usuário ${email} não chegou ao banco`);
  usuariosCriados.push(u.id);
  return u.id;
}

test("⭐ o cadastro não manda esperar um e-mail que não vai chegar", async ({ page }) => {
  const email = `sem-confirmar-${randomUUID().slice(0, 8)}@qa.local`;

  await page.goto("/signup");
  await page.locator("#org_name").fill(NOME_DA_EMPRESA);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(SENHA);
  await page.locator("#password_confirm").fill(SENHA);
  await page.getByRole("button", { name: /criar conta/i }).click();

  // A saída, e não a sala de espera.
  await expect(page).toHaveURL(/\/get-started/, { timeout: 30_000 });
  await expect(
    page.getByText(/Enviamos um link de confirmação/i),
    "a instrução impossível continuou na tela",
  ).toHaveCount(0);

  // O nome que ela digitou no cadastro chega preenchido — não se pede duas
  // vezes o dado que o sistema já tem.
  await expect(page.getByLabel(/Nome da empresa/i)).toHaveValue(NOME_DA_EMPRESA);

  // E a jornada CONCLUI: chegar à tela não é o conserto, sair do beco é.
  const idUsuario = await idDoUsuario(email);
  await page.getByRole("button", { name: /Continuar para o onboarding/i }).click();
  await expect(page).toHaveURL(/\/onboarding\/welcome/, { timeout: 40_000 });

  const { data: vinculo, error: vinculoError } = await svc
    .from("user_organizations")
    .select("organization_id, role, organizations!user_organizations_organization_id_fkey(display_name)")
    .eq("user_id", idUsuario)
    .maybeSingle();
  expect(vinculoError, "a consulta do vínculo precisa ser válida, sem embed ambíguo").toBeNull();
  expect(vinculo, "a tela navegou sem provisionar organização nenhuma").not.toBeNull();
  const v = vinculo as unknown as {
    organization_id: string;
    role: string;
    organizations: { display_name: string } | { display_name: string }[];
  };
  orgsCriadas.push(v.organization_id);
  expect(v.role).toBe("admin");
  const org = Array.isArray(v.organizations) ? v.organizations[0] : v.organizations;
  expect(org?.display_name).toBe(NOME_DA_EMPRESA);
});

test("⭐ quem se cadastra POR UM CONVITE vai aceitá-lo, não abrir empresa própria", async ({
  page,
}) => {
  const { data: org, error } = await svc
    .from("organizations")
    .insert({
      slug: `convite-sem-confirmar-${randomUUID().slice(0, 8)}`,
      display_name: "Empresa Que Convidou",
      legal_name: "Empresa Que Convidou",
      status: "active",
    })
    .select("id")
    .single();
  if (error || !org) throw error ?? new Error("sem organização que convida");
  orgsCriadas.push(org.id as string);

  const email = `convidado-sem-confirmar-${randomUUID().slice(0, 8)}@qa.local`;
  // O mesmo token que o convite real emite — assinado com o INTERNAL_SECRET do
  // `.env.e2e`, que o runner publica no ambiente deste processo.
  const { signInviteToken } = await import("@/lib/auth/invite-token");
  const token = signInviteToken({
    invite_id: randomUUID(),
    email,
    organization_id: org.id as string,
    role: "agent",
    exp: Math.floor(Date.now() / 1000) + 3600,
  });

  await page.goto(`/signup?invite=${encodeURIComponent(token)}`);
  await page.locator("#password").fill(SENHA);
  await page.locator("#password_confirm").fill(SENHA);
  await page.getByRole("button", { name: /criar conta/i }).click();

  await expect(page).toHaveURL(/\/team\/accept-invite\//, { timeout: 30_000 });
  await idDoUsuario(email);
});
