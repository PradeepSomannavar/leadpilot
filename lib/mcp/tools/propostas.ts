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
import { moedaDaOrganizacao } from "@/lib/catalogo/moeda-da-org";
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
  /**
   * Opcional e nullable: sem product_id E sem preço, o item nasce "a
   * definir" (§5.2). Com product_id, este valor é sempre ignorado — o preço
   * vem do catálogo no servidor (D5).
   */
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

/**
 * O PRAZO QUE O CLIENTE FALOU EM VOZ ALTA — e só quando a frase é inequívoca.
 *
 * O campo `Prazo (dias úteis)` do editor nascia vazio mesmo com a IA tendo
 * perguntado o prazo e ouvido "até 30 dias": `briefing.nucleo.prazo` é o que a
 * conversa sabe, e nada o levava até a coluna.
 *
 * A régua é estreita de propósito, e é a mesma do resto do produto: NADA é
 * inventado. Só entra número que a frase traz por extenso — "30 dias", "15
 * dias úteis". Sem número ("quando der", "cliente_nao_sabe", "nao_se_aplica")
 * fica nulo, e a pessoa preenche. Faixa "2-3 dias" também fica nula: escolher
 * um dos dois números seria chutar em campo que vai para o documento.
 *
 * O limite 1–365 é o do schema (`lib/schemas/propostas.ts` e a rota do PATCH):
 * gravar fora dele é devolver 422 na edição de um rascunho que a IA acabou de
 * criar.
 */
const NUMERO_DE_DIAS = /(?:^|[^\d\-–—~àá])\s*(\d+)\s*dias?\b/i;

function prazoEmDiasUteisDoBriefing(briefing: unknown): number | null {
  if (typeof briefing !== "object" || briefing === null) return null;
  const nucleo = (briefing as { nucleo?: unknown }).nucleo;
  if (typeof nucleo !== "object" || nucleo === null) return null;
  const prazo = (nucleo as { prazo?: unknown }).prazo;
  if (typeof prazo !== "string") return null;
  const digitos = NUMERO_DE_DIAS.exec(prazo)?.[1];
  if (digitos === undefined) return null;
  const dias = Number.parseInt(digitos, 10);
  if (!Number.isInteger(dias) || dias < 1 || dias > 365) return null;
  return dias;
}

interface MensagemDoLote {
  direction: string;
  sent_via: string;
  type: string;
  body: string | null;
  media_derived_text: string | null;
  media_derived_status: string | null;
  created_at: string;
}

/**
 * As mensagens RECEBIDAS do turno atual: as inbound que chegaram depois da
 * última mensagem enviada pela IA anterior a elas. Isto é: pega a data da
 * última outbound de IA anterior à inbound mais recente, e as inbound
 * posteriores a essa data. Um "sim" antigo, de antes da última resposta da
 * IA, não serve como confirmação.
 */
