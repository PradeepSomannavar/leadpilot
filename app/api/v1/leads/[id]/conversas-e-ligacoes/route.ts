/**
 * GET /api/v1/leads/[id]/conversas-e-ligacoes — conversations and calls from
 * ALL of the customer's numbers (#3669, read slice 1).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

import { ALVO_DE_CONTATO, VINCULO_DE_CONTATO } from "../contatos-relacionados/route";

export const dynamic = "force-dynamic";

/** Total conversations and calls across the list (not per contact). */
export const LIMITE_PADRAO = 50;
export const TETO_DO_LIMITE = 100;

/** A person on the deal and the number they use to talk. */
export interface NumeroDoNegocio {
  contact_id: string;
  nome: string | null;
  /** Absent when anonymized: the LGPD cascade already redacted the number. */
  telefone?: string;
  papel: "principal" | "relacionado";
  /** Free-form link text ("buyer", "store landline"); `null` for the primary contact. */
  papel_do_vinculo: string | null;
}

/** A conversation from one of the numbers — the shortcut the salesperson needs. */
export interface ConversaDoNumero {
  id: string;
  contact_id: string;
  previa: string | null;
  ultima_em: string | null;
  nao_lidas: number;
}

/** A call from one of the numbers. */
export interface LigacaoDoNumero {
  id: string;
  contact_id: string;
  direcao: "inbound" | "outbound";
  /** `answered_at` exists: the call was answered (upstream's "missed" status). */
  atendida: boolean;
  /** Still ringing/connected — the list shows the state, it doesn't hide the row. */
  em_andamento: boolean;
  comecou_em: string;
  duracao_ms: number | null;
  motivo_do_fim: string | null;
}

export interface NumerosDoNegocio {
  numeros: NumeroDoNegocio[];
  conversas: ConversaDoNumero[];
  ligacoes: LigacaoDoNumero[];
}

interface RouteCtx {
  params: Promise<{ id: string }>;
}

interface LinhaDeContato {
  id: string;
  organization_id: string;
  name: string | null;
  display_name: string | null;
  phone_number: string | null;
  is_anonymized: boolean;
}

/** `metadata.papel` is free text, capped at 40 (same rule as POST). */
function papelDo(metadata: unknown): string | null {
  const bruto = (metadata as { papel?: unknown } | null | undefined)?.papel;
  return typeof bruto === "string" && bruto.trim() !== "" ? bruto.trim() : null;
}

