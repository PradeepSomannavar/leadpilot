/**
 * MCP read tools sobre /api/v1/conversations e /api/v1/messages (Spec 11 §3.1).
 *
 * - `crm_list_conversations` -> listConversationsHandler
 * - `crm_get_conversation`   -> getConversationHandler
 * - `crm_get_conversation_history` -> listMessagesHandler (carrega historico)
 */
import { z } from "zod";
import { projetarDerivadoNoHistorico } from "@/lib/mcp/media-derived-read";

import {
  listConversationsHandler,
  getConversationHandler,
} from "@/app/api/v1/conversations/_handler";
import { listMessagesHandler } from "@/app/api/v1/messages/_handler";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { criarRascunho, JANELA_MAXIMA_HORAS, TEXTO_MAXIMO } from "@/lib/inbox/rascunho-sugerido";
import { VALIDADE_DO_LINK_DE_MIDIA_S } from "@/lib/messaging/media/link-temporario";
import { getQueuePositions } from "@/lib/routing/queue";
import { createAdminClient } from "@/lib/supabase/admin";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";
import { nomesDeQuemEnviouCom } from "@/lib/users/nome-de-quem-enviou";
import type { McpToolDefinition } from "../types";

/**
 * Conversa está na fila = sem dono ∧ status de espera.
 *
 * A lista de status vem da constante compartilhada, e não de um literal: era
 * `=== "open"` aqui, `in ('open','pending')` no trigger de roteamento, e as duas
 * coisas ao mesmo tempo dentro de `lib/routing/queue.ts`. O que a IA lia pela
 * tool e o que a pessoa via na tela não eram a mesma fila.
 */
function isInQueue(c: { comando_da_conversa?: string | null }): boolean {
  // Ele decide UMA coisa: vale a pena buscar as posições de fila para esta
  // página? Por isso é liberal de propósito — pergunta "não tem dono e não
  // acabou", que cobre as três respostas que a Fila aceita em `comandosDaFila`:
  // `aguardando`, `ninguem` (desde a #4012 o banco diz isso quando a organização
  // não tem agente no ar) e `automatico` (a janela
  // entre o deploy e a migration, em que o banco ainda devolve `automatico`).
  // Errar para o lado do sim custa uma consulta; errar para o não some com a
  // posição que a IA devolve ao cliente.
  const q = c.comando_da_conversa;
  return q === "aguardando" || q === "ninguem" || q === "automatico";
}

const listInputShape = {
  contact_id: z.string().uuid().optional(),
  // `pending` entra: é o estado da conversa que o próprio agente escalou, e sem
  // ele a IA não conseguia listar o que ela mesma passou para uma pessoa.
  status: z.enum(["open", "pending", "claimed", "ai_handling", "closed", "archived"]).optional(),
  limit: z.number().int().min(1).max(50).default(10),
  cursor: z.string().optional(),
};

