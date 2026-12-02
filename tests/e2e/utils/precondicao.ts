import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { credenciaisSupabaseDeTeste } from "../../../scripts/lib/env-de-teste";

const REPAIR = "pnpm exec tsx scripts/seed-e2e-system-update.ts";

let customer: SupabaseClient | null = null;

function service(): SupabaseClient {
  if (customer) return customer;
  const c = credenciaisSupabaseDeTeste();
  customer = createClient(c.url, c.serviceRole, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return customer;
}

async function idByEmail(email: string): Promise<string> {
  const svc = service();
  for (let page = 1; page <= 5; page++) {
    const { data: date, error } = await svc.auth.admin.listUsers({ page: page, perPage: 200 });
    if (error) throw new Error(`precondição: listUsers falhou (${error.message})`);
    const find = date.users.find((u) => u.email === email);
    if (find) return find.id;
    if (date.users.length < 200) break;
  }
  throw new Error(
    `precondição: usuário ${email} não existe neste banco. ` +
      `Rode: pnpm exec tsx scripts/seed-e2e-credentials.ts`,
  );
}

export async function afirmarAdminDeTenantPuro(email: string): Promise<void> {
  const userId = await idByEmail(email);
  const svc = service();
  const { count, error } = await svc
    .from("platform_admins")
    .select("user_id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("revoked_at", null);
  if (error) throw new Error(`precondição: consulta a platform_admins falhou (${error.message})`);

  if (count === null) {
    throw new Error(
      `precondição: platform_admins não devolveu contagem para ${email} — ` +
        `sem esse número a spec mediria a superfície errada sem saber.`,
    );
  }

  if (count !== 0) {
    throw new Error(
      `PRECONDIÇÃO VIOLADA: ${email} é dono do servidor (platform_admins, ${count} linha(s) ativa(s)).\n` +
        `Esta spec mede o produto de um ADMIN DE TENANT. Promovido, o usuário ganha as ` +
        `superfícies exclusivas do dono (/app/settings/atualizacao, /admin/*, updateBranding) ` +
        `e qualquer asserção que as toque passaria medindo o escape, não o papel.\n` +
        `Conserto: ${REPAIR}`,
    );
  }
}

export async function afirmarDonoDoServidor(email: string): Promise<void> {
  const userId = await idByEmail(email);
  const svc = service();
  const { count, error } = await svc
    .from("platform_admins")
    .select("user_id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("revoked_at", null);
  if (error) throw new Error(`precondição: consulta a platform_admins falhou (${error.message})`);

  if (count === null) {
    throw new Error(
      `precondição: platform_admins não devolveu contagem para ${email} — ` +
        `sem esse número a spec mediria a superfície errada sem saber.`,
    );
  }
  if (count > 0) return;

  const { error: errorInsert } = await svc.from("platform_admins").insert({
    user_id: userId,
    granted_by: userId,
    reason: "precondição e2e — dono do servidor para a bateria do painel da instalação",
  } as never);
  if (errorInsert) {
    throw new Error(
      `PRECONDIÇÃO NÃO SATISFEITA: ${email} não é dono do servidor e a promoção falhou ` +
        `(${errorInsert.message}). Esta spec mede o painel da INSTALAÇÃO, que só o dono ` +
        `alcança. Conserto manual: ${REPAIR}`,
    );
  }
}