function limiteDaQuery(raw: string | null): number {
  const n = Number(raw ?? LIMITE_PADRAO);
  if (!Number.isFinite(n)) return LIMITE_PADRAO;
  return Math.min(TETO_DO_LIMITE, Math.max(1, Math.trunc(n)));
}

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;

  const supabase = await createClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }
  const authUser = await loadAuthUser();
  const t = (texto: string) => traduzir(texto, authUser?.idioma ?? "en");

  const limite = limiteDaQuery(new URL(req.url).searchParams.get("limit"));

  // 1/5 — THE DEAL, through the caller's RLS. This row proves the organization.
  const { data: lead, error: leadErr } = await supabase
    .from("crm_leads")
    .select("id, organization_id, contact_id")
    .eq("id", leadId)
    .maybeSingle();
  if (leadErr) return fail("internal_error", leadErr.message, 500, { requestId });
  if (!lead) return fail("not_found", t("Deal not found."), 404, { requestId });
  const { organization_id: orgId, contact_id: principalId } = lead as {
    organization_id: string;
    contact_id: string | null;
  };

  // 2/5 — Related people (#1506/#3083), with an explicit organization filter.
  const { data: links, error: linksErr } = await supabase
    .from("crm_lead_links")
    .select("target_id, metadata")
    .eq("lead_id", leadId)
    .eq("organization_id", orgId)
    .eq("target_kind", ALVO_DE_CONTATO)
    .eq("link_kind", VINCULO_DE_CONTATO)
    // Explicit ordering: otherwise the screen's list would depend on the table's
    // physical order.
    .order("created_at", { ascending: true });
  if (linksErr) return fail("internal_error", linksErr.message, 500, { requestId });

  const vinculos = (links ?? []) as unknown as { target_id: string; metadata: unknown }[];
  const alvos = [...new Set([...(principalId ? [principalId] : []), ...vinculos.map((l) => l.target_id)])];

  // With no contact, the deal has no number — and without a number there is no conversation
  // or call to look up. Empty response, not 404: the deal exists.
  if (alvos.length === 0) {
    return ok<NumerosDoNegocio>({ numeros: [], conversas: [], ligacoes: [] }, {
      requestId,
      meta: { limite, tem_mais_conversas: false, tem_mais_ligacoes: false },
    });
  }

  // 3/5 — All people at once.
  const { data: contatos, error: contatosErr } = await supabase
    .from("contacts")
    .select("id, organization_id, name, display_name, phone_number, is_anonymized")
    .eq("organization_id", orgId)
    .in("id", alvos);
  if (contatosErr) return fail("internal_error", contatosErr.message, 500, { requestId });

  const porId = new Map<string, LinhaDeContato>();
  for (const c of (contatos ?? []) as unknown as LinhaDeContato[]) porId.set(c.id, c);

  const numeros: NumeroDoNegocio[] = [];
  const vistos = new Set<string>();
  const empurrar = (contactId: string, papel: "principal" | "relacionado", papelDoVinculo: string | null) => {
    if (vistos.has(contactId)) return;
    const contato = porId.get(contactId);
    // Deleted target (or another organization's forged link): without a contact row it isn't included
    // — and without inclusion, its id never goes into any conversation `.in()`.
    if (!contato || contato.organization_id !== orgId) return;
    vistos.add(contactId);
    const anonimizado = contato.is_anonymized === true;
    numeros.push({
      contact_id: contato.id,
      nome: nomeDoContato(contato),
      papel,
      papel_do_vinculo: papelDoVinculo,
      ...(!anonimizado && contato.phone_number ? { telefone: contato.phone_number } : {}),
    });
  };

  // Primary contact first: that's the card's number, and the screen opens on it.
  if (principalId) empurrar(principalId, "principal", null);
  for (const vinculo of vinculos) {
    empurrar(vinculo.target_id, "relacionado", papelDo(vinculo.metadata));
  }

  const ids = numeros.map((n) => n.contact_id);
  if (ids.length === 0) {
    return ok<NumerosDoNegocio>({ numeros: [], conversas: [], ligacoes: [] }, {
      requestId,
      meta: { limite, tem_mais_conversas: false, tem_mais_ligacoes: false },
    });
  }

  // 4/5 — ALL conversations for the numbers, in one query. `limit + 1` to
  // tell whether more exist without a `count(*)` (which would scan the whole table).
  const { data: conversasBrutas, error: conversasErr } = await supabase
    .from("conversations")
    .select("id, contact_id, last_message_preview, last_message_at, unread_count_for_assignee")
    .eq("organization_id", orgId)
    .in("contact_id", ids)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(limite + 1);
  if (conversasErr) return fail("internal_error", conversasErr.message, 500, { requestId });

  // 5/5 — ALL calls for the numbers, also in one query.
  const { data: ligacoesBrutas, error: ligacoesErr } = await supabase
    .from("voice_calls")
    .select("id, contact_id, direction, status, started_at, answered_at, duration_ms, end_reason")
    .eq("organization_id", orgId)
    .in("contact_id", ids)
    .order("started_at", { ascending: false })
    .limit(limite + 1);
  if (ligacoesErr) return fail("internal_error", ligacoesErr.message, 500, { requestId });

  const conversasTodas = (conversasBrutas ?? []) as unknown as {
    id: string;
    contact_id: string;
    last_message_preview: string | null;
    last_message_at: string | null;
    unread_count_for_assignee: number | null;
  }[];
  const ligacoesTodas = (ligacoesBrutas ?? []) as unknown as {
    id: string;
    contact_id: string;
    direction: string;
    status: string;
    started_at: string;
    answered_at: string | null;
    duration_ms: number | null;
    end_reason: string | null;
  }[];

  const conversas: ConversaDoNumero[] = conversasTodas.slice(0, limite).map((c) => ({
    id: c.id,
    contact_id: c.contact_id,
    previa: c.last_message_preview,
    ultima_em: c.last_message_at,
    nao_lidas: c.unread_count_for_assignee ?? 0,
  }));

  const ligacoes: LigacaoDoNumero[] = ligacoesTodas.slice(0, limite).map((l) => ({
    id: l.id,
    contact_id: l.contact_id,
    direcao: l.direction === "inbound" ? "inbound" : "outbound",
    atendida: l.answered_at !== null,
    em_andamento: l.status !== "ended",
    comecou_em: l.started_at,
    duracao_ms: l.duration_ms,
    motivo_do_fim: l.end_reason,
  }));

  return ok<NumerosDoNegocio>(
    { numeros, conversas, ligacoes },
    {
      requestId,
      meta: {
        limite,
        // The cap applies to the TOTAL: `limit` conversations and `limit` calls, not
        // `limit` per person.
        tem_mais_conversas: conversasTodas.length > limite,
        tem_mais_ligacoes: ligacoesTodas.length > limite,
      },
    },
  );
}
