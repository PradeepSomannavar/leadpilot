import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { lastLine, sql } from "./gov-helpers";

const execFileP = promisify(execFile);
const container = process.env.TEST_DB_CONTAINER ?? "";


export function uuid(prefix: string, n: number): string {
  return `${prefix}-${String(n).padStart(12, "0")}`;
}

export function valor(query: string): string {
  return lastLine(sql(query));
}

export function numero(query: string): number {
  return Number(valor(query));
}


export function erroDe(script: string): string {
  try {
    sql(`\\set VERBOSITY verbose\n${script}`);
    return "";
  } catch (err) {
    return String((err as { stderr?: string }).stderr ?? err);
  }
}


export function comoUsuario(user: string, command: string): string {
  return `set role authenticated;
select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', false);
${command};`;
}


export function comoAnon(command: string): string {
  return `set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
${command};`;
}


export function comoServidor(command: string): string {
  return `set role service_role;
${command};`;
}


export function resultado(call: string): Record<string, unknown> {
  return JSON.parse(valor(comoServidor(`select ${call}`))) as Record<string, unknown>;
}


export function chaveDeCobranca(state: "ligado" | "desligado" | "ausente"): void {
  if (state === "ausente") {
    sql(`delete from public.platform_config where chave = 'MODULO_COBRANCA';`);
    return;
  }
  sql(`insert into public.platform_config (chave, valor) values ('MODULO_COBRANCA', '${state}')
         on conflict (chave) do update set valor = excluded.valor;`);
}

export interface PlanoDeTeste {
  id: string;
  nome: string;
  maxAssentos?: number;
  maxCanais?: number;
  tetoIaUsdCents?: number;
  trialDias?: number;
  padrao?: boolean;
}

function ouNulo(v: number | undefined): string {
  return v === undefined ? "null" : String(v);
}

export function criarPlano(p: PlanoDeTeste): void {
  sql(`insert into public.cobranca_planos
         (id, nome, preco_cents, intervalo, trial_dias, max_assentos, max_canais, teto_ia_usd_cents, padrao_no_cadastro)
       values ('${p.id}', '${p.nome}', 4990, 'mes', ${p.trialDias ?? 14}, ${ouNulo(p.maxAssentos)},
               ${ouNulo(p.maxCanais)}, ${ouNulo(p.tetoIaUsdCents)}, ${p.padrao === true})
       on conflict (id) do nothing;`);
}


export function assinar(org: string, plan: string): void {
  sql(`insert into public.cobranca_assinaturas (organization_id, plano_id) values ('${org}', '${plan}')
         on conflict (organization_id) do update set plano_id = excluded.plano_id;`);
}


export function criarOrg(id: string, slug: string, createdBy: string | null = null): void {
  sql(`insert into public.organizations (id, slug, legal_name, display_name, created_by)
         values ('${id}', '${slug}', '${slug}', '${slug}', ${createdBy === null ? "null" : `'${createdBy}'`})
         on conflict (id) do nothing;`);
}

export function criarUsuarios(users: ReadonlyArray<readonly [id: string, email: string]>): void {
  sql(`insert into auth.users (id, email) values
       ${users.map(([id, email]) => `('${id}', '${email}')`).join(",\n       ")}
       on conflict do nothing;`);
}

export function tornarPlatformAdmin(user: string, scope: "full" | "support_readonly", grantedBy: string): void {
  sql(`insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason)
         values ('${user}', '${grantedBy}', '${scope}', false, 'fixture da cobrança (0510)')
         on conflict do nothing;`);
}


export function insercaoDeVinculo(user: string, org: string, role = "agent"): string {
  return `insert into public.user_organizations (user_id, organization_id, role, accepted_at)
    values ('${user}', '${org}', '${role}', now())`;
}

export function vincular(user: string, org: string, role = "agent"): void {
  sql(`${insercaoDeVinculo(user, org, role)};`);
}

export function assentosOcupados(org: string): number {
  return numero(`select count(*) from public.user_organizations
                  where organization_id = '${org}' and revoked_at is null and not provisional_until_handover;`);
}


export function insercaoDeCanal(id: string, org: string, provider: "waha" | "wacalls" = "waha"): string {
  const suffix = id.slice(-12);
  return provider === "waha"
    ? `insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
         values ('${id}', '${org}', 'cob-${suffix}', '\\x00'::bytea)`
    : `insert into public.channel_sessions (id, organization_id, provider, wacalls_session_id, webhook_secret_encrypted)
         values ('${id}', '${org}', 'wacalls', 'wac-${suffix}', '\\x00'::bytea)`;
}

export function canaisOcupados(org: string): number {
  return numero(`select count(*) from public.channel_sessions
                  where organization_id = '${org}' and archived_at is null and provider <> 'wacalls';`);
}

export function eventos(org: string, type: string): number {
  return numero(`select count(*) from public.event_log where organization_id = '${org}' and event_type = '${type}';`);
}


export async function sessao(script: string): Promise<{ ok: boolean; saida: string }> {
  try {
    const { stdout } = await execFileP(
      "docker",
      ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres",
       "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-tA", "-c", script],
      { encoding: "utf8" },
    );
    return { ok: true, saida: stdout };
  } catch (error) {
    const e = error as { stderr?: string; message?: string };
    return { ok: false, saida: e.stderr ?? e.message ?? "" };
  }
}

export async function corrida(first: string, second: string) {
  const a = sessao(`begin; ${first}; select pg_sleep(2); commit;`);
  await new Promise((r) => setTimeout(r, 600));
  const b = sessao(`${second};`);
  return Promise.all([a, b]);
}


export async function alguemEsperaTravaConsultiva(limitMs = 5000): Promise<boolean> {
  const end = Date.now() + limitMs;
  while (Date.now() < end) {
    const n = numero(`select count(*) from pg_stat_activity
                       where datname = current_database() and wait_event_type = 'Lock' and wait_event = 'advisory';`);
    if (n > 0) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}
