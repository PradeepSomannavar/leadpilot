import type { SupabaseClient } from "@supabase/supabase-js";

import { marcaDaSaida } from "@/lib/branding/saida";
import type { TextoDoAviso } from "@/lib/cobranca/avisos";
import { sendEmail } from "@/lib/email/roteador";
import { buildEmailDaCobranca } from "@/lib/email/templates/cobranca";
import { env } from "@/lib/env";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";

const base = () => (env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "");

async function emailsOf(admin: SupabaseClient, ids: readonly string[], strict = false): Promise<string[]> {
  const readItems = await Promise.all(
    ids.map(async (id) => {
      const { data, error } = await admin.auth.admin.getUserById(id);
      if (error && strict) throw new Error(`unreadable admin email (${error.code ?? error.status ?? "sem_codigo"})`);
      return data.user?.email ?? null;
    }),
  );
  return [...new Set(readItems.filter((e): e is string => typeof e === "string" && e.includes("@")))];
}

export async function emailsDosAdmins(
  admin: SupabaseClient,
  orgId: string,
  {
    semProvisorio: withoutProvisional = false,
    exceto: except = [],
    estrito: strictLocal = false,
  }: { semProvisorio?: boolean; exceto?: readonly string[]; estrito?: boolean } = {},
): Promise<string[]> {
  let query = admin
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", orgId)
    .eq("role", "admin")
    .is("revoked_at", null);
  if (withoutProvisional) query = query.eq("provisional_until_handover", false);
  const { data, error } = await query.order("created_at");
  if (error) throw new Error(`unreadable admins (${error.code ?? "sem_codigo"})`);
  const ids = ((data ?? []) as Array<{ user_id: string }>).map((l) => l.user_id);
  return emailsOf(admin, ids.filter((id) => !except.includes(id)), strictLocal);
}

export async function emailDoAdminDaEmpresa(admin: SupabaseClient, orgId: string): Promise<string | null> {
  const { data, error } = await admin.from("platform_admins").select("user_id").is("revoked_at", null);
  if (error) throw new Error(`unreadable owners (${error.code ?? "sem_codigo"})`);
  const owners = ((data ?? []) as Array<{ user_id: string }>).map((l) => l.user_id);
  return (await emailsDosAdmins(admin, orgId, { semProvisorio: true, exceto: owners, estrito: true }))[0] ?? null;
}

async function sendToEach(
  toLocal: readonly string[],
  email: { subject: string; html: string; text: string },
  fromName: string,
  context: Record<string, unknown>,
): Promise<void> {
  for (const to of toLocal) {
    const r = await sendEmail({ to, subject: email.subject, html: email.html, text: email.text, fromName, tags: [{ name: "tipo", value: "cobranca" }] });
    if (!r.ok) logger.warn("cobranca.email_nao_saiu", { ...context, erro: r.error ?? "desconhecido", via: r.via ?? null });
  }
}

export async function enviarAvisoAosAdmins(
  admin: SupabaseClient,
  org: { id: string; idioma: Idioma },
  textLocal: TextoDoAviso,
  linkOfPayment: string | null,
): Promise<void> {
  try {
    const toLocal2 = await emailsDosAdmins(admin, org.id);
    if (toLocal2.length === 0) return;
    const t = (s: string) => traduzir(s, org.idioma);
    const brand = await marcaDaSaida(org.id, { semMemo: true });
    const email = buildEmailDaCobranca({
      titulo: textLocal.titulo,
      corpo: textLocal.corpo,
      marca: brand,
      idioma: org.idioma,
      botao: linkOfPayment
        ? { rotulo: t("Pay now"), href: linkOfPayment }
        : { rotulo: t("Open plan and billing"), href: `${base()}/app/settings/billing` },
      rodape: t("You receive this alert because you manage this company."),
    });
    await sendToEach(toLocal2, email, brand.nome, { organization_id: org.id });
  } catch (e) {
    logger.warn("cobranca.email_nao_saiu", { organization_id: org.id, erro: e instanceof Error ? e.message : "desconhecido" });
  }
}

export async function avisarTrocaDeChave(admin: SupabaseClient, o: { antigo: string | null; novo: string }): Promise<void> {
  try {
    const { data, error } = await admin.from("platform_admins").select("user_id").eq("scope", "full").is("revoked_at", null);
    if (error) throw new Error(`unreadable owners (${error.code ?? "sem_codigo"})`);
    const toLocal3 = await emailsOf(admin, ((data ?? []) as Array<{ user_id: string }>).map((l) => l.user_id));
    if (toLocal3.length === 0) return;
    const brandLocal = await marcaDaSaida(null, { semMemo: true });
    const title = o.antigo
      ? `The installation's billing key was changed (…${o.antigo} → …${o.novo})`
      : `The installation's billing key was connected (…${o.novo})`;
    const email = buildEmailDaCobranca({
      titulo: title,
      corpo: "If it wasn't you, go to Admin › Billing › Connection and connect the right key now.",
      marca: brandLocal,
      idioma: "en",
      botao: { rotulo: "Open Billing", href: `${base()}/admin/cobranca` },
      rodape: "You're receiving this notice because you administer this installation.",
    });
    await sendToEach(toLocal3, email, brandLocal.nome, { destino: "donos_da_instalacao" });
  } catch (e) {
    logger.warn("cobranca.email_nao_saiu", { destino: "donos_da_instalacao", erro: e instanceof Error ? e.message : "desconhecido" });
  }
}
