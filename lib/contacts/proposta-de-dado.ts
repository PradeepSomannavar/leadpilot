/** O DADO QUE O CLIENTE DISSE — proposto, nunca gravado (spec 17 §4b). */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  lerTelefoneDeFichaVazia,
  registrarTelefoneAplicadoNaTimeline,
} from "@/lib/contacts/telefone-aplicado";
import { logger } from "@/lib/logger";
import { PHONE_REGEX } from "@/lib/schemas/contacts";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizePhoneBR } from "@/lib/webhooks/inbound";

/**
 * Os campos que a IA pode propor. Fechado, e igual ao CHECK de
 * `contact_field_proposals.campo` — a 0123 nasceu com três, e a 0412 (issue …
 */
export const CAMPOS_PROPONIVEIS = ["email", "name", "phone_number", "birthdate"] as const;
export type CampoProponivel = (typeof CAMPOS_PROPONIVEIS)[number];

export type MotivoSemProposta =
  | "contato_nao_encontrado"
  | "contato_anonimizado" // L-04: dado de quem exerceu o esquecimento não volta
  | "valor_invalido"
  | "valor_igual_ao_atual" // nada a decidir
  | "ja_existe_proposta"
  | "erro";

export type ResultadoDaProposta =
  | { criada: true; id: string; valorAnterior: string | null }
  | { criada: false; motivo: MotivoSemProposta; detalhe?: string }
  /**
   * #2593 — o telefone de ficha vazia NÃO virou proposta: foi GRAVADO, em
   * E.164. Motivo fora de `MotivoSemProposta` de propósito: quem lê o tipo
   * precisa ver que este desfecho tem `telefone` e que ele não é uma recusa.
   */
  | { criada: false; motivo: "aplicado_automaticamente"; telefone: string };

export interface DadosDaProposta {
  organizationId: string;
  contactId: string;
  campo: CampoProponivel;
  valor: string;
  /** O que a pessoa escreveu. Sem isto, confirmar é um ato de fé. */
  trecho?: string | null;
  conversationId?: string | null;
  messageId?: string | null;
  agentId?: string | null;
  /** Dias até vencer. Proposta sem prazo vira badge permanente. */
  diasDePrazo?: number;
}

/** Prazo padrão. Uma semana é tempo de alguém abrir o CRM sem ser incômodo. */
const PRAZO_PADRAO_DIAS = 7;

/** Validação por campo — a fronteira entre "o cliente disse" e "vai para o banco". */
export function valorAceitavel(campo: CampoProponivel, valor: string): boolean {
  const v = valor.trim();
  if (v === "" || v.length > 200) return false;

  if (campo === "email") {
    // Mesmo critério do CHECK `contacts_email_format`: tem arroba e ponto no
    // domínio.
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  }
  if (campo === "phone_number") {
    const digitos = v.replace(/\D/g, "");
    return digitos.length >= 8 && digitos.length <= 15;
  }
  if (campo === "birthdate") {
    // MESMA forma que `contactPatchSchema` exige de `birthdate` (`AAAA-MM-DD`),
    // mais o calendário de verdade:
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m) return false;
    const [, a, mo, d] = m;
    const ano = Number(a);
    const mes = Number(mo);
    const dia = Number(d);
    const data = new Date(Date.UTC(ano, mes - 1, dia));
    const existe =
      data.getUTCFullYear() === ano && data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia;
    return existe && data.getTime() <= Date.now();
  }
  // name: só recusa o que claramente não é nome de gente. A guarda forte é a
  // confirmação humana; ser rígido aqui recusaria nome legítimo, que é pior.
  return v.length >= 2 && !/^\d+$/.test(v);
}

/**
 * O telefone que a pessoa escreveu, em **E.164** — ou `null` quando não dá
 * para gravar com segurança (issue #2593).
 */