export const crmListConversations: McpToolDefinition<typeof listInputShape> = {
  name: "crm_list_conversations",
  description:
    "Lists CRM conversations with optional filters by contact and status. Returns a preview of the last message. Governance fields per conversation: assignee_kind ('user'|'ai'|null), assigned_to_user_id + assigned_to_user_name (only the agent's name, without email/phone), tags[], and queue_position (1-based position in the inbox queue — only when in the queue, otherwise null). In a support conversation, it returns only the conversations of this conversation's contact.",
  inputSchema: listInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    // ── QUEM ESTÁ NA OUTRA PONTA (#2178 → #2184) ──────────────────────────
    //
    // `ctx.contatoDoTurno` é contexto de CONFIANÇA (injetado por
    // `lib/ai/runtime/tools.ts`, nunca escrito pelo modelo); sem ele — rota
    // HTTP, MCP externo, agente sem conversa — `contatoEfetivo` é o
    // `contact_id` pedido, ou nada. Sem contato, a listagem é a de antes; com
    // `contact_id` pedido, o filtro agora vai na consulta e não na página.
    const doTurno = ctx.contatoDoTurno;
    // ESCOPO, e não tradução: com o contato do turno na mão, pedir
    // explicitamente o contato de OUTRO cliente é interseção vazia — devolver
    // as conversas do turno responderia outra pergunta, e devolver as do
    // cliente pedido deixaria o texto do lado de lá sair pelo turno. A lista
    // vazia é a resposta honesta aos dois lados, e é o que já acontecia.
    if (doTurno && input.contact_id && input.contact_id !== doTurno) {
      return { conversations: [], cursor: null, has_more: false };
    }
    const contatoEfetivo = doTurno ?? input.contact_id;
    const result = await listConversationsHandler(
      ctx.supabase,
      {
        organization_id: ctx.organizationId,
        actor: ctx.actor,
        requestId: ctx.requestId,
      },
      {
        // O handler espera LISTA desde que o filtro passou a aceitar vários.
        status: input.status ? [input.status] : undefined,
        // `undefined` EXPLÍCITO: `.optional()` no Zod produz uma chave
        // OBRIGATÓRIA de tipo `X | undefined`, não uma chave opcional — omiti-la
        // é erro de tipo. A tool do MCP não expõe filtro por comando (quem
        // pergunta é a tela), então ela não filtra por ele.
        comando: undefined,
        // `tag` e `modo` também saem `undefined` EXPLICITO, e pela MESMA razão do
        // `comando`: o `.transform()` do schema de marcador (#1274) torna a chave
        // de SAÍDA obrigatória-de-tipo (`string[] | undefined`), não opcional.
        // A tool do MCP não expõe filtro por etiqueta (quem pergunta é a tela), e
        // omitir a chave seria erro de tipo — não omissão silenciosa.
        tag: undefined,
        modo: undefined,
        // O CONTATO VAI NA CONSULTA, não no recorte depois dela (#2184).
        // Filtrar a página já truncada escondia a conversa mais antiga do
        // mesmo cliente (fora da página) e deixava o cursor descrevendo a
        // varredura da organização; no `WHERE`, cursor e `has_more` passam a
        // ser honestos para o conjunto do contato.
        contact_id: contatoEfetivo,
        limit: input.limit,
        cursor: input.cursor,
      },
    );
    const conversations = result.conversations;
    // ── O ESCOPO AGORA MORA NO `WHERE`, E A PAGINAÇÃO SEGUE VIVA (#2184) ──
    //
    // Aqui havia um filtro em memória sobre a página devolvida pelo handler, e
    // com ele o `cursor`/`has_more` eram zerados ("a próxima página voltaria a
    // ser varredura"). O defeito medido na issue: com 10 conversas por página,
    // a conversa mais antiga do mesmo cliente fora daquela página ficava
    // invisível para o agente, e o `has_more: false` dizia que não havia mais
    // nada. Com o contato no predicado, a página É do cliente — a próxima
    // página também, então os dois voltam a valer.
    //
    // Mesmo escopo do #2175: a listagem filtra `organization_id`, então não há
    // vazamento entre ORGANIZAÇÕES, mas alcançava os outros clientes da MESMA
    // organização — com `last_message_preview` junto, que é texto do lado de
    // lá indo para o WhatsApp do cliente A, encaminhável, sem volta.
    // Nomes (dedupe) e posições de fila (1 query cada) — sem N+1 na listagem.
    const names = await nomesDosAtendentesCom(
      ctx.supabase,
      ctx.organizationId,
      conversations.map((c) => c.assigned_to_user_id),
    );
    const queueMap = conversations.some(isInQueue)
      ? await getQueuePositions(ctx.supabase, ctx.organizationId)
      : new Map<string, number>();
    return {
      conversations: conversations.map((c) => ({
        id: c.id,
        contact_id: c.contact_id,
        channel: c.channel,
        status: c.status,
        assigned_to_user_id: c.assigned_to_user_id,
        assignee_kind: c.assignee_kind,
        assigned_to_user_name: c.assigned_to_user_id
          ? (names.get(c.assigned_to_user_id) ?? null)
          : null,
        tags: c.tags ?? [],
        queue_position: queueMap.get(c.id) ?? null,
        last_message_preview: c.last_message_preview,
        last_message_at: c.last_message_at,
        unread_count: c.unread_count_for_assignee,
        is_group: c.is_group,
      })),
      cursor: result.cursor,
      has_more: result.has_more,
    };
  },
};

