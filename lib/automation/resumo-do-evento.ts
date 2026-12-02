
import type { SupabaseClient } from "@supabase/supabase-js";

import { env } from "@/lib/env";
import { linkDoNegocio, urlPublicaUsavel } from "@/lib/escalacao/url-publica";
import { IDIOMAS, type Idioma } from "@/lib/i18n/idiomas";

import {
  montarResumoParaAEquipe,
  type ContatoDoResumo,
  type LeadDoResumo,
} from "./resumo-para-a-equipe";

type Admin = SupabaseClient;


export function leadDoContexto(raw: unknown): (LeadDoResumo & { id: string }) | null {
  if (typeof raw !== "object" || raw === null) return null;
  const l = raw as Record<string, unknown>;
  if (typeof l.id !== "string" || l.id === "") return null;
  return {
    id: l.id,
    value_cents: typeof l.value_cents === "number" ? l.value_cents : null,
    currency: typeof l.currency === "string" ? l.currency : null,
  };
}

export function contatoDoContexto(raw: unknown): ContatoDoResumo | null {
  if (typeof raw !== "object" || raw === null) return null;
  const c = raw as Record<string, unknown>;
  return {
    name: typeof c.name === "string" ? c.name : null,
    display_name: typeof c.display_name === "string" ? c.display_name : null,
    phone_number: typeof c.phone_number === "string" ? c.phone_number : null,
  };
}


async function organizationLanguage(admin: Admin, organizationId: string): Promise<Idioma> {
  const { data } = await admin.from("organizations").select("locale").eq("id", organizationId).maybeSingle();
  const raw = (data as { locale?: string | null } | null)?.locale;
  return typeof raw === "string" && (IDIOMAS as readonly string[]).includes(raw)
    ? (raw as Idioma)
    : "en";
}


async function leadScore(admin: Admin, organizationId: string, leadId: string): Promise<number | null> {
  const { data } = await admin
    .from("crm_lead_scores")
    .select("ai_probability")
    .eq("organization_id", organizationId)
    .eq("lead_id", leadId)
    .maybeSingle();
  const number = (data as { ai_probability?: number | null } | null)?.ai_probability;
  return typeof number === "number" ? number : null;
}


export async function carregarResumoParaAEquipe(entry: {
  admin: Admin;
  organizationId: string;

  regra: string;

  contexto: Record<string, unknown>;
}): Promise<string | null> {
  const { admin, organizationId, contexto: context } = entry;
  const lead = leadDoContexto(context.lead);
  if (lead === null) return null;



  const base = env.NEXT_PUBLIC_APP_URL;
  return montarResumoParaAEquipe({
    idioma: await organizationLanguage(admin, organizationId),
    regra: entry.regra,
    lead,
    contato: contatoDoContexto(context.contact),
    pontuacao: await leadScore(admin, organizationId, lead.id),
    link: urlPublicaUsavel(base) ? linkDoNegocio(base, lead.id) : null,
  });
}
