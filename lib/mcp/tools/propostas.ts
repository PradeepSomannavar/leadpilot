import { z } from "zod";
import { audit } from "@/lib/audit";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { avisarQuePropostaPrecisaDeRevisao } from "@/lib/propostas/aviso-de-revisao";
import { buscarPadroesDaOrganizacao } from "@/lib/propostas/padroes-da-organizacao";
import {
  CATEGORIAS_DO_BRIEFING,
  categoriasFaltando,
  fraseConfere,
  rotuloDaCategoria,
} from "@/lib/propostas/briefing-universal";
import { organizationCurrency } from "@/lib/catalogo/moeda-da-org";
import { fusoDaOrganizacao, somarDiasNoFuso } from "@/lib/propostas/data-no-fuso";
import { rotuloDaVariavel } from "@/lib/propostas/documento/rotulos-das-variaveis";
import { extrairVariaveis } from "@/lib/propostas/documento/variaveis";
import { resolverItensDaProposta } from "@/lib/propostas/itens";
import { listarModelosAtivos } from "@/lib/propostas/modelos/catalogo-da-organizacao";
import { resolverModelo } from "@/lib/propostas/modelos/resolver";
import { capacidadesDaOrganizacao } from "@/lib/organizacao/capacidades";
import { DERIVACAO_TERMINADA, TIPOS_DERIVAVEIS } from "@/lib/messaging/media/derivable";
import type { Actor } from "@/lib/api/handlers/types";
import type { McpContext, McpToolDefinition } from "@/lib/mcp/types";

const itemShape = {
  product_id: z.string().uuid().nullable().optional(),
  produto_codigo: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe(
      "The catalog product's code — the SAME field you already use in `produto_codigo` in send_message to send a photo. Use it when you know the code but don't have the product_id. If both come together, product_id wins.",
    ),
  descricao: z.string().min(1).max(500),
  quantidade: z.number().positive().default(1),

  preco_unitario_cents: z.number().int().nonnegative().nullable().optional(),
};

const draftProposalInputShape = {
  lead_id: z
    .string()
    .uuid()
    .describe("This conversation's deal (lead) — it comes from the turn's context."),
  conversation_id: z
    .string()
    .uuid()
    .describe("This turn's conversation — sending the proposal will use exactly this conversation."),
  titulo: z
    .string()
    .min(1)
    .max(200)
    .describe("Short title of the proposal, e.g.: 'Quote for a company website'."),
  itens: z
    .array(z.object(itemShape))
    .min(1)
    .describe(
      "Items of what's being offered. Use product_id when the item comes from the catalog — the price is resolved by the server and whatever you send in preco_unitario_cents is ignored. Without product_id and without preco_unitario_cents, the item is created 'to be defined'.",
    ),
  template_slug_sugerido: z
    .string()
    .optional()
    .describe(
      "If you've already understood the type of project, suggest a template by slug. Use a slug returned by crm_preparar_proposta. A person confirms before it counts — getting the suggestion wrong isn't serious, but don't make up a slug.",
    ),
  briefing: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      "What you've understood from the conversation so far, to fill in the document: customer's name/company, project goal, scope (pages, features, integrations...), what's included and what isn't. Use the SAME keys the document uses — e.g.: {\"project\":{\"name\":\"...\"},\"client\":{\"company\":\"...\"},\"scope\":{\"pages_list\":\"Home, About, Contact\"},\"included\":{\"list\":\"...\"},\"excluded\":{\"list\":\"...\"}}. Besides the document's keys, the briefing REQUIRES `nucleo` (the 7 categories: objetivo, entregas, o_que_o_cliente_tem, responsabilidades, prazo, decisao_e_orcamento, referencia — each with the text, or \"cliente_nao_sabe\" or \"nao_se_aplica\") and `confirmacao` (`{ frase_do_cliente }`, the exact sentence the customer used to confirm the summary). Without a complete `nucleo` and without `confirmacao`, the draft is refused. Price, time frame and validity DON'T go here — the system already knows them and calculates them on its own.",
    ),
};

/** Ator do ctx → o que a auditoria grava. Mesmo padrão de retencao.ts/escalacao.ts. */
function actorAudit(actor: Actor): { actorUserId: string | null; metadataActor: Record<string, unknown> } {
  if (actor.type === "user") return { actorUserId: actor.id, metadataActor: { actor_type: "user" } };
  return { actorUserId: null, metadataActor: { actor_type: actor.type, actor_id: actor.id } };
}


const NUMBER_OF_DAYS = /(?:^|[^\d\-–—~àá])\s*(\d+)\s*dias?\b/i;