const getInputShape = {
  conversation_id: z.string().uuid(),
};

export const crmGetConversation: McpToolDefinition<typeof getInputShape> = {
  name: "crm_get_conversation",
  description:
    "Returns a conversation's details by UUID. Includes status, assignment, contact, last activity. Governance: assignee_kind ('user'|'ai'|null), assigned_to_user_id + assigned_to_user_name (only the name, without email/phone), tags[], and queue_position (1-based in the inbox queue — null when not in the queue). In a support conversation, it returns only conversations of this conversation's contact.",
  inputSchema: getInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    let conv: Awaited<ReturnType<typeof getConversationHandler>> | null = null;
    try {
      conv = await getConversationHandler(
        ctx.supabase,
        {
          organization_id: ctx.organizationId,
          actor: ctx.actor,
          requestId: ctx.requestId,
        },
        input.conversation_id,
      );
    } catch (e: unknown) {
      // Com turno, o `404` (não existe, ou é de outra organização) vira a
      // MESMA recusa da conversa de outro cliente, como no histórico: um uuid
      // não ganha veredito sobre existência. Sem turno, sobe como antes; erro
      // que não é `404` sobe sempre.
      if (!(e instanceof ApiError) || e.status !== 404) throw e;
      if (ctx.contatoDoTurno) {
        conv = null;
      } else {
        throw e;
      }
    }
    // ── A CONVERSA DE QUEM NÃO É DESTA CONVERSA NÃO ABRE AQUI (#2178) ────────
    //
    // RECUSA, e não tradução: trocar o uuid pedido pelo da conversa do turno
    // faria o modelo perguntar por uma conversa e receber outra — a mesma
    // razão que `crm_get_contact` recusa em vez de trocar (#2158).
    //
    // A ida ao handler ACONTECE porque é ela que diz de quem é a conversa
    // (`conversation_id` não carrega `contact_id`); o que não sai daqui é a
    // RESPOSTA — o registro de B é descartado e o modelo vê a recusa, no
    // mesmo formato que `negocioDaEscritaDoTurno` devolve, auditada como
    // recusa pelo runtime (`contato_da_conversa:fora_da_conversa`).
    //
    // `ctx.contatoDoTurno` é contexto de CONFIANÇA (injetado por
    // `lib/ai/runtime/tools.ts`, nunca escrito pelo modelo); sem ele — rota
    // HTTP, MCP externo, agente sem conversa — qualquer conversa da
    // organização segue abrindo como antes. O Operador recebe o contato do
    // turno e também fica escopado.
    if (!conv || (ctx.contatoDoTurno && conv.contact_id !== ctx.contatoDoTurno)) {
      return {
        permitido: false,
        motivo: "fora_da_conversa",
        mensagem:
          "this conversation is with another person — the conversation of a customer who isn't this conversation's isn't yours to read; carry on the conversation with whoever is talking.",
      };
    }
    const names = await nomesDosAtendentesCom(ctx.supabase, ctx.organizationId, [conv.assigned_to_user_id]);
    const queue_position = isInQueue(conv)
      ? ((await getQueuePositions(ctx.supabase, ctx.organizationId)).get(conv.id) ?? null)
      : null;
    return {
      id: conv.id,
      contact_id: conv.contact_id,
      channel_session_id: conv.channel_session_id,
      channel: conv.channel,
      status: conv.status,
      assigned_to_user_id: conv.assigned_to_user_id,
      assignee_kind: conv.assignee_kind,
      assigned_to_user_name: conv.assigned_to_user_id
        ? (names.get(conv.assigned_to_user_id) ?? null)
        : null,
      tags: conv.tags ?? [],
      queue_position,
      assigned_at: conv.assigned_at,
      last_inbound_at: conv.last_inbound_at,
      last_outbound_at: conv.last_outbound_at,
      last_message_at: conv.last_message_at,
      last_message_preview: conv.last_message_preview,
      is_group: conv.is_group,
      group_chat_id: conv.group_chat_id,
      created_at: conv.created_at,
    };
  },
};

const historyInputShape = {
  conversation_id: z.string().uuid(),
  limit: z.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
};

const MEDIA_BUCKET = "whatsapp-media";