async function loteDoTurnoAtual(
  ctx: McpContext,
  conversationId: string,
): Promise<{ pendente: boolean; textos: string[] }> {
  const { data } = await ctx.supabase
    .from("messages")
    .select("direction, sent_via, type, body, media_derived_text, media_derived_status, created_at")
    .eq("organization_id", ctx.organizationId)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });
  const recebidas = ((data ?? []) as MensagemDoLote[]).filter((m) => m.direction === "inbound");
  if (recebidas.length === 0) return { pendente: false, textos: [] };
  const maisRecente = recebidas.map((m) => m.created_at).reduce((a, b) => (a > b ? a : b));
  const cortes = ((data ?? []) as MensagemDoLote[])
    .filter((m) => m.direction === "outbound" && m.sent_via === "ai" && m.created_at < maisRecente)
    .map((m) => m.created_at);
  const corte = cortes.length > 0 ? cortes.reduce((a, b) => (a > b ? a : b)) : null;
  const lote = corte === null ? recebidas : recebidas.filter((m) => m.created_at > corte);
  const textos = lote.map((m) => (m.body?.trim() ? m.body : (m.media_derived_text ?? "")));
  // Pendente é só a mídia cuja leitura AINDA não terminou. A foto que terminou
  // sem texto (adiada por falta de leitor, contato pessoal, vídeo desligado) e
  // a figurinha deixavam o lote "pendente" para sempre, e a ferramenta mentia
  // "ainda está sendo transcrita". A frase de confirmação continua conferida
  // nos textos abaixo (`fraseConfere`).
  const pendente = lote.some(
    (m) =>
      !(m.body?.trim() || m.media_derived_text?.trim()) &&
      TIPOS_DERIVAVEIS.has(m.type) &&
      !DERIVACAO_TERMINADA.has(m.media_derived_status ?? ""),
  );
  return { pendente, textos };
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

    // §5.3 — um rascunho aberto por negócio. O índice único (migration 0402)
    // é a trava de verdade sob corrida; esta pré-checagem só dá o retorno
    // ensinável (o id do rascunho, para o modelo mandar retomar).
    const { data: rascunhoExistente } = await ctx.supabase
      .from("crm_proposals")
      .select("id")
      .eq("organization_id", ctx.organizationId)
      .eq("lead_id", input.lead_id)
      .eq("status", "rascunho")
      .maybeSingle();
    if (rascunhoExistente) {
      return {
        error: "This deal already has an open proposal draft — resume it instead of creating another.",
        motivo: "rascunho_aberto_existe",
        rascunho_id: rascunhoExistente.id,
      };
    }

    // C3 (revisão) — `conversation_id` vem do argumento da ferramenta e é
    // gravado com o client service-role: sem confirmar que a conversa É do
    // contato deste negócio E desta organização, um id de outro contato (ou
    // de outra organização) gravava direto, e o envio mandava o PDF/preços
    // desta proposta no WhatsApp de um contato ERRADO — vazamento de dado
    // entre contatos, ou entre organizações.
    const { data: conversa } = await ctx.supabase
      .from("conversations")
      .select("id")
      .eq("organization_id", ctx.organizationId)
      .eq("id", input.conversation_id)
      .eq("contact_id", lead.contact_id)
      .maybeSingle();
    if (!conversa) {
      return { error: "This conversation doesn't belong to this deal's contact." };
    }

    // C5 — o briefing universal trava no código: sem as 7 categorias e sem a
    // frase de confirmação do cliente, nada é criado. A recusa diz o motivo
    // exato para a IA saber o que perguntar.
    const faltando = categoriasFaltando(input.briefing);
    if (faltando.length > 0) {
      return {
        error: `Briefing categories missing: ${faltando.map(rotuloDaCategoria).join(", ")}. Ask the customer before drafting.`,
        motivo: "briefing_incompleto",
        faltando,
      };
    }
    const briefingObjeto = input.briefing as Record<string, unknown>;
    const confirmacao = briefingObjeto.confirmacao as Record<string, unknown> | undefined;
    const frase = confirmacao?.frase_do_cliente;
    if (typeof frase !== "string" || frase.trim().length === 0) {
      return {
        error:
          "The customer's confirmation is missing from the briefing (briefing.confirmacao.frase_do_cliente). Show the summary and ask for confirmation before drafting.",
        motivo: "sem_confirmacao",
      };
    }
    const lote = await loteDoTurnoAtual(ctx, input.conversation_id);
    if (lote.pendente) {
      return {
        error: "The customer's message is still being transcribed; reply and try again next turn.",
        motivo: "transcricao_pendente",
      };
    }
    if (!fraseConfere(frase, lote.textos)) {
      return {
        error:
          `I didn't find the sentence "${frase}" among the customer's latest messages. Ask the customer for confirmation; don't repeat the tool with the same sentence.`,
        motivo: "confirmacao_nao_encontrada",
      };
    }

    if (input.template_slug_sugerido !== undefined) {
      const ativos = await listarModelosAtivos(ctx.supabase, ctx.organizationId);
      if (!ativos.some((m) => m.slug === input.template_slug_sugerido)) {
        return {
          error: `Template "${input.template_slug_sugerido}" doesn't exist in this organization. Choose one from modelos_validos.`,
          modelos_validos: ativos.map((m) => ({ slug: m.slug, nome: m.nome })),
        };
      }
    }

    const codigosParaResolver = [
      ...new Set(
        input.itens
          .filter((it) => !it.product_id && it.produto_codigo)
          .map((it) => it.produto_codigo!),
      ),
    ];
    const produtoIdPorCodigo = new Map<string, string>();
    if (codigosParaResolver.length > 0) {
      const { data: produtosPorCodigo } = await ctx.supabase
        .from("catalog_products")
        .select("id, codigo")
        .eq("organization_id", ctx.organizationId)
        .in("codigo", codigosParaResolver);
      for (const p of (produtosPorCodigo ?? []) as Array<{ id: string; codigo: string }>) {
        produtoIdPorCodigo.set(p.codigo, p.id);
      }
      const naoEncontrado = codigosParaResolver.find((c) => !produtoIdPorCodigo.has(c));
      if (naoEncontrado) {
        return { error: `Product with code "${naoEncontrado}" not found in this organization's catalog.` };
      }
    }

    const itensNormalizados = input.itens.map((it, i) => ({
      product_id: it.product_id ?? (it.produto_codigo ? (produtoIdPorCodigo.get(it.produto_codigo) ?? null) : null),
      descricao: it.descricao,
      quantidade: it.quantidade,
      preco_unitario_cents: it.preco_unitario_cents ?? null,
      desconto_cents: 0,
      position: (i + 1) * 1000,
    }));
    // D11 — a proposta nasce na moeda da organização; item de catálogo em
    // moeda diferente é recusado dentro do resolvedor, nunca convertido.
    const moeda = await moedaDaOrganizacao(ctx.supabase, ctx.organizationId);
    const resolvido = await resolverItensDaProposta(ctx.supabase, ctx.organizationId, itensNormalizados, moeda);
    if (!resolvido.ok) return { error: resolvido.motivo };

    const padroes = await buscarPadroesDaOrganizacao(ctx.supabase, ctx.organizationId);
    const fuso = await fusoDaOrganizacao(ctx.supabase, ctx.organizationId);
    const validUntil = somarDiasNoFuso(new Date(), padroes.defaultValidDays, fuso);

    const agentId = ctx.actor.type === "ai_agent" ? (ctx.actor.agent_id ?? null) : null;

    const { data: proposta, error } = await ctx.supabase
      .from("crm_proposals")
      .insert({
        organization_id: ctx.organizationId,
        lead_id: lead.id,
        contact_id: lead.contact_id,
        conversation_id: input.conversation_id,
        titulo: input.titulo,
        condicoes: padroes.defaultConditions,
        valid_until: validUntil,
        // O prazo que a pessoa falou no briefing, quando a frase trazia número
        // por extenso. Sem número, nulo — a pessoa preenche no editor.
        prazo_dias_uteis: prazoEmDiasUteisDoBriefing(input.briefing),
        total_cents: resolvido.totalCents,
        pricing_status: resolvido.pricingStatus,
        moeda,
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
    if (!proposta) return { error: "Couldn't create the draft right now." };

    const { error: itensErr } = await ctx.supabase.from("crm_proposal_items").insert(
      resolvido.itens.map((it) => ({ organization_id: ctx.organizationId, proposal_id: proposta.id, ...it })),
    );
    if (itensErr) {
      // Sem isto, o rascunho ficava vazio e — depois da C3 — continuava
      // ocupando a trava de "um rascunho por negócio" (§5.3): a IA tentaria
      // de novo e receberia rascunho_aberto_existe apontando pra um rascunho
      // sem item nenhum, sem jeito óbvio de sair dali pela ferramenta.
      await ctx.supabase.from("crm_proposals").delete().eq("organization_id", ctx.organizationId).eq("id", proposta.id);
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
      sourceId: proposta.id,
      actor: ctx.actor,
      reason: `Proposal draft created by the AI: ${input.titulo}`,
    });

    void avisarQuePropostaPrecisaDeRevisao(ctx.supabase, ctx.organizationId, proposta.id);

    const a = actorAudit(ctx.actor);
    void audit({
      action: "proposal.drafted",
      actorUserId: a.actorUserId,
      actorApiTokenId: ctx.apiTokenId,
      organizationId: ctx.organizationId,
      resourceType: "crm_proposals",
      resourceId: proposta.id,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, via: "mcp" },
    });

    return { proposal_id: proposta.id, total_cents: resolvido.totalCents, pricing_status: resolvido.pricingStatus };
  },
};