export function telefoneE164(valor: string): string | null {
  const e164 = normalizePhoneBR(valor);
  if (!e164 || !PHONE_REGEX.test(e164)) return null;
  return e164;
}

/** Normaliza para comparar com o que já está gravado. */
function normalizar(campo: CampoProponivel, valor: string): string {
  const v = valor.trim();
  if (campo === "email") return v.toLowerCase();
  if (campo === "phone_number") return `+${v.replace(/\D/g, "")}`;
  return v;
}

/** Registra a proposta. **Não grava em `contacts`** — esse é o ponto. */
export async function proporDadoDoContato(
  db: SupabaseClient,
  dados: DadosDaProposta,
): Promise<ResultadoDaProposta> {
  const { organizationId, contactId, campo } = dados;

  if (!valorAceitavel(campo, dados.valor)) {
    return { criada: false, motivo: "valor_invalido" };
  }
  const valor = normalizar(campo, dados.valor);

  const { data: contato, error: erroContato } = await db
    .from("contacts")
    // `consent` entra aqui porque aplicar o telefone grava a BASE LEGAL no
    // mesmo ato, com o MESMO merge por finalidade que a rota de confirmação
    // faz — ler sem ele forçaria substituir o mapa inteiro e apagar
    // `marketing`/`profiling` de quem já tinha dado.
    .select("id,is_anonymized,email,name,phone_number,birthdate,consent")
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();

  if (erroContato) return { criada: false, motivo: "erro", detalhe: erroContato.message.slice(0, 120) };
  if (!contato) return { criada: false, motivo: "contato_nao_encontrado" };

  // L-04, exceção "Nenhuma": quem exerceu o direito ao esquecimento não recebe
  // dado de volta pela porta dos fundos.
  if ((contato as { is_anonymized?: boolean }).is_anonymized === true) {
    return { criada: false, motivo: "contato_anonimizado" };
  }

  const atual = ((contato as Record<string, unknown>)[campo] as string | null) ?? null;
  if (atual !== null && normalizar(campo, atual) === valor) {
    // Não há decisão a tomar. Sem esta recusa, o cliente repetir o próprio
    // e-mail encheria a fila de propostas que confirmam o que já é verdade.
    return { criada: false, motivo: "valor_igual_ao_atual" };
  }

  // Só TELEFONE, só ficha SEM número, só valor que vira E.164 — E só com a
  // opção da organização LIGADA.
  if (campo === "phone_number" && !atual?.trim()) {
    const e164 = telefoneE164(dados.valor);
    if (e164 && (await lerTelefoneDeFichaVazia(db, organizationId))) {
      const gravado = await gravarTelefoneDeFichaVazia(db, {
        organizationId,
        contactId,
        telefone: e164,
        consentAtual: ((contato as Record<string, unknown>).consent as Record<string, unknown> | null) ?? null,
      });
      // Só o UPDATE que casou UMA linha encerra aqui. Os outros desfechos —
      // telefone de OUTRO contato vivo (índice `uniq_contacts_org_phone` → …
      if (gravado) {
        // O RASTRO VISÍVEL (item 2 do CR): o número já está na ficha quando
        // esta chamada acontece, e ela nunca lança — rastro não desfaz a …
        await registrarTelefoneAplicadoNaTimeline(db, {
          organizationId,
          contactId,
          telefone: e164,
          agentId: dados.agentId ?? null,
          trecho: dados.trecho ?? null,
        });
        return { criada: false, motivo: "aplicado_automaticamente", telefone: e164 };
      }
    }
  }

  const expiraEm = new Date(
    Date.now() + (dados.diasDePrazo ?? PRAZO_PADRAO_DIAS) * 24 * 3600_000,
  ).toISOString();

  const { data: criada, error } = await db
    .from("contact_field_proposals")
    .insert({
      organization_id: organizationId,
      contact_id: contactId,
      campo,
      valor_proposto: valor,
      // O `from` da L-06, capturado no nascimento: quem decide vê os dois lados,
      // e não precisa confiar que o valor anterior ainda estará lá depois.
      valor_anterior: atual,
      trecho: dados.trecho ?? null,
      conversation_id: dados.conversationId ?? null,
      message_id: dados.messageId ?? null,
      proposed_by_agent_id: dados.agentId ?? null,
      expires_at: expiraEm,
    })
    .select("id")
    .single();

  if (error) {
    // 23505 = o índice único parcial da 0123. Não é falha: é a idempotência
    // funcionando.
    if ((error as { code?: string }).code === "23505") {
      return { criada: false, motivo: "ja_existe_proposta" };
    }
    return { criada: false, motivo: "erro", detalhe: error.message.slice(0, 120) };
  }

  return { criada: true, id: (criada as { id: string }).id, valorAnterior: atual };
}