export type MediaDoHistorico = {
  /**
   * `ready`: arquivo guardado; `pending`: a mensagem tem mídia mas o worker
   * ainda não a guardou (ou o link falhou) — quem consome tenta de novo depois;
   * `expired`: apagada pela retenção (o mesmo marcador que faz a rota de mídia
   * responder 410); ausente no mapa = mensagem sem mídia.
   */
  status: "ready" | "pending" | "expired";
  signedUrl: string | null;
};

type MensagemComMidia = {
  id: string;
  media_url?: string | null;
  media_storage_path?: string | null;
  metadata?: Record<string, unknown> | null;
};

/** A mesma régua da rota de mídia: sem arquivo, sem endereço e com o marcador da retenção. */
const expirou = (m: MensagemComMidia) =>
  !m.media_storage_path && !m.media_url && m.metadata?.media_status === "expired";

/**
 * Para cada mensagem do histórico que carrega mídia, diz o estado e, com
 * `comLink`, gera o link temporário do arquivo guardado. Nunca lança: falha ao
 * assinar vira `pending` (a conversa continua legível). Só toca no storage se
 * houver link a assinar.
 */
export async function resolverMidiasDoHistorico(
  messages: ReadonlyArray<MensagemComMidia>,
  { comLink = true }: { comLink?: boolean } = {},
): Promise<Map<string, MediaDoHistorico>> {
  const out = new Map<string, MediaDoHistorico>();
  const comMidia = messages.filter((m) => m.media_storage_path || m.media_url || expirou(m));
  if (comMidia.length === 0) return out;

  const aAssinar: Array<{ id: string; caminho: string }> = [];
  for (const m of comMidia) {
    if (expirou(m)) out.set(m.id, { status: "expired", signedUrl: null });
    else if (!m.media_storage_path) out.set(m.id, { status: "pending", signedUrl: null });
    else if (!comLink) out.set(m.id, { status: "ready", signedUrl: null });
    else aAssinar.push({ id: m.id, caminho: m.media_storage_path });
  }
  if (aAssinar.length === 0) return out;

  const storage = createAdminClient().storage.from(MEDIA_BUCKET);
  await Promise.all(
    aAssinar.map(async (m) => {
      try {
        const { data, error } = await storage.createSignedUrl(
          m.caminho,
          VALIDADE_DO_LINK_DE_MIDIA_S,
        );
        out.set(
          m.id,
          error || !data?.signedUrl
            ? { status: "pending", signedUrl: null }
            : { status: "ready", signedUrl: data.signedUrl },
        );
      } catch {
        out.set(m.id, { status: "pending", signedUrl: null });
      }
    }),
  );
  return out;
}

