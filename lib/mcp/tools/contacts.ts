
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  listContactsHandler,
  getContactHandler,
} from "@/app/api/v1/contacts/_handler";
import type { McpToolDefinition } from "../types";
import { CAMPOS_PROPONIVEIS, proporDadoDoContato } from "@/lib/contacts/proposta-de-dado";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { audit } from "@/lib/audit";
import { origemConfiavelDoNome, registrarNomeInformado } from "@/lib/contacts/nome-informado";
import { registrarNomeAplicadoNaTimeline } from "@/lib/contacts/telefone-aplicado";
import { currentExecutionJob, currentExecutionBoundary, guardServiceEffect } from "@/lib/atendimento/fronteira-server";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";

/**
 * Os telefones da ficha para a IA (Spec 31, B1): o tipo e o WhatsApp do
 * principal, e os extras com a MESMA forma da API (`GET /api/v1/contacts/{id}`). …
 */
async function phonesOfRecordToAi(
  supabase: SupabaseClient,
  organizationId: string,
  contactId: string,
) {
  const { data: primary } = await supabase
    .from("contacts")
    .select("phone_type, phone_whatsapp")
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();
  const { data: extras, error } = await supabase
    .from("contact_phones")
    .select("phone_number, tipo, whatsapp, rotulo, origem, created_at")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId);
  if (error) throw new Error(`contact_phones: ${error.message}`);


  const sorted = [...(extras ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at));
  return {
    phone_type: primary?.phone_type ?? null,
    phone_whatsapp: primary?.phone_whatsapp ?? null,
    additional_phones: sorted.map((e) => ({
      phone_number: e.phone_number,
      type: e.tipo,
      whatsapp: e.whatsapp,
      label: e.rotulo,
      origin: e.origem,
      created_at: e.created_at,
    })),
  };
}

const searchInputShape = {
  query: z.string().min(1).max(200).describe("Termo de busca (nome, email ou telefone)."),
  limit: z.number().int().min(1).max(50).default(10),
  cursor: z.string().optional(),
};

export const crmSearchContacts: McpToolDefinition<typeof searchInputShape> = {
  name: "crm_search_contacts",
  description:
    "Searches CRM contacts by name, email or phone. Returns up to 50 matches with id, name, phone, email, tags and timestamps. Always scoped to the token's organization. In a support conversation, it returns only this conversation's contact.",
  inputSchema: searchInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const ofShift = ctx.contatoDoTurno;
    const result = await listContactsHandler(
      ctx.supabase,
      {
        organization_id: ctx.organizationId,
        actor: ctx.actor,
        requestId: ctx.requestId,
      },
      {
        search: input.query,
        limit: input.limit,
        cursor: input.cursor,
      },
      // O escopo vai NA CONSULTA, antes do limite: filtrar a página depois
      // devolvia vazio quando o contato do turno não estava entre os primeiros …
      ofShift,
    );


    const visible = ofShift ? result.contacts.filter((c) => c.id === ofShift) : result.contacts;

    return {
      contacts: visible.map((c) => ({
        id: c.id,
        name: nomeDoContato(c),
        phone: c.phone_number,
        email: c.email,
        tags: c.tags ?? [],
        is_blocked: c.is_blocked,
        is_anonymized: c.is_anonymized,


        is_personal: c.is_personal,
        created_at: c.created_at,
        last_activity_at: c.last_activity_at,
      })),
      cursor: ofShift ? null : result.cursor,
      has_more: ofShift ? false : result.has_more,
    };
  },
};

const getInputShape = {
  contact_id: z.string().uuid().describe("Contact UUID."),
};

export const crmGetContact: McpToolDefinition<typeof getInputShape> = {
  name: "crm_get_contact",
  description:
    "Returns a contact's details by UUID. Includes tags, consent, source. CPF is never returned in plaintext via MCP (always masked). In a support conversation, it returns the profile of this conversation's contact.",
  inputSchema: getInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {


    if (ctx.contatoDoTurno && input.contact_id !== ctx.contatoDoTurno) {
      return {
        permitido: false,
        motivo: "fora_da_conversa",
        mensagem:
          "this conversation is with another person — the profile of a customer who isn't this conversation's isn't yours to open; carry on the conversation with whoever is talking.",
      };
    }
    const contact = await getContactHandler(
      ctx.supabase,
      {
        organization_id: ctx.organizationId,
        actor: ctx.actor,
        requestId: ctx.requestId,
      },
      { contactId: input.contact_id, decryptPurpose: null },
    );

    // a ficha carrega telefone e e-mail, e pessoal está fora da operação.
    if (contact.is_personal === true) {
      return {
        permitido: false,
        motivo: "contato_pessoal",
        mensagem:
          "this contact was marked as personal — they're outside the operation: the profile isn't yours to open and nothing is written to them; carry on the conversation with whoever is talking.",
      };
    }
    const phones = await phonesOfRecordToAi(ctx.supabase, ctx.organizationId, contact.id);
    return {
      id: contact.id,
      name: contact.name,
      display_name: contact.display_name,
      email: contact.email,
      phone: contact.phone_number,
      ...phones,
      tags: contact.tags ?? [],
      source: contact.source,
      consent: contact.consent ?? {},
      is_blocked: contact.is_blocked,
      is_anonymized: contact.is_anonymized,
      is_personal: contact.is_personal,
      cpf_available: contact.cpf_available,
      created_at: contact.created_at,
      last_activity_at: contact.last_activity_at,
    };
  },
};