function deadlineAtDaysBusinessOfBriefing(briefing: unknown): number | null {
  if (typeof briefing !== "object" || briefing === null) return null;
  const core = (briefing as { nucleo?: unknown }).nucleo;
  if (typeof core !== "object" || core === null) return null;
  const deadline = (core as { prazo?: unknown }).prazo;
  if (typeof deadline !== "string") return null;
  const digits = NUMBER_OF_DAYS.exec(deadline)?.[1];
  if (digits === undefined) return null;
  const days = Number.parseInt(digits, 10);
  if (!Number.isInteger(days) || days < 1 || days > 365) return null;
  return days;
}

interface MessageOfBatch {
  direction: string;
  sent_via: string;
  type: string;
  body: string | null;
  media_derived_text: string | null;
  media_derived_status: string | null;
  created_at: string;
}


async function batchOfShiftCurrent(
  ctx: McpContext,
  conversationId: string,
): Promise<{ pendente: boolean; textos: string[] }> {
  const { data } = await ctx.supabase
    .from("messages")
    .select("direction, sent_via, type, body, media_derived_text, media_derived_status, created_at")
    .eq("organization_id", ctx.organizationId)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });
  const received = ((data ?? []) as MessageOfBatch[]).filter((m) => m.direction === "inbound");
  if (received.length === 0) return { pendente: false, textos: [] };
  const mostRecent = received.map((m) => m.created_at).reduce((a, b) => (a > b ? a : b));
  const cutoffs = ((data ?? []) as MessageOfBatch[])
    .filter((m) => m.direction === "outbound" && m.sent_via === "ai" && m.created_at < mostRecent)
    .map((m) => m.created_at);
  const cut = cutoffs.length > 0 ? cutoffs.reduce((a, b) => (a > b ? a : b)) : null;
  const batch = cut === null ? received : received.filter((m) => m.created_at > cut);
  const texts = batch.map((m) => (m.body?.trim() ? m.body : (m.media_derived_text ?? "")));


  const pending = batch.some(
    (m) =>
      !(m.body?.trim() || m.media_derived_text?.trim()) &&
      TIPOS_DERIVAVEIS.has(m.type) &&
      !DERIVACAO_TERMINADA.has(m.media_derived_status ?? ""),
  );
  return { pendente: pending, textos: texts };
}

