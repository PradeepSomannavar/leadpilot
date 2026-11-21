import { createAdminClient } from "@/lib/supabase/admin";
/** Core handlers para /api/v1/conversations. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import type { Actor, HandlerCtx } from "@/lib/api/handlers/types";
import { audit } from "@/lib/audit";
import { idsDosCanaisDesativados } from "@/lib/channels/desativado";
import { traduzir } from "@/lib/i18n/dicionario";
import { CONVERSATION_TERMINAL_STATUSES } from "@/lib/schemas";
import type {
  ListConversationsQuery,
  PatchConversationInput,
} from "@/lib/schemas";
import type { Conversation } from "@/lib/types/messaging";
import { normalizarTermoDeBusca, termoSemAcento, termoSeguroParaOr } from "@/lib/inbox/termo-de-busca";
import { ORDEM_DA_ESPERA, ehAFila, comPreFiltroDoComando } from "@/lib/inbox/comando-da-conversa";
import { aplicarMarcadores } from "@/lib/inbox/marcador-da-conversa";
import { exigirControleDaConversa } from "@/lib/inbox/controle-da-conversa";

// O escape da gramática do `or=` mora na régua única (`lib/inbox/termo-de-busca`);
// continua exportado daqui porque é daqui que os testes o leem desde a #3918.
export { termoSeguroParaOr };

type SB = SupabaseClient;

/** Quantos contatos a busca do Inbox casa antes de cortar. */
const TETO_DE_CONTATOS_NA_BUSCA = 120;

/** O orçamento de bytes que a lista de ids pode ocupar na URL. */
const ORCAMENTO_DE_IDS_NA_URL = 5_000;

/** Corta a lista de ids no que cabe no orçamento da URL. */
function idsQueCabemNaURL(ids: string[]): string[] {
  const cabem: string[] = [];
  let bytes = 0;
  for (const id of ids) {
    // +1 pela vírgula que separa; o último sobra do lado seguro.
    const custo = id.length + 1;
    if (bytes + custo > ORCAMENTO_DE_IDS_NA_URL) break;
    cabem.push(id);
    bytes += custo;
  }
  return cabem;
}

const SELECT_COLS = `
  id, organization_id, contact_id, channel_session_id, channel, status,
  status_changed_at, service_revision, service_closed_at, service_started_at, current_demanda_id, assigned_to_user_id, assigned_to_user_name, assignee_kind, assigned_at, last_inbound_at, awaiting_since,
  last_outbound_at, last_message_at, last_message_preview,
  unread_count_for_assignee, is_group, group_chat_id, tags, metadata,
  snooze_until, sector_id, created_at, updated_at,
  bot_silenced_until, last_handoff_at, last_handoff_reason,
  comando_da_conversa,
  automatico_da_conversa,
  usable_for_rag,
  contacts:contact_id (id, display_name, name, address_book_name, phone_number, is_anonymized, tags, is_blocked, is_personal, contact_type, avatar_storage_path, force_human),
  channel_sessions:channel_session_id (phone_number, display_name, provider, social_platform:metadata->>social_platform)
`;

/** Os ids dos contatos marcados como pessoais na organização (spec 21, etapa 7). */
export async function idsDeContatosPessoais(
  supabase: SB,
  organizationId: string,
): Promise<string[]> {
  const { data } = await supabase
    .from("contacts")
    // Service role bypassa RLS: o filtro de organização é manual e obrigatório.
    .select("id")
    .eq("organization_id", organizationId)
    .eq("is_personal", true)
    .limit(500);
  return idsQueCabemNaURL((data ?? []).map((c) => (c as { id: string }).id));
}

interface CursorPayload {
  sort: string | null;
  id: string;
}

function encodeCursor(p: CursorPayload): string {
  return Buffer.from(JSON.stringify(p), "utf8").toString("base64url");
}
function decodeCursor(raw: string): CursorPayload | null {
  try {
    const json = Buffer.from(raw, "base64url").toString("utf8");
    const parsed = JSON.parse(json) as CursorPayload & { last_message_at?: string | null };
    if (typeof parsed.id !== "string") return null;
    // `last_message_at` é o nome legado do campo de ordenação (cursores em voo
    // durante deploy); `sort` é o genérico atual (default OU fila).
    const sort = parsed.sort ?? parsed.last_message_at ?? null;
    return { sort, id: parsed.id };
  } catch {
    return null;
  }
}