export const crmGetConversationHistory: McpToolDefinition<typeof historyInputShape> = {
  name: "crm_get_conversation_history",
  description:
    "Loads a conversation's message history. Use it to give the agent context without inflating the system prompt. Each message brings sent_by_user_id and sent_by_user_name (name of the team member who sent it, when resolvable; empty for customer, AI, automation and system). In a support conversation, it returns only the history of this conversation's contact's conversation.",
  inputSchema: historyInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    // ── O HISTÓRICO DE QUEM NÃO É DESTA CONVERSA NÃO SAI DAQUI (#2178) ──────
    //
    // A mesma recusa de `crm_get_conversation`, e ANTES de ler as mensagens:
    // o histórico é a leitura que mais sai do prédio (texto de ponta a
    // ponta), e carregar a página de B só para jogá-la fora seria deixar o
    // dado do outro cliente entrar na memória do turno sem necessidade.
    //
    // A conferência é a do `getConversationHandler` — a MESMA que a tela usa
    // —, porque `listMessagesHandler` recebe o uuid da conversa e não devolve
    // `contact_id`. Aqui ela custa uma ida extra ao banco, e só quando há
    // contato do turno: sem ele, o caminho é idêntico ao de antes.
    //
    // ── O `404` NÃO PODE VIRAR ORÁCULO (#2184) ────────────────────────────
    //
    // O handler responde `404 not_found` para DUAS coisas que ele não
    // distingue, de propósito: o id não existe, e o id é de outra
    // organização — a consulta filtra `organization_id` e os dois viram a
    // mesma "linha ausente". Com o 404 subindo, o turno ficava respondendo
    // `404` para um uuid inexistente e `fora_da_conversa` para a conversa do
    // outro cliente: dois estados distintos para o MESMO "não é seu para
    // ler", e o primeiro deles ainda mudava conforme um campo de contexto
    // (sem contato do turno, o uuid inexistente segue devolvendo lista vazia).
    //
    // Por isso o `404` vira a MESMA recusa do cliente de outro contato. O
    // contrato do handler não muda (a rota HTTP continua respondendo `404`),
    // quem erra o uuid não ganha um veredito sobre existência, e as três
    // respostas — não existe, é de outra organização, é de outro cliente —
    // ficam byte a byte iguais. `ApiError` que não seja `404` sobe: infra não
    // é limite de negócio (mesma regra de `lib/mcp/tools/agendamento.ts`).
    if (ctx.contatoDoTurno) {
      let conv: { contact_id: string | null } | null = null;
      try {
        conv = await getConversationHandler(
          ctx.supabase,
          {
            organization_id: ctx.organizationId,
            actor: ctx.actor,
            requestId: ctx.requestId,
          },
          input.conversation_id,
        );
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 404) throw e;
        conv = null;
      }
      if (!conv || conv.contact_id !== ctx.contatoDoTurno) {
        return {
          permitido: false,
          motivo: "fora_da_conversa",
          mensagem:
            "this conversation is with another person — the history of a customer who isn't this conversation's isn't yours to read; carry on the conversation with whoever is talking.",
        };
      }
    }
    let result: Awaited<ReturnType<typeof listMessagesHandler>>;
    try {
      result = await listMessagesHandler(
        ctx.supabase,
        {
          organization_id: ctx.organizationId,
          actor: ctx.actor,
          requestId: ctx.requestId,
        },
        input.conversation_id,
        { limit: input.limit, cursor: input.cursor },
      );
    } catch (e: unknown) {
      throw e;
    }
    // No turno do agente de atendimento o link NÃO sai: ele vale como portador
    // por 1h para foto ou áudio de cliente, iria para o provedor de IA e para os
    // registros da rodada, e o agente não tem como abri-lo. Tipo e estado ficam.
    // Pela API (sem contato do turno) o link sai normalmente.
    const media = await resolverMidiasDoHistorico(result.messages, {
      comLink: !ctx.contatoDoTurno,
    });
    // ── QUEM DA EQUIPE FALOU, E POR QUE ISSO CUSTA UMA LEITURA POR PÁGINA (#4077) ──
    //
    // `sent_by_user_id` já vinha na linha (`MSG_COLS`), mas a projeção abaixo o
    // jogava fora: quem lê por token sabia que a mensagem foi de PESSOA
    // (`sent_via`) e não sabia de qual. O nome não é coluna — mora em
    // `auth.users`, que o PostgREST não expõe —, então sai da MESMA resolução
    // que o balão do inbox usa (#4031), com os ids DISTINTOS da página: UMA
    // consulta (`fn_nomes_dos_membros`, que responde vínculo e nome juntos),
    // nunca uma por autor nem por mensagem.
    //
    // DUAS COISAS QUE O MAPA VAZIO DIZ. Mensagem de cliente (`inbound`), de IA,
    // de automação, de sistema ou de celular NÃO pede nome (`mereceNomeDeQuemEnviou`):
    // sai com `sent_by_user_id` nulo e nome nulo — vazio, não um "sistema" de
    // mentira. E o nome só se resolve para quem tem vínculo com a organização do
    // chamador: id de fora, usuário removido ou falha da leitura devolvem nulo, e
    // o `sent_by_user_id` continua sendo a verdade. Nada aqui amplia o conjunto
    // de conversas que o chamador já podia ler — é projeção sobre a página que
    // veio do handler, depois da RLS/escopo dele.
    const autores = await nomesDeQuemEnviouCom(ctx.supabase, ctx.organizationId, result.messages);
    return {
      messages: result.messages.map((m) => ({
        id: m.id,
        direction: m.direction,
        type: m.type,
        body: m.body,
        media_url: m.media_url,
        // Mídia utilizável por quem consome pela API: tipo, tamanho e um link
        // temporário do arquivo já guardado (`media_url` é o endereço interno do
        // gateway e não serve fora dele). Ver `resolverMidiasDoHistorico`.
        ...projetarDerivadoNoHistorico(m, ctx),
        media_mime: m.media_mime ?? null,
        media_size_bytes: m.media_size_bytes ?? null,
        media_status: media.get(m.id)?.status ?? "none",
        media_signed_url: media.get(m.id)?.signedUrl ?? null,
        sent_via: m.sent_via,
        sent_by_user_id: m.sent_by_user_id ?? null,
        sent_by_user_name: autores.get(m.id) ?? null,
        sent_at: m.sent_at,
        status: m.status,
      })),
      cursor: result.cursor,
      has_more: result.has_more,
    };
  },
};