const proposalShape = {
  contact_id: z.string().uuid(),
  campo: z
    .enum(CAMPOS_PROPONIVEIS)
    .describe("Which information: email, name, phone_number or birthdate (YYYY-MM-DD)."),
  valor: z.string().min(1).max(200).describe("The value exactly as the person gave it."),
  trecho: z
    .string()
    .max(500)
    .optional()
    .describe("What the person wrote, so whoever confirms can check it."),
};

/** Proposta por padrão. As exceções de telefone vazio e nome vazio são opt-in. */
export const crmProposeContactField: McpToolDefinition<typeof proposalShape> = {
  name: "crm_propose_contact_field",
  description:
    "Records a piece of information provided by the customer as a PROPOSAL for a person to confirm. Use the name field only when the current message clearly states the customer's OWN name, including a direct answer to the question about their name. Don't treat greetings, agreement, refusals, requests, questions or instructions as names, nor another person's name. Copy the name given, without making it up or completing it. EXCEPTIONS with the organization's option turned on: a PHONE for a profile WITHOUT a number can be saved in E.164; a NAME with at least two parts for a profile WITHOUT a name can be saved when the server confirms this turn's real message. The options come turned off. Only the result reason aplicado_automaticamente allows saying the profile was updated. A different pre-existing name or phone, email and birthdate require human review. Without that reason in the result, only say someone will check it. A proposal already pending or an anonymized contact may prevent recording.",
  inputSchema: proposalShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    // Nenhum id ou trecho do modelo confere autoridade: só o job/limite do runtime.
    const originName = input.campo === "name"
      ? origemConfiavelDoNome(ctx, input.contact_id, currentExecutionJob(), currentExecutionBoundary())
      : null;
    let textOriginalOfName: string | undefined;
    if (originName) {
      const name = await registrarNomeInformado(getRequestPool(), originName, input.valor, guardServiceEffect);
      if (name.aplicado) {
        // O rastro visível, como o do telefone: a auditoria gravada junto com o
        // nome não aparece na ficha. Nunca lança — o nome já está gravado.
        await registrarNomeAplicadoNaTimeline(ctx.supabase, {
          organizationId: ctx.organizationId,
          contactId: originName.contactId,
          nome: name.nome,
          agentId: ctx.actor.type === "ai_agent" ? (ctx.actor.agent_id ?? null) : null,
        });
        return {
          proposta_criada: false,
          motivo: "aplicado_automaticamente",
          campo: "name",
          nome: name.nome,
          mensagem: "The name the person gave was SAVED on this contact's empty profile; you can say it was noted.",
        };
      }
      textOriginalOfName = name.textoOriginal;
    }
    const r = await proporDadoDoContato(ctx.supabase, {
      organizationId: ctx.organizationId,
      contactId: input.contact_id,
      campo: input.campo,
      valor: input.valor,
      trecho: textOriginalOfName ?? input.trecho ?? null,
      ...(originName && textOriginalOfName !== undefined
        ? { conversationId: originName.conversationId, messageId: originName.messageId } : {}),
      // ⚠️ `agent_id`, NUNCA `actor.id`: a coluna `crm_lead_activities.actor_agent_id`

      agentId: ctx.actor.type === "ai_agent" ? (ctx.actor.agent_id ?? null) : null,
    });


    // `retencao.ts` mantém o dele local — extrair para um módulo comum tocaria …
    const a =
      ctx.actor.type === "user"
        ? { actorUserId: ctx.actor.id as string | null, metadataActor: { actor_type: "user" } }
        : { actorUserId: null, metadataActor: { actor_type: ctx.actor.type, actor_id: ctx.actor.id } };

    if (!r.criada) {


      if (r.motivo === "aplicado_automaticamente") {
        await audit({
          action: "contact.field_auto_applied",
          actorUserId: a.actorUserId,
          organizationId: ctx.organizationId,
          resourceType: "contact",
          resourceId: input.contact_id,
          requestId: ctx.requestId,

          metadata: {
            ...a.metadataActor,
            campo: input.campo,
            old_value: null,
            new_value: r.telefone,
            automatico: true,
            legal_basis: "L-05 transactional (data provided by the data subject in a conversation they started)",
          },
        });
        return {
          proposta_criada: false,
          motivo: r.motivo,
          telefone: r.telefone,
          mensagem:
            `this contact had NO phone and the number the person gave was SAVED on the profile, in international format (${r.telefone}); you can tell the customer it was noted. A number that already existed on the profile is never replaced by this call.`,
        };
      }



      const explanation: Record<string, string> = {
        contato_nao_encontrado: "I couldn't find that contact on this account.",
        contato_anonimizado:
          "this contact exercised the right to data deletion; their information can't be recorded.",
        valor_invalido:
          "the value doesn't have the form of a valid email/phone/name/date of birth — confirm with the person.",
        valor_igual_ao_atual: "that information is already on the profile; there's nothing to confirm.",
        ja_existe_proposta:
          "there's already a proposal for this same field waiting for a person's decision — don't create another.",
        erro: "I couldn't record the proposal right now.",
      };
      return { proposta_criada: false, motivo: r.motivo, mensagem: explanation[r.motivo] };
    }

    await audit({
      action: "contact.field_proposed",
      actorUserId: a.actorUserId,
      organizationId: ctx.organizationId,
      resourceType: "contact",
      resourceId: input.contact_id,
      requestId: ctx.requestId,

      // A proposta é uma intenção auditável mesmo que nunca vire escrita.
      metadata: {
        ...a.metadataActor,
        proposal_id: r.id,
        campo: input.campo,
        old_value: r.valorAnterior,
        new_value: input.valor,
      },
    });

    return {
      proposta_criada: true,
      proposta_id: r.id,
      campo: input.campo,
      aguardando: "a person's confirmation",
    };
  },
};
