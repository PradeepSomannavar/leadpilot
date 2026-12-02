import type { SupabaseClient } from "@supabase/supabase-js";

import {
  lerTelefoneDeFichaVazia,
  registrarTelefoneAplicadoNaTimeline,
} from "@/lib/contacts/telefone-aplicado";
import { logger } from "@/lib/logger";
import { PHONE_REGEX } from "@/lib/schemas/contacts";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizePhoneBR } from "@/lib/webhooks/inbound";

export const CAMPOS_PROPONIVEIS = ["email", "name", "phone_number", "birthdate"] as const;
export type CampoProponivel = (typeof CAMPOS_PROPONIVEIS)[number];

export type MotivoSemProposta =
  | "contato_nao_encontrado"
  | "contato_anonimizado"
  | "valor_invalido"
  | "valor_igual_ao_atual"
  | "ja_existe_proposta"
  | "erro";

export type ResultadoDaProposta =
  | { criada: true; id: string; valorAnterior: string | null }
  | { criada: false; motivo: MotivoSemProposta; detalhe?: string }
  | { criada: false; motivo: "aplicado_automaticamente"; telefone: string };

export interface DadosDaProposta {
  organizationId: string;
  contactId: string;
  campo: CampoProponivel;
  valor: string;
  trecho?: string | null;
  conversationId?: string | null;
  messageId?: string | null;
  agentId?: string | null;
  diasDePrazo?: number;
}

const DEADLINE_DEFAULT_DAYS = 7;

export function valorAceitavel(field: CampoProponivel, value: string): boolean {
  const v = value.trim();
  if (v === "" || v.length > 200) return false;

  if (field === "email") {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  }
  if (field === "phone_number") {
    const digits = v.replace(/\D/g, "");
    return digits.length >= 8 && digits.length <= 15;
  }
  if (field === "birthdate") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m) return false;
    const [, a, mo, d] = m;
    const year = Number(a);
    const month = Number(mo);
    const day = Number(d);
    const data = new Date(Date.UTC(year, month - 1, day));
    const exists =
      data.getUTCFullYear() === year && data.getUTCMonth() === month - 1 && data.getUTCDate() === day;
    return exists && data.getTime() <= Date.now();
  }
  return v.length >= 2 && !/^\d+$/.test(v);
}

/**
 * O telefone que a pessoa escreveu, em **E.164** — ou `null` quando não dá
 * para gravar com segurança (issue #2593).
 */
export function telefoneE164(valueLocal: string): string | null {
  const e164 = normalizePhoneBR(valueLocal);
  if (!e164 || !PHONE_REGEX.test(e164)) return null;
  return e164;
}

function normalize(fieldLocal: CampoProponivel, valueLocal2: string): string {
  const v = valueLocal2.trim();
  if (fieldLocal === "email") return v.toLowerCase();
  if (fieldLocal === "phone_number") return `+${v.replace(/\D/g, "")}`;
  return v;
}

export async function proporDadoDoContato(
  db: SupabaseClient,
  dataLocal: DadosDaProposta,
): Promise<ResultadoDaProposta> {
  const { organizationId, contactId, campo: fieldLocal2 } = dataLocal;

  if (!valorAceitavel(fieldLocal2, dataLocal.valor)) {
    return { criada: false, motivo: "valor_invalido" };
  }
  const valueLocal3 = normalize(fieldLocal2, dataLocal.valor);

  const { data: contact, error: errorContact } = await db
    .from("contacts")
    .select("id,is_anonymized,email,name,phone_number,birthdate,consent")
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();

  if (errorContact) return { criada: false, motivo: "erro", detalhe: errorContact.message.slice(0, 120) };
  if (!contact) return { criada: false, motivo: "contato_nao_encontrado" };

  if ((contact as { is_anonymized?: boolean }).is_anonymized === true) {
    return { criada: false, motivo: "contato_anonimizado" };
  }

  const current = ((contact as Record<string, unknown>)[fieldLocal2] as string | null) ?? null;
  if (current !== null && normalize(fieldLocal2, current) === valueLocal3) {
    return { criada: false, motivo: "valor_igual_ao_atual" };
  }

  if (fieldLocal2 === "phone_number" && !current?.trim()) {
    const e164 = telefoneE164(dataLocal.valor);
    if (e164 && (await lerTelefoneDeFichaVazia(db, organizationId))) {
      const stored = await savePhoneOfRecordEmpty(db, {
        organizationId,
        contactId,
        telefone: e164,
        consentAtual: ((contact as Record<string, unknown>).consent as Record<string, unknown> | null) ?? null,
      });
      if (stored) {
        await registrarTelefoneAplicadoNaTimeline(db, {
          organizationId,
          contactId,
          telefone: e164,
          agentId: dataLocal.agentId ?? null,
          trecho: dataLocal.trecho ?? null,
        });
        return { criada: false, motivo: "aplicado_automaticamente", telefone: e164 };
      }
    }
  }

  const expiresIn = new Date(
    Date.now() + (dataLocal.diasDePrazo ?? DEADLINE_DEFAULT_DAYS) * 24 * 3600_000,
  ).toISOString();

  const { data: created, error } = await db
    .from("contact_field_proposals")
    .insert({
      organization_id: organizationId,
      contact_id: contactId,
      campo: fieldLocal2,
      valor_proposto: valueLocal3,
      valor_anterior: current,
      trecho: dataLocal.trecho ?? null,
      conversation_id: dataLocal.conversationId ?? null,
      message_id: dataLocal.messageId ?? null,
      proposed_by_agent_id: dataLocal.agentId ?? null,
      expires_at: expiresIn,
    })
    .select("id")
    .single();

  if (error) {
    if ((error as { code?: string }).code === "23505") {
      return { criada: false, motivo: "ja_existe_proposta" };
    }
    return { criada: false, motivo: "erro", detalhe: error.message.slice(0, 120) };
  }

  return { criada: true, id: (created as { id: string }).id, valorAnterior: current };
}