const rascunhoInputShape = {
  conversation_id: z
    .string()
    .uuid()
    .describe(
      "Conversation that receives the suggested text. If it doesn't exist yet, POST /api/v1/conversations/open-with-contact opens it.",
    ),
  texto: z
    .string()
    .min(1)
    .max(TEXTO_MAXIMO)
    .describe(
      `Suggested text for the person to review before sending. 1 to ${String(TEXTO_MAXIMO)} characters, the same cap as sending.`,
    ),
  origem: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .default("integracao")
    .describe(
      "Where the text came from (e.g.: 'erp'). It's what the inbox shows in the source notice.",
    ),
  expira_em_horas: z
    .number()
    .int()
    .min(1)
    .max(JANELA_MAXIMA_HORAS)
    .optional()
    .describe("The draft's validity window, in hours. Default 24."),
};

/**
 * MCP write tool — crm_create_conversation_draft (issue #1611).
 *
 * A LACUNA: quem integra tem duas saídas e as duas são ruins — enviar por
 * token (a bolha diz `Sistema`, `sent_by_user_id` nulo, IA não silenciada como
 * no envio humano) ou copiar-e-colar. Esta tool guarda o TEXTO no servidor e
 * devolve a URL; **nada é enviado**, e o envio continua sendo clique de gente
 * (`sent_via='user'`).
 *
 * DOUTRINA DIRC: nenhuma regra nova aqui — `criarRascunho` é o MESMO módulo que
 * `POST /api/v1/conversations/[id]/drafts` chama (filtro de organização na
 * conferência da conversa, teto de 4096, janela de 24h). Os caminhos são dois;
 * a casa é uma.
 */
export const crmCreateConversationDraft: McpToolDefinition<typeof rascunhoInputShape> = {
  name: "crm_create_conversation_draft",
  description:
    "Creates a message DRAFT for a conversation, stored on the server. NOTHING is sent: the person handling it opens the conversation with the text already in the field and the source notice, and only their click sends it. Use it when the message needs to come from a PERSON, but the text comes from another system (overdue charge, missing document, form to resend). Returns draft_id and the URL /app/inbox?id=<conversation>&rascunho=<draft_id>.",
  inputSchema: rascunhoInputShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const rascunho = await criarRascunho(ctx.supabase, {
      organizationId: ctx.organizationId,
      conversationId: input.conversation_id,
      texto: input.texto,
      origem: input.origem,
      expiraEmHoras: input.expira_em_horas,
      apiTokenId: ctx.apiTokenId,
    });
    if (!rascunho.ok) {
      throw new Error(
        rascunho.motivo === "conversa_nao_encontrada"
          ? "Conversation not found in this organization."
          : rascunho.motivo === "origem_invalida"
            ? "Invalid draft source."
            : "Invalid draft text.",
      );
    }
    await audit({
      action: "conversation.draft_created",
      actorUserId: ctx.actor.type === "user" ? ctx.actor.id : null,
      actorApiTokenId: ctx.apiTokenId,
      organizationId: ctx.organizationId,
      resourceType: "conversation",
      resourceId: input.conversation_id,
      requestId: ctx.requestId,
      metadata: { draft_id: rascunho.draftId, origem: input.origem, via: "mcp" },
    });
    return { draft_id: rascunho.draftId, url: rascunho.url };
  },
};