export const crmDraftProposal: McpToolDefinition<typeof draftProposalInputShape> = {
  name: "crm_draft_proposal",
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  description:
    "Drafts a commercial proposal for this conversation's deal. It NEVER sends — it only creates the draft for a person to review and send later. Use it when the customer asks for a quote or proposal and you already know what to offer. A deal can only have ONE open draft at a time.",
  inputSchema: draftProposalInputShape,
  handler: async (input, ctx: McpContext) => {
    if (!(await capacidadesDaOrganizacao(ctx.supabase, ctx.organizationId)).includes("propostas")) {
      return { error: "Proposals are turned off in this organization." };
    }
    const { data: lead, error: leadErr } = await ctx.supabase
      .from("crm_leads")
      .select("id, contact_id")
      .eq("organization_id", ctx.organizationId)
      .eq("id", input.lead_id)
      .maybeSingle();
    if (leadErr) return { error: "Couldn't check the deal right now." };
    if (!lead) return { error: "Deal not found in this organization." };


    // é a trava de verdade sob corrida;
    const { data: draftExisting } = await ctx.supabase
      .from("crm_proposals")
      .select("id")
      .eq("organization_id", ctx.organizationId)
      .eq("lead_id", input.lead_id)
      .eq("status", "rascunho")
      .maybeSingle();
    if (draftExisting) {
      return {
        error: "This deal already has an open proposal draft — resume it instead of creating another.",
        motivo: "rascunho_aberto_existe",
        rascunho_id: draftExisting.id,
      };
    }


    // gravado com o client service-role:
    const { data: conversation } = await ctx.supabase
      .from("conversations")
      .select("id")
      .eq("organization_id", ctx.organizationId)
      .eq("id", input.conversation_id)
      .eq("contact_id", lead.contact_id)
      .maybeSingle();
    if (!conversation) {
      return { error: "This conversation doesn't belong to this deal's contact." };
    }



    const missing = categoriasFaltando(input.briefing);
    if (missing.length > 0) {
      return {
        error: `Briefing categories missing: ${missing.map(rotuloDaCategoria).join(", ")}. Ask the customer before drafting.`,
        motivo: "briefing_incompleto",
        faltando: missing,
      };
    }
    const briefingObject = input.briefing as Record<string, unknown>;
    const confirmation = briefingObject.confirmacao as Record<string, unknown> | undefined;
    const sentence = confirmation?.frase_do_cliente;
    if (typeof sentence !== "string" || sentence.trim().length === 0) {
      return {
        error:
          "The customer's confirmation is missing from the briefing (briefing.confirmacao.frase_do_cliente). Show the summary and ask for confirmation before drafting.",
        motivo: "sem_confirmacao",
      };
    }
    const batch = await batchOfShiftCurrent(ctx, input.conversation_id);
    if (batch.pendente) {
      return {
        error: "The customer's message is still being transcribed; reply and try again next turn.",
        motivo: "transcricao_pendente",
      };
    }
    if (!fraseConfere(sentence, batch.textos)) {
      return {
        error:
          `I didn't find the sentence "${sentence}" among the customer's latest messages. Ask the customer for confirmation; don't repeat the tool with the same sentence.`,
        motivo: "confirmacao_nao_encontrada",
      };
    }

    if (input.template_slug_sugerido !== undefined) {
      const active = await listarModelosAtivos(ctx.supabase, ctx.organizationId);
      if (!active.some((m) => m.slug === input.template_slug_sugerido)) {
        return {
          error: `Template "${input.template_slug_sugerido}" doesn't exist in this organization. Choose one from modelos_validos.`,
          modelos_validos: active.map((m) => ({ slug: m.slug, nome: m.nome })),
        };
      }
    }

    const codesToResolve = [
      ...new Set(
        input.itens
          .filter((it) => !it.product_id && it.produto_codigo)
          .map((it) => it.produto_codigo!),
      ),
    ];
    const productIdByCode = new Map<string, string>();
    if (codesToResolve.length > 0) {
      const { data: productsByCode } = await ctx.supabase
        .from("catalog_products")
        .select("id, codigo")
        .eq("organization_id", ctx.organizationId)
        .in("codigo", codesToResolve);
      for (const p of (productsByCode ?? []) as Array<{ id: string; codigo: string }>) {
        productIdByCode.set(p.codigo, p.id);
      }
      const notFound = codesToResolve.find((c) => !productIdByCode.has(c));
      if (notFound) {
        return { error: `Product with code "${notFound}" not found in this organization's catalog.` };
      }
    }

    const itemsNormalized = input.itens.map((it, i) => ({
      product_id: it.product_id ?? (it.produto_codigo ? (productIdByCode.get(it.produto_codigo) ?? null) : null),
      descricao: it.descricao,
      quantidade: it.quantidade,
      preco_unitario_cents: it.preco_unitario_cents ?? null,
      desconto_cents: 0,
      position: (i + 1) * 1000,
    }));
    // D11 — a proposta nasce na moeda da organização; item de catálogo em
    // moeda diferente é recusado dentro do resolvedor, nunca convertido.
    const currency = await organizationCurrency(ctx.supabase, ctx.organizationId);
    const resolved = await resolverItensDaProposta(ctx.supabase, ctx.organizationId, itemsNormalized, currency);
    if (!resolved.ok) return { error: resolved.motivo };

    const defaults = await buscarPadroesDaOrganizacao(ctx.supabase, ctx.organizationId);
    const timezone = await fusoDaOrganizacao(ctx.supabase, ctx.organizationId);
    const validUntil = somarDiasNoFuso(new Date(), defaults.defaultValidDays, timezone);

    const agentId = ctx.actor.type === "ai_agent" ? (ctx.actor.agent_id ?? null) : null;

    const { data: proposal, error } = await ctx.supabase
      .from("crm_proposals")
      .insert({
        organization_id: ctx.organizationId,
        lead_id: lead.id,
        contact_id: lead.contact_id,
        conversation_id: input.conversation_id,
        titulo: input.titulo,
        condicoes: defaults.defaultConditions,
        valid_until: validUntil,


        prazo_dias_uteis: deadlineAtDaysBusinessOfBriefing(input.briefing),
        total_cents: resolved.totalCents,
        pricing_status: resolved.pricingStatus,
        moeda: currency,
        status: "rascunho",
        drafted_by_agent_id: agentId,
        template_slug_sugerido: input.template_slug_sugerido ?? null,
        briefing_json: input.briefing ?? null,
      })
      .select("id")
      .single();
    if (error) {
      if ((error as { code?: string }).code === "23505") {
        return { error: "This deal already has an open proposal draft.", motivo: "rascunho_aberto_existe" };
      }
      return { error: "Couldn't create the draft right now." };
    }
    if (!proposal) return { error: "Couldn't create the draft right now." };

    const { error: itemsErr } = await ctx.supabase.from("crm_proposal_items").insert(
      resolved.itens.map((it) => ({ organization_id: ctx.organizationId, proposal_id: proposal.id, ...it })),
    );
    if (itemsErr) {
      // Sem isto, o rascunho ficava vazio e — depois da C3 — continuava

      await ctx.supabase.from("crm_proposals").delete().eq("organization_id", ctx.organizationId).eq("id", proposal.id);
      return { error: "Couldn't create the draft right now." };
    }

    // D5 — a ferramenta hoje não emitia nada disso. Fire-and-forget: a
    // timeline/auditoria nunca derruba a criação do rascunho.
    await emitLeadActivity(ctx.supabase, {
      organizationId: ctx.organizationId,
      leadId: lead.id,
      contactId: lead.contact_id,
      type: "proposal_drafted",
      sourceModule: "proposals",
      sourceId: proposal.id,
      actor: ctx.actor,
      reason: `Proposal draft created by the AI: ${input.titulo}`,
    });

    void avisarQuePropostaPrecisaDeRevisao(ctx.supabase, ctx.organizationId, proposal.id);

    const a = actorAudit(ctx.actor);
    void audit({
      action: "proposal.drafted",
      actorUserId: a.actorUserId,
      actorApiTokenId: ctx.apiTokenId,
      organizationId: ctx.organizationId,
      resourceType: "crm_proposals",
      resourceId: proposal.id,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, via: "mcp" },
    });

    return { proposal_id: proposal.id, total_cents: resolved.totalCents, pricing_status: resolved.pricingStatus };
  },
};