function actorAuditPayload(actor: Actor): {
  actorUserId: string | null;
  metadataActor: Record<string, unknown>;
} {
  if (actor.type === "user") {
    return { actorUserId: actor.id, metadataActor: { actor_type: "user" } };
  }
  return {
    actorUserId: null,
    metadataActor: {
      actor_type: actor.type,
      actor_id: actor.id,
      ...(actor.type === "ai_agent" && actor.api_token_id
        ? { actor_api_token_id: actor.api_token_id }
        : {}),
    },
  };
}

// list

export interface ListConversationsResult {
  conversations: Conversation[];
  cursor: string | null;
  has_more: boolean;
}

export async function listConversationsHandler(
  supabase: SB,
  ctx: HandlerCtx,
  q: ListConversationsQuery,
): Promise<ListConversationsResult> {
  // Fila: ordena por TEMPO DE ESPERA — quem espera há mais tempo primeiro.
  const isQueue = ehAFila(q);
  // A régua da Fila não se escreve aqui: vem de `ORDEM_DA_ESPERA`, a mesma que
  // numera a posição da linha na tela e o número que o cliente ouve.
  const sortCol = isQueue ? ORDEM_DA_ESPERA.coluna : "last_message_at";
  const ordem = isQueue ? ORDEM_DA_ESPERA.opcoes : ({ ascending: false, nullsFirst: false } as const);
  const asc = isQueue;

  let query = supabase
    .from("conversations")
    .select(SELECT_COLS)
    .eq("organization_id", ctx.organization_id)
    .order(sortCol, ordem)
    .order("id", { ascending: asc })
    .limit(q.limit + 1);

  // Contato pessoal some da lista (spec 21, etapa 7 — critério 1): conversa cujo
  // contato é pessoal não aparece em nenhuma visão.
  const pessoais = await idsDeContatosPessoais(supabase, ctx.organization_id);
  if (pessoais.length > 0) {
    query = query.not("contact_id", "in", `(${pessoais.join(",")})`);
  }

  // `.in` e não `.eq`: o filtro agora chega como LISTA (um valor vira lista de um,
  // e o SQL resultante é equivalente).
  if (q.status && q.status.length > 0) query = query.in("status", q.status);
  // O filtro de QUEM MANDA (migration 0203). Vai no banco, e não em memória, para
  // o cursor de paginação continuar valendo:
  if (q.comando && q.comando.length > 0) {
    // O PRÉ-FILTRO (#4325): quando o comando pedido é subconjunto de
    // {aguardando, automatico}, as duas condições que a função já exige …
    query = comPreFiltroDoComando(query.in("comando_da_conversa", q.comando), q.comando);
  }
  // Depois do `status` de propósito: pedir um status terminal E `exclude_finished`
  // é contradição, e a resposta certa para uma contradição é lista vazia — não …
  if (q.exclude_finished) {
    query = query.not("status", "in", `(${CONVERSATION_TERMINAL_STATUSES.join(",")})`);
  }
  if (q.closed_since) query = query.gte("service_closed_at", q.closed_since);
  if (q.channel_session_id) query = query.eq("channel_session_id", q.channel_session_id);
  // A FILA (#3876). Igualdade numa coluna que existe desde a 9062 — sem `or=`,
  // sem junção: a lista que o seletor de fila do Inbox mostra é esta.
  if (q.sector_id) query = query.eq("sector_id", q.sector_id);
  // Canal desativado nunca entra na inbox (quarentena): exclui as conversas
  // dele aqui e nos badges, mantendo o acesso direto por id para auditoria e …
  const idsDesativados = await idsDosCanaisDesativados(supabase, ctx.organization_id);
  if (idsDesativados.length > 0) {
    query = query.not("channel_session_id", "in", `(${idsDesativados.join(",")})`);
  }
  // `crm_list_conversations` filtrava o contato DEPOIS do handler devolver a
  // página:
  if (q.contact_id) query = query.eq("contact_id", q.contact_id);
  // A aba "Grupos" (Task 10). `undefined` (ausente) = sem filtro, a lista
  // mostra tudo, como hoje — checagem explícita contra `undefined`, e não …
  if (q.is_group !== undefined) query = query.eq("is_group", q.is_group === "true");
  // ⚠️ O MARCADOR FILTRADO É O DA CONVERSA **OU** O DO CONTATO.
  if (q.tag) query = aplicarMarcadores(query, q.tag, q.modo);

  // No BANCO, e não em memória: filtrar depois de paginar devolveria páginas curtas —
  // e, quando a página inteira estivesse lida, uma lista vazia que a tela apresentava …
  if (q.unread) query = query.gt("unread_count_for_assignee", 0);

  if (q.assigned_to === "me") {
    if (ctx.actor.type !== "user") {
      throw new ApiError(
        400,
        "invalid_request",
        undefined,
        ctx.requestId,
        '"assigned_to=me" requires a human actor.',
      );
    }
    // "Minhas" é também o que eu PARTICIPO: o convite é da conversa e a aba Minhas
    // é onde a convidada tem de achar — medido com navegador na mão no CR de 24/10 …
    let idsParticipadas: string[] = [];
    try {
      const participadas = await supabase
        .from("conversation_participants")
        .select("conversation_id")
        .eq("organization_id", ctx.organization_id)
        .eq("user_id", ctx.actor.id)
        .is("left_at", null);
      idsParticipadas = (participadas.data ?? []).map((r) => r.conversation_id);
    } catch {
      idsParticipadas = [];
    }
    if (idsParticipadas.length > 0) {
      // ⚠️ participações ativas são convites manuais (poucas por pessoa) — daí
      // entrarem juntas no `in()`.
      query = query.or(
        `assigned_to_user_id.eq.${ctx.actor.id},id.in.(${idsParticipadas.join(",")})`,
      );
    } else {
      query = query.eq("assigned_to_user_id", ctx.actor.id);
    }
  } else if (q.assigned_to === "unassigned") {
    query = query.is("assigned_to_user_id", null);
  } else if (q.assigned_to) {
    query = query.eq("assigned_to_user_id", q.assigned_to);
  }

  if (q.search) {
    // Dois escapes diferentes, para dois parsers diferentes, e eles NÃO se
    // substituem:
    const s = termoSeguroParaOr(normalizarTermoDeBusca(q.search));

    // Aqui havia só o `ilike` em `last_message_preview`. Para um atendente,
    // achar a conversa pelo NOME do cliente é o caso mais comum — bem mais que …
    const somenteDigitos = s.replace(/\D/g, "");
    // 4 dígitos é o piso: "12" casaria metade da base e devolveria a lista
    // inteira embaralhada — pior que não achar, porque PARECE que funcionou.
    const pareceTelefone = somenteDigitos.length >= 4;

    const camposDoContato = [
      // Aqui havia `display_name.ilike.*s*`, `name.ilike.*s*` e
      // `address_book_name.ilike.*s*`, e os três tinham o mesmo
      `busca_sem_acento.like.*${termoSemAcento(s)}*`,
      // O telefone tem OUTRO caminho: dígitos não têm acento, e o número é
      // comparado só por dígitos (o `somenteDigitos` descarta o resto).
      ...(pareceTelefone ? [`phone_number.ilike.*${somenteDigitos}*`] : []),
    ].join(",");

    const { data: contatos } = await supabase
      .from("contacts")
      .select("id")
      // Service role bypassa RLS: o filtro de organização é manual e obrigatório.
      .eq("organization_id", ctx.organization_id)
      // Anonimizar é direito do titular. Voltar a encontrá-lo pelo nome antigo
      // criaria um vazamento onde não havia.
      .eq("is_anonymized", false)
      // Pessoal não é achado pela busca (spec 21, etapa 7 — critério 2): nem por
      // nome, nem por telefone. A prévia segue pelo `.not` da query principal.
      .eq("is_personal", false)
      .or(camposDoContato)
      // Teto obrigatório: a lista de ids viaja na URL do PostgREST, e uma busca
      // por "a" sem limite estoura a requisição.
      //
      // ⚠️ 200 ERA ACIMA DO MURO, e o comentário acima descrevia o perigo certo
      // com o número errado. Medido com o `postgrest-js` real e as `SELECT_COLS`
      // deste arquivo:
      //
      //     ids=  1 →   892 B      ids=186 →  8.098 B
      //     ids=100 → 4.753 B      ids=200 →  8.653 B   ← acima de 8.192
      //
      // Kong 2.8.1 — o gateway que a Supabase põe na frente do PostgREST, e o
      // mesmo que o stack local deste repo sobe — devolve `414 URI too long` a
      // partir de ~187 ids. E o `error` desta consulta vira `500 internal_error`
      // no handler, então o Inbox PARA: buscar "ana" ou "silva" numa base de
      // milhares de contatos devolvia a tela quebrada, não uma lista pobre.
      //
      // O teto agora é de BYTES, não de linhas, porque é byte que estoura. O
      // número de ids que cabe é consequência, e continua certo se as colunas
      // ou o formato do id mudarem.
      .limit(TETO_DE_CONTATOS_NA_BUSCA);

    // Ficha cujo TELEFONE EXTRA casa o número também entra na lista: a busca acima
    // só olha o principal.
    let idsDoExtra: string[] = [];
    if (pareceTelefone) {
      const { data: extras } = await supabase
        .from("contact_phones")
        .select("contact_id, contacts!inner(id)")
        .eq("organization_id", ctx.organization_id)
        .eq("contacts.organization_id", ctx.organization_id)
        .eq("contacts.is_anonymized", false)
        .eq("contacts.is_personal", false)
        .is("contacts.is_merged_into", null)
        .ilike("phone_number", `*${somenteDigitos}*`)
        .limit(TETO_DE_CONTATOS_NA_BUSCA);
      idsDoExtra = ((extras ?? []) as { contact_id: string }[]).map((r) => r.contact_id);
    }

    const ids = idsQueCabemNaURL([
      ...new Set([...(contatos ?? []).map((c) => (c as { id: string }).id), ...idsDoExtra]),
    ]);
    if (ids.length > 0) {
      query = query.or(
        `last_message_preview.ilike.*${s}*,contact_id.in.(${ids.join(",")})`,
      );
    } else {
      // Sem ids casados, um `contact_id.in.()` vazio é SQL inválido no
      // PostgREST — a busca por conteúdo segue sozinha, como antes.
      query = query.ilike("last_message_preview", `%${s}%`);
    }
  }

  if (q.cursor) {
    const c = decodeCursor(q.cursor);
    if (!c) {
      throw new ApiError(
        400,
        "invalid_cursor",
        undefined,
        ctx.requestId,
        traduzir("Invalid cursor.", ctx.idioma ?? "en"),
      );
    }
    const op = asc ? "gt" : "lt";
    if (c.sort) {
      query = query.or(
        `${sortCol}.${op}.${c.sort},and(${sortCol}.eq.${c.sort},id.${op}.${c.id})`,
      );
    } else {
      // Página já na região de sort NULL (nulls last): pagina só por id.
      query = query.is(sortCol, null);
      query = asc ? query.gt("id", c.id) : query.lt("id", c.id);
    }
  }

  const { data, error } = await query;
  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }

  const rows = (data ?? []) as unknown as Conversation[];
  const hasMore = rows.length > q.limit;
  const page = hasMore ? rows.slice(0, q.limit) : rows;
  const last = page[page.length - 1];
  const cursor =
    hasMore && last
      ? encodeCursor({ sort: (last[sortCol] as string | null) ?? null, id: last.id })
      : null;

  return { conversations: page, cursor, has_more: hasMore };
}