const prepararPropostaInputShape = {
  template_slug: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe(
      "The slug of an organization template to list the fields it asks for, with a readable label. Leave it out to receive only the templates and the briefing categories.",
    ),
};

/**
 * O que o sistema calcula sozinho e nunca pede ao cliente: espelha
 * `montarDadosDoDocumento` (investment, schedule e commercial_terms vêm de
 * coluna gravada) mais `client.name`/`client.company_or_name` (vêm do
 * contato) e a data de aprovação (ninguém a sabe no rascunho).
 */
function variavelCalculadaPeloSistema(caminho: string): boolean {
  return (
    caminho === "client.name" ||
    caminho === "client.company_or_name" ||
    caminho === "investment" ||
    caminho.startsWith("investment.") ||
    caminho === "commercial_terms" ||
    caminho.startsWith("commercial_terms.") ||
    caminho === "approval" ||
    caminho.startsWith("approval.")
  );
}

export const crmPrepararProposta: McpToolDefinition<typeof prepararPropostaInputShape> = {
  name: "crm_preparar_proposta",
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  description:
    "Prepares the ground for the proposal: lists this organization's active templates, says what to ask the customer (the 7 briefing categories) and — with a template — which fields it asks for. Call it before drafting; it never creates anything.",
  inputSchema: prepararPropostaInputShape,
  handler: async (input, ctx: McpContext) => {
    if (!(await capacidadesDaOrganizacao(ctx.supabase, ctx.organizationId)).includes("propostas")) {
      return { error: "Proposals are turned off in this organization." };
    }
    const ativos = await listarModelosAtivos(ctx.supabase, ctx.organizationId);
    const resposta = {
      modelos: ativos.map((m) => ({ slug: m.slug, nome: m.nome, origem: m.origem })),
      categorias: CATEGORIAS_DO_BRIEFING.map((c) => ({ chave: c.chave, rotulo: c.rotulo, orientacao: c.orientacao })),
      instrucao:
        "Ask the customer, in your own words and in the context of the request, whatever is missing from these categories; 'customer doesn't know' and 'not applicable' are valid answers. Before drafting, show a summary and ask for confirmation; 'okay' with new information is NOT confirmation — adjust the summary and ask again.",
    };
    if (input.template_slug === undefined) return resposta;
    if (!ativos.some((m) => m.slug === input.template_slug)) {
      return {
        error: `Template "${input.template_slug}" doesn't exist in this organization. Choose one from modelos_validos.`,
        modelos_validos: ativos.map((m) => ({ slug: m.slug, nome: m.nome })),
      };
    }
    const modelo = await resolverModelo(ctx.supabase, ctx.organizationId, input.template_slug);
    if (!modelo) {
      return {
        error: `Template "${input.template_slug}" doesn't exist in this organization. Choose one from modelos_validos.`,
        modelos_validos: ativos.map((m) => ({ slug: m.slug, nome: m.nome })),
      };
    }
    const vistos = new Set<string>();
    const caminhos: string[] = [];
    for (const secao of modelo.sections) {
      for (const texto of [secao.title, secao.body]) {
        for (const caminho of extrairVariaveis(texto ?? "")) {
          if (vistos.has(caminho) || variavelCalculadaPeloSistema(caminho)) continue;
          vistos.add(caminho);
          caminhos.push(caminho);
        }
      }
    }
    return { ...resposta, campos_do_modelo: caminhos.map((caminho) => rotuloDaVariavel(caminho)) };
  },
};