/** A ESCRITA de #2593 — e a TRAVA que impede sobrescrever. */
async function gravarTelefoneDeFichaVazia(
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
  // A MESMA régua que quem chama usa para decidir o desfecho: só o UPDATE que
  // casou UMA linha.
  if (!Array.isArray(data) || data.length !== 1) return false;

  // O PATCH da ficha emite `contact.phone_added`
  // (`app/api/v1/contacts/_handler.ts`) e este caminho — o telefone que a …
  await emitirTelefoneAdicionado({
    organizationId: p.organizationId,
    contactId: p.contactId,
    telefone: p.telefone,
  });

  return true;
}

/** #3283 — o `contact.phone_added` do caminho da captura automática. */
async function emitirTelefoneAdicionado(p: {
  organizationId: string;
  contactId: string;
  telefone: string;
}): Promise<void> {
  await createAdminClient()
    .rpc("emit_event", {
      p_event_type: "contact.phone_added",
      p_entity_kind: "contact",
      p_entity_id: p.contactId,
      // O MESMO payload do PATCH da ficha: o número em E.164, e nada além dele.
      p_payload: { phone_number: p.telefone },
      // O ATOR: a captura automática — não uma pessoa, não uma regra, e não o
      // agente que falou com o cliente (a escrita não foi decisão dele).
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

// O VENCIMENTO

export interface ResultadoDoVencimento {
  vencidas: number;
  itensDeCaixa: number;
}

/** Fecha as propostas que ninguém decidiu. */
export async function vencePropostasDeDado(
  db: SupabaseClient,
  organizationId: string,
  agora: Date,
): Promise<ResultadoDoVencimento> {
  const r: ResultadoDoVencimento = { vencidas: 0, itensDeCaixa: 0 };

  const { data, error } = await db
    .from("contact_field_proposals")
    .select("id, contact_id, campo")
    .eq("organization_id", organizationId)
    .eq("status", "pending")
    .lt("expires_at", agora.toISOString());
  if (error) throw new Error(`data proposal expiry: ${error.message}`);

  const vencidas = (data ?? []) as Array<{ id: string; contact_id: string; campo: string }>;
  if (vencidas.length === 0) return r;

  for (const p of vencidas) {
    const { error: upErr } = await db
      .from("contact_field_proposals")
      .update({ status: "expired", decided_at: agora.toISOString() })
      .eq("id", p.id)
      // Não atropela quem decidiu no MESMO instante: o `pending` no WHERE é a
      // mesma trava que a rota de decisão usa, do outro lado da corrida.
      .eq("status", "pending");
    if (upErr) continue;
    r.vencidas += 1;
  }

  if (r.vencidas > 0) {
    // UM item para o lote, não um por proposta: cinquenta avisos idênticos são
    // o mesmo ruído que a fila existe para evitar.
    const { data: jaAberto } = await db
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("kind", "contact_proposal_expired")
      .eq("status", "open")
      .maybeSingle();

    if (!jaAberto) {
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
          // Diz o que ACONTECEU e o que fazer. Não repete o valor:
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