// get

export async function getConversationHandler(
  supabase: SB,
  ctx: HandlerCtx,
  conversationId: string,
): Promise<Conversation> {
  const { data, error } = await supabase
    .from("conversations")
    .select(SELECT_COLS)
    .eq("id", conversationId)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();

  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }
  if (!data) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Conversation not found.", ctx.idioma ?? "en"),
    );
  }
  // Pessoal some até por link direto (spec 21, D10 — critério 1):
  const pessoal = (data as unknown as { contacts?: { is_personal?: boolean } | null }).contacts
    ?.is_personal;
  if (pessoal === true) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Conversation not found.", ctx.idioma ?? "en"),
    );
  }
  return data as unknown as Conversation;
}

// update status (claim/close/release)

export async function patchConversationHandler(
  supabase: SB,
  ctx: HandlerCtx,
  conversationId: string,
  input: PatchConversationInput,
): Promise<Conversation> {
  const update: Record<string, unknown> = {};
  const observed = input.status !== undefined
    ? await getConversationHandler(supabase, ctx, conversationId)
    : null;
  if (observed) await exigirControleDaConversa(supabase, ctx, observed);

  /** O ATALHO `status='claimed'` PASSA PELA RPC, e não escreve o dono aqui. */
  const assumirPelaRpc =
    input.status === "claimed" && ctx.actor.type === "user" ? ctx.actor.id : null;

  if (assumirPelaRpc !== null) {
    const { error: erroRpc } = await supabase.rpc("fn_conversation_assign", {
      p_organization_id: ctx.organization_id,
      p_conversation_id: conversationId,
      p_to_user_id: assumirPelaRpc,
      p_reason: "claim",
      p_expected_assignee: null,
      // Sem lock otimista: este atalho nunca teve um, e passar a exigi-lo faria
      // um cliente da API que hoje funciona começar a receber 409.
      p_enforce_expected: false,
    });
    if (erroRpc) {
      throw new ApiError(500, "internal_error", undefined, ctx.requestId, erroRpc.message);
    }
  }

  if (input.status !== undefined) {
    const { error: statusError } = await createAdminClient().rpc("fn_service_status", {
      p_org: ctx.organization_id, p_conversation: conversationId, p_status: input.status,
      p_expected: input.expected_revision ?? observed?.service_revision,
    });
    // PT409: revisão obsoleta (migration 0514). 40001: contato trocou no meio, ou banco anterior à 0514.
    const conflito = statusError?.code === "PT409" || statusError?.code === "40001";
    if (statusError) throw new ApiError(conflito ? 409 : statusError.code === "P0002" ? 404 : 500,
      conflito ? "conflict" : statusError.code === "P0002" ? "not_found" : "internal_error", undefined, ctx.requestId,
      conflito ? traduzir("The conversation changed. Refresh and try again.", ctx.idioma ?? "en") : statusError.message);
  }
  if (input.tags !== undefined) {
    update.tags = input.tags;
  }

  const query = Object.keys(update).length > 0
    ? supabase.from("conversations").update(update)
    : supabase.from("conversations");
  const { data, error } = await query.select(SELECT_COLS)
    .eq("id", conversationId)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();

  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }
  if (!data) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Conversation not found.", ctx.idioma ?? "en"),
    );
  }

  const conv = data as unknown as Conversation;

  const a = actorAuditPayload(ctx.actor);

  if (input.status !== undefined) {
    const action =
      input.status === "claimed"
        ? "conversation.claimed"
        : input.status === "closed"
          ? "conversation.closed"
          : input.status === "archived"
            ? "conversation.archived"
            : "conversation.released";
    await audit({
      action,
      actorUserId: a.actorUserId,
      organizationId: conv.organization_id,
      resourceType: "conversation",
      resourceId: conv.id,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, status: input.status },
    });
  }
  if (input.tags !== undefined) {
    await audit({
      action: "conversation.tags_changed",
      actorUserId: a.actorUserId,
      organizationId: conv.organization_id,
      resourceType: "conversation",
      resourceId: conv.id,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, tags: input.tags },
    });
  }

  return conv;
}

// mark read

export async function markConversationReadHandler(
  supabase: SB,
  ctx: HandlerCtx,
  conversationId: string,
): Promise<Conversation> {
  const { data, error } = await supabase
    .from("conversations")
    .update({ unread_count_for_assignee: 0 })
    .eq("id", conversationId)
    .eq("organization_id", ctx.organization_id)
    .select(SELECT_COLS)
    .maybeSingle();

  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }
  if (!data) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Conversation not found.", ctx.idioma ?? "en"),
    );
  }
  return data as unknown as Conversation;
}
