/** O resumo da equipe LIDO DO MUNDO, no momento do disparo (#2642). */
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

/**
 * Contexto de um evento: o motor monta `lead` e `contact` (`buildContext`),
 * mas o tipo é `Record<string, unknown>` — então quem lê tem de estreitar com …
 */
export function leadDoContexto(bruto: unknown): (LeadDoResumo & { id: string }) | null {
  if (typeof bruto !== "object" || bruto === null) return null;
  const l = bruto as Record<string, unknown>;
  if (typeof l.id !== "string" || l.id === "") return null;
  return {
    id: l.id,
    value_cents: typeof l.value_cents === "number" ? l.value_cents : null,
    currency: typeof l.currency === "string" ? l.currency : null,
  };
}

export function contatoDoContexto(bruto: unknown): ContatoDoResumo | null {
  if (typeof bruto !== "object" || bruto === null) return null;
  const c = bruto as Record<string, unknown>;
  return {
    name: typeof c.name === "string" ? c.name : null,
    display_name: typeof c.display_name === "string" ? c.display_name : null,
    phone_number: typeof c.phone_number === "string" ? c.phone_number : null,
  };
}

/** `organizations.locale` pode trazer o que for; o catálogo decide o que é idioma. */
async function idiomaDaOrganizacao(admin: Admin, organizationId: string): Promise<Idioma> {
  const { data } = await admin.from("organizations").select("locale").eq("id", organizationId).maybeSingle();
  const bruto = (data as { locale?: string | null } | null)?.locale;
  return typeof bruto === "string" && (IDIOMAS as readonly string[]).includes(bruto)
    ? (bruto as Idioma)
    : "en";
}

/** `crm_lead_scores.ai_probability` — só o número (`integer`, 0 a 100). */
async function pontuacaoDoLead(admin: Admin, organizationId: string, leadId: string): Promise<number | null> {
  const { data } = await admin
    .from("crm_lead_scores")
    .select("ai_probability")
    .eq("organization_id", organizationId)
    .eq("lead_id", leadId)
    .maybeSingle();
  const numero = (data as { ai_probability?: number | null } | null)?.ai_probability;
  return typeof numero === "number" ? numero : null;
}

/** O resumo pronto, ou `null` quando o evento não traz negócio. */
export async function carregarResumoParaAEquipe(entrada: {
  admin: Admin;
  organizationId: string;
  /** `rule.name` — o nome que o operador deu à regra que disparou. */
  regra: string;
  /** O contexto cru do evento (`ctx.context`). */
  contexto: Record<string, unknown>;
}): Promise<string | null> {
  const { admin, organizationId, contexto } = entrada;
  const lead = leadDoContexto(contexto.lead);
  if (lead === null) return null;

  // Sem endereço público (o padrão `localhost`, o placeholder do build) não há
  // atalho: um link que não abre no celular é pior que nenhum.
  const base = env.NEXT_PUBLIC_APP_URL;
  return montarResumoParaAEquipe({
    idioma: await idiomaDaOrganizacao(admin, organizationId),
    regra: entrada.regra,
    lead,
    contato: contatoDoContexto(contexto.contact),
    pontuacao: await pontuacaoDoLead(admin, organizationId, lead.id),
    link: urlPublicaUsavel(base) ? linkDoNegocio(base, lead.id) : null,
  });
}