async function savePhoneOfRecordEmpty(
  db: SupabaseClient,
  p: {
    organizationId: string;
    contactId: string;
    telefone: string;
    consentAtual: Record<string, unknown> | null;
  },
): Promise<boolean> {
  const { data, error } = await db
    .from("contacts")
    .update({
      phone_number: p.telefone,
      consent: {
        ...(p.consentAtual ?? {}),
        transactional: {
          granted: true,
          granted_at: new Date().toISOString(),
          source: "provided by the data subject in a conversation; applied automatically without a human decision",
        },
      },
    })
    .eq("organization_id", p.organizationId)
    .eq("id", p.contactId)
    .is("phone_number", null)
    .select("id");

  if (error) return false;
  if (!Array.isArray(data) || data.length !== 1) return false;

  await emitPhoneAdded({
    organizationId: p.organizationId,
    contactId: p.contactId,
    telefone: p.telefone,
  });

  return true;
}

async function emitPhoneAdded(p: {
  organizationId: string;
  contactId: string;
  telefone: string;
}): Promise<void> {
  await createAdminClient()
    .rpc("emit_event", {
      p_event_type: "contact.phone_added",
      p_entity_kind: "contact",
      p_entity_id: p.contactId,
      p_payload: { phone_number: p.telefone },
      p_metadata: { actor_kind: "system", source: "telefone-de-ficha-vazia" },
      p_organization_id: p.organizationId,
    })
    .then(({ error }) => {
      if (error) {
        logger.warn("[telefone-de-ficha-vazia] emit_event contact.phone_added falhou", {
          organization_id: p.organizationId,
          contact_id: p.contactId,
          error: error.message,
        });
      }
    });
}


export interface ResultadoDoVencimento {
  vencidas: number;
  itensDeCaixa: number;
}

export async function vencePropostasDeDado(
  db: SupabaseClient,
  organizationId: string,
  nowLocal: Date,
): Promise<ResultadoDoVencimento> {
  const r: ResultadoDoVencimento = { vencidas: 0, itensDeCaixa: 0 };

  const { data, error } = await db
    .from("contact_field_proposals")
    .select("id, contact_id, campo")
    .eq("organization_id", organizationId)
    .eq("status", "pending")
    .lt("expires_at", nowLocal.toISOString());
  if (error) throw new Error(`data proposal expiry: ${error.message}`);

  const expiredItems = (data ?? []) as Array<{ id: string; contact_id: string; campo: string }>;
  if (expiredItems.length === 0) return r;

  for (const p of expiredItems) {
    const { error: upErr } = await db
      .from("contact_field_proposals")
      .update({ status: "expired", decided_at: nowLocal.toISOString() })
      .eq("id", p.id)
      .eq("status", "pending");
    if (upErr) continue;
    r.vencidas += 1;
  }

  if (r.vencidas > 0) {
    const { data: alreadyOpen } = await db
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("kind", "contact_proposal_expired")
      .eq("status", "open")
      .maybeSingle();

    if (!alreadyOpen) {
      const n = r.vencidas;
      const { data: item } = await db
        .from("agent_inbox_items")
        .insert({
          organization_id: organizationId,
          kind: "contact_proposal_expired",
          severity: "info",
          title:
            n === 1
              ? "A piece of customer information expired without anyone checking it"
              : `${n} pieces of customer information expired without anyone checking them`,
          body:
            `The assistant heard ${n === 1 ? "a piece of data" : "alguns dados"} in the conversation with ${n === 1 ? "um cliente" : "clientes"} and nobody confirmed it in time. ${n === 1 ? "They left" : "They left"} from the profile so it doesn't look like it was already saved. If the information still matters, ask again or fill it in by hand.`,
          ref_kind: "organization",
          ref_id: organizationId,
        })
        .select("id")
        .maybeSingle();
      if (item) r.itensDeCaixa = 1;
    }
  }

  return r;
}
