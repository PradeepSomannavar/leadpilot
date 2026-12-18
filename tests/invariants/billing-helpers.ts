import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { lastLine, sql } from "./gov-helpers";

const execFileP = promisify(execFile);
const container = process.env.TEST_DB_CONTAINER ?? "";


export function uuid(prefix: string, n: number): string {
  return `${prefix}-${String(n).padStart(12, "0")}`;
}

export function value(query: string): string {
  return lastLine(sql(query));
}

export function number(query: string): number {
  return Number(value(query));
}


export function errorFrom(script: string): string {
  try {
    sql(`\\set VERBOSITY verbose\n${script}`);
    return "";
  } catch (err) {
    return String((err as { stderr?: string }).stderr ?? err);
  }
}


export function asUser(user: string, command: string): string {
  return `set role authenticated;
select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', false);
${command};`;
}


export function asAnon(command: string): string {
  return `set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
${command};`;
}


export function asServer(command: string): string {
  return `set role service_role;
${command};`;
}


export function result(call: string): Record<string, unknown> {
  return JSON.parse(value(asServer(`select ${call}`))) as Record<string, unknown>;
}


export function billingKey(state: "ligado" | "desligado" | "ausente"): void {
  if (state === "ausente") {
    sql(`delete from public.platform_config where key = 'MODULE_BILLING';`);
    return;
  }
  const value = state === "ligado" ? "enabled" : "disabled";
  sql(`insert into public.platform_config (key, value) values ('MODULE_BILLING', '${value}')
         on conflict (key) do update set value = excluded.value;`);
}

export interface TestPlan {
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

export function createPlan(p: TestPlan): void {
  sql(`insert into public.cobranca_planos
         (id, nome, preco_cents, intervalo, trial_dias, max_assentos, max_canais, teto_ia_usd_cents, padrao_no_cadastro)
       values ('${p.id}', '${p.nome}', 4990, 'mes', ${p.trialDias ?? 14}, ${ouNulo(p.maxAssentos)},
               ${ouNulo(p.maxCanais)}, ${ouNulo(p.tetoIaUsdCents)}, ${p.padrao === true})
       on conflict (id) do nothing;`);
}


export function subscribe(org: string, plan: string): void {
  sql(`insert into public.cobranca_assinaturas (organization_id, plano_id) values ('${org}', '${plan}')
         on conflict (organization_id) do update set plano_id = excluded.plano_id;`);
}


export function createOrganization(id: string, slug: string, createdBy: string | null = null): void {
  sql(`insert into public.organizations (id, slug, legal_name, display_name, created_by)
         values ('${id}', '${slug}', '${slug}', '${slug}', ${createdBy === null ? "null" : `'${createdBy}'`})
         on conflict (id) do nothing;`);
}

export function createUsers(users: ReadonlyArray<readonly [id: string, email: string]>): void {
  sql(`insert into auth.users (id, email) values
       ${users.map(([id, email]) => `('${id}', '${email}')`).join(",\n       ")}
       on conflict do nothing;`);
}

export function makePlatformAdmin(user: string, scope: "full" | "support_readonly", grantedBy: string): void {
  sql(`insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason)
         values ('${user}', '${grantedBy}', '${scope}', false, 'fixture da cobrança (0510)')
         on conflict do nothing;`);
}


export function linkInsert(user: string, org: string, role = "agent"): string {
  return `insert into public.user_organizations (user_id, organization_id, role, accepted_at)
    values ('${user}', '${org}', '${role}', now())`;
}

export function link(user: string, org: string, role = "agent"): void {
  sql(`${linkInsert(user, org, role)};`);
}

export function occupiedSeats(org: string): number {
  return number(`select count(*) from public.user_organizations
                  where organization_id = '${org}' and revoked_at is null and not provisional_until_handover;`);
}


export function channelInsert(id: string, org: string, provider: "waha" | "wacalls" = "waha"): string {
  const suffix = id.slice(-12);
  return provider === "waha"
    ? `insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
         values ('${id}', '${org}', 'cob-${suffix}', '\\x00'::bytea)`
    : `insert into public.channel_sessions (id, organization_id, provider, wacalls_session_id, webhook_secret_encrypted)
         values ('${id}', '${org}', 'wacalls', 'wac-${suffix}', '\\x00'::bytea)`;
}

export function occupiedChannels(org: string): number {
  return number(`select count(*) from public.channel_sessions
                  where organization_id = '${org}' and archived_at is null and provider <> 'wacalls';`);
}

export function events(org: string, type: string): number {
  return number(`select count(*) from public.event_log where organization_id = '${org}' and event_type = '${type}';`);
}


export async function session(script: string): Promise<{ ok: boolean; saida: string }> {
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

export async function race(first: string, second: string) {
  const a = session(`begin; ${first}; select pg_sleep(2); commit;`);
  await new Promise((r) => setTimeout(r, 600));
  const b = session(`${second};`);
  return Promise.all([a, b]);
}


export async function isAnySessionWaitingForAdvisoryLock(limitMs = 5000): Promise<boolean> {
  const end = Date.now() + limitMs;
  while (Date.now() < end) {
    const n = number(`select count(*) from pg_stat_activity
                       where datname = current_database() and wait_event_type = 'Lock' and wait_event = 'advisory';`);
    if (n > 0) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}
