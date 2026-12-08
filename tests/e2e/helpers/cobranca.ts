import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";

import { expect, type APIRequestContext, type Page } from "./test";
import { testSupabaseCredentials } from "../../../scripts/lib/env-de-teste";

const credentials = testSupabaseCredentials();
export const db = createClient(credentials.url, credentials.serviceRole, { auth: { persistSession: false } });
export const password = `Local-${randomUUID()}!`;

export const BILLING_KEYS = [
  "MODULO_COBRANCA", "COBRANCA_PROVEDOR", "COBRANCA_TOLERANCIA_DIAS",
  "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "ASAAS_API_KEY", "ASAAS_WEBHOOK_TOKEN",
] as const;

export async function insert(table: string, value: Record<string, unknown>): Promise<string> {
  const { data: date, error } = await db.from(table).insert(value).select("id").single();
  if (error) throw error;
  return date.id as string;
}

export async function createPerson(label: string, suffix: string): Promise<{ id: string; email: string }> {
  const email = `cob-${label}-${suffix}@invariant.test`;
  const { data: date, error } = await db.auth.admin.createUser({ email, password: password, email_confirm: true });
  if (error || !date.user) throw error ?? new Error(`não criou ${label}`);
  return { id: date.user.id, email };
}

export async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 60_000 });
}

export async function organizationState(id: string): Promise<{ status: string; suspended_kind: string | null }> {
  const { data: date, error } = await db.from("organizations").select("status, suspended_kind").eq("id", id).single();
  if (error) throw error;
  return date as { status: string; suspended_kind: string | null };
}

export interface SubscriptionRow {
  estado: string; plano_id: string; plano_agendado_id: string | null; provedor: string | null; modo: string | null;
  provedor_cliente_id: string | null; provedor_assinatura_id: string | null; checkout_url: string | null; ultimo_aviso: string | null;
  cancela_no_fim: boolean;
}
export async function subscriptionFor(org: string): Promise<SubscriptionRow> {
  const { data: date, error } = await db.from("cobranca_assinaturas")
    .select("estado, plano_id, plano_agendado_id, provedor, modo, provedor_cliente_id, provedor_assinatura_id, checkout_url, ultimo_aviso, cancela_no_fim")
    .eq("organization_id", org).single();
  if (error) throw error;
  return date as SubscriptionRow;
}

export async function rollBack(org: string, fields: Record<string, string>): Promise<void> {
  const r = await db.from("cobranca_assinaturas").update(fields).eq("organization_id", org);
  if (r.error) throw r.error;
}
export const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
export const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

function secretInternal(): string {
  const secret = process.env.INTERNAL_CRON_SECRET || process.env.INTERNAL_SECRET;
  if (!secret) throw new Error("sem INTERNAL_CRON_SECRET/INTERNAL_SECRET no ambiente do e2e");
  return secret;
}

export async function drainUntil(request: APIRequestContext, label: string, ready: () => Promise<boolean>, ceilingMs = 150_000): Promise<void> {
  const limit = Date.now() + ceilingMs;
  while (!(await ready())) {
    if (Date.now() > limit) throw new Error(`${label}: não aconteceu em ${ceilingMs / 1000} s`);
    const r = await request.post("/api/v1/cron/event-log-drain", { headers: { authorization: `Bearer ${secretInternal()}` } });
    expect(r.status(), await r.text()).toBe(200);
    await new Promise((ok) => setTimeout(ok, 3_000));
  }
}

export async function runBillingCron(request: APIRequestContext): Promise<void> {
  const r = await request.post("/api/v1/cron/cobranca", { headers: { authorization: `Bearer ${secretInternal()}` } });
  expect(r.status(), await r.text()).toBe(200);
}

export async function outputsFor(org: string): Promise<{ llm: number; outbound: number }> {
  const llm = await db.from("llm_calls").select("id", { count: "exact", head: true }).eq("organization_id", org);
  if (llm.error) throw llm.error;
  const saida = await db.from("messages").select("id", { count: "exact", head: true }).eq("organization_id", org).eq("direction", "outbound");
  if (saida.error) throw saida.error;
  return { llm: llm.count ?? -1, outbound: saida.count ?? -1 };
}

export async function countAuditEntries(action: string, org: string): Promise<number> {
  const r = await db.from("api_audit_log").select("id", { count: "exact", head: true }).eq("action", action).eq("organization_id", org);
  if (r.error) throw r.error;
  return r.count ?? -1;
}

export type KeySnapshot = Array<Record<string, unknown>>;
export async function snapshotKeys(): Promise<KeySnapshot> {
  const r = await db.from("platform_config").select("*").in("chave", [...BILLING_KEYS]);
  if (r.error) throw r.error;
  return r.data as KeySnapshot;
}
export async function restoreKeys(photo: KeySnapshot): Promise<void> {
  const clears = await db.from("platform_config").delete().in("chave", [...BILLING_KEYS]);
  if (clears.error) throw clears.error;
  if (photo.length > 0) {
    const returns = await db.from("platform_config").insert(photo);
    if (returns.error) throw returns.error;
  }
}