const prepareProposalInputShape = {
  template_slug: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe(
      "The slug of an organization template to list the fields it asks for, with a readable label. Leave it out to receive only the templates and the briefing categories.",
    ),
};

/** O que o sistema calcula sozinho e nunca pede ao cliente: */
function variableCalculatedBySystem(path: string): boolean {
  return (
    path === "client.name" ||
    path === "client.company_or_name" ||
    path === "investment" ||
    path.startsWith("investment.") ||
    path === "commercial_terms" ||
    path.startsWith("commercial_terms.") ||
    path === "approval" ||
    path.startsWith("approval.")
  );
}

export const crmPrepararProposta: McpToolDefinition<typeof prepareProposalInputShape> = {
  name: "crm_preparar_proposta",
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  description:
    "Prepares the ground for the proposal: lists this organization's active templates, says what to ask the customer (the 7 briefing categories) and — with a template — which fields it asks for. Call it before drafting; it never creates anything.",
  inputSchema: prepareProposalInputShape,
  handler: async (input, ctx: McpContext) => {
    if (!(await capacidadesDaOrganizacao(ctx.supabase, ctx.organizationId)).includes("propostas")) {
      return { error: "Proposals are turned off in this organization." };
    }
    const active = await listarModelosAtivos(ctx.supabase, ctx.organizationId);
    const response = {
      modelos: active.map((m) => ({ slug: m.slug, nome: m.nome, origem: m.origem })),
      categorias: CATEGORIAS_DO_BRIEFING.map((c) => ({ chave: c.chave, rotulo: c.rotulo, orientacao: c.orientacao })),
      instrucao:
        "Ask the customer, in your own words and in the context of the request, whatever is missing from these categories; 'customer doesn't know' and 'not applicable' are valid answers. Before drafting, show a summary and ask for confirmation; 'okay' with new information is NOT confirmation — adjust the summary and ask again.",
    };
    if (input.template_slug === undefined) return response;
    if (!active.some((m) => m.slug === input.template_slug)) {
      return {
        error: `Template "${input.template_slug}" doesn't exist in this organization. Choose one from modelos_validos.`,
        modelos_validos: active.map((m) => ({ slug: m.slug, nome: m.nome })),
      };
    }
    const template = await resolverModelo(ctx.supabase, ctx.organizationId, input.template_slug);
    if (!template) {
      return {
        error: `Template "${input.template_slug}" doesn't exist in this organization. Choose one from modelos_validos.`,
        modelos_validos: active.map((m) => ({ slug: m.slug, nome: m.nome })),
      };
    }
    const seen = new Set<string>();
    const paths: string[] = [];
    for (const section of template.sections) {
      for (const text of [section.title, section.body]) {
        for (const path of extrairVariaveis(text ?? "")) {
          if (seen.has(path) || variableCalculatedBySystem(path)) continue;
          seen.add(path);
          paths.push(path);
        }
      }
    }
    return { ...response, campos_do_modelo: paths.map((path) => rotuloDaVariavel(path)) };
  },
};
