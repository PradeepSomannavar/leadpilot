/**
 * A ÚNICA porta que grava `conversations.sector_id` — e agora ela serve a três
 * atores, não a um.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";

/** A chave da marca de origem dentro de `conversations.metadata`. */
export const CHAVE_DA_ORIGEM_DO_SETOR = "setor_origem";

/** Quem escolheu a fila. `manual` é gente; os outros dois não têm sessão. */
export type OrigemDoSetor = "manual" | "ia" | "automacao";

/** Os status em que a conversa ainda aceita receber fila. */
const STATUS_ENCERRADOS = ["closed", "archived"] as const;

/** Os status em que a conversa sem dono volta para a distribuição. */
const STATUS_NA_FILA = ["open", "pending"] as const;

/** Por que a escrita foi recusada. Cada motivo tem um texto próprio na borda. */
export type RecusaDoSetor =
  | "conversa_nao_encontrada"
  | "setor_inexistente"
  | "conversa_encerrada"
  | "setor_manual_preservado"
  /** Só a rota humana limpa a fila; IA e automação não gravam nulo. */
  | "limpeza_nao_permitida"
  /** Não `modulo_desligado`: esse código já é do módulo Fluxos de atendimento
   *  no mapa da aba Atividade, e a frase dele falaria do módulo errado. */
  | "setores_desligados"
  | "falha_ao_gravar";

export type ResultadoDoSetor =
  | {
      ok: true;
      /** Setor de antes (null = a conversa não tinha fila). */
      de: string | null;
      para: string | null;
      /** true quando o valor gravado é diferente do que estava lá. */
      mudou: boolean;
      /** true quando a conversa sem dono voltou para a distribuição do setor. */
      redistribuiu: boolean;
    }
  | { ok: false; motivo: RecusaDoSetor; mensagem: string };

/** Quem está escrevendo, para a auditoria. A IA e a automação não têm usuário: */
export interface AtorDoSetor {
  tipo: "user" | "ai_agent" | "automacao" | "api_token";
  userId?: string | null;
  apiTokenId?: string | null;
  /** Id do agente ou da regra, quando houver. */
  id?: string | null;
}

export interface EntradaDoSetor {
  /** Cliente de LEITURA/ESCRITA: a sessão na rota, o de serviço na IA/automação. */
  db: SupabaseClient;
  /**
   * Cliente para a lista de setores e para o pedido de distribuição. Na rota é
   * o de serviço (a lista de setores é lida por ele desde a 0801);
   */
  admin?: SupabaseClient;
  organizationId: string;
  conversationId: string;
  /** `null` = limpar a fila. Permitido SÓ na origem `manual` (a rota humana). */
  sectorId: string | null;
  origem: OrigemDoSetor;
  /** Opt-in explícito: sobrescreve o setor que uma PESSOA escolheu. */
  sobrescreverSetorManual?: boolean;
  ator: AtorDoSetor;
  requestId?: string | null;
  /**
   * A rota já conferiu o módulo antes de autorizar (404 antes do 403). Evita a
   * segunda consulta no caminho quente dela; IA e automação deixam o default.
   */
  moduloJaConferido?: boolean;
}

/** A linha que a régua precisa ler da conversa. */
interface ConversaDoSetor {
  id: string;
  status: string | null;
  assigned_to_user_id: string | null;
  sector_id: string | null;
  metadata: unknown;
}

/** A origem GRAVADA na conversa. O 4º item da regra de precedência mora aqui: */
export function origemGravada(conversa: {
  sector_id: string | null;
  metadata: unknown;
}): OrigemDoSetor | null {
  const metadata =
    conversa.metadata && typeof conversa.metadata === "object"
      ? (conversa.metadata as Record<string, unknown>)
      : {};
  const marca = metadata[CHAVE_DA_ORIGEM_DO_SETOR];
  if (marca === "manual" || marca === "ia" || marca === "automacao") return marca;
  return conversa.sector_id ? "manual" : null;
}

/** A IA/automação pode sobrescrever este setor? */
export function podeSobrescreverSetorManual(
  conversa: { sector_id: string | null; metadata: unknown },
  origem: OrigemDoSetor,
  sobrescreverSetorManual: boolean,
): boolean {
  if (origem === "manual") return true;
  if (sobrescreverSetorManual) return true;
  if (!conversa.sector_id) return true;
  return origemGravada(conversa) !== "manual";
}

/**
 * Metadados da auditoria — o "quem, de qual setor para qual" que a tela de
 * auditoria mostra. `de`/`para` são ids: o nome do setor muda, o id não.
 */
function metadadosDaAuditoria(
  entrada: EntradaDoSetor,
  de: string | null,
  para: string | null,
  redistribuiu: boolean,
  mudou: boolean,
): Record<string, unknown> {
  return {
    de,
    para,
    redistribuiu,
    mudou,
    origem: entrada.origem,
    actor_type: entrada.ator.tipo,
    ...(entrada.ator.id ? { actor_id: entrada.ator.id } : {}),
  };
}

/**
 * Grava a fila da conversa. Idempotente: pedir o setor que já está lá devolve
 * `ok` com `mudou:
 */
export async function definirSetorDaConversa(entrada: EntradaDoSetor): Promise<ResultadoDoSetor> {
  const { db, organizationId, conversationId, sectorId, origem } = entrada;
  const admin = entrada.admin ?? db;

  if (!entrada.moduloJaConferido) {
    // Módulo opcional da instalação (doc 213): desligado, setor não existe —
    // nem para ler, nem para escrever.
    if (!(await moduloLigado(admin, "setores"))) {
      return { ok: false, motivo: "setores_desligados", mensagem: "Departments are turned off on this installation." };
    }
  }

  // A conversa TEM de ser desta organização: o `organization_id` vem da fonte
  // confiável do chamador (sessão/contexto), nunca do payload que a IA escreve. …
  const { data: conversaCrua, error: erroConversa } = await db
    .from("conversations")
    .select("id, status, assigned_to_user_id, sector_id, metadata")
    .eq("id", conversationId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (erroConversa) {
    return { ok: false, motivo: "falha_ao_gravar", mensagem: erroConversa.message };
  }
  if (!conversaCrua) {
    return { ok: false, motivo: "conversa_nao_encontrada", mensagem: "Conversation not found." };
  }
  const conversa = conversaCrua as ConversaDoSetor;

  if (STATUS_ENCERRADOS.includes(conversa.status as (typeof STATUS_ENCERRADOS)[number])) {
    // Conversa encerrada não recebe fila: reclassificar o que já acabou só
    // produz relatório errado e, no caso da IA, reabre um atendimento que …
    return {
      ok: false,
      motivo: "conversa_encerrada",
      mensagem: "The conversation is closed and no longer accepts a department.",
    };
  }

  // O setor tem de existir NESTA organização. A FK composta do banco também
  // recusaria o contrário, mas ela recusa como erro de constraint (500 opaco) e …
  if (sectorId === null) {
    // Limpar a fila é gesto de gente na tela. A IA que devolve nulo por erro de
    // preenchimento não pode apagar a classificação da conversa — a recusa …
    if (origem !== "manual") {
      return {
        ok: false,
        motivo: "limpeza_nao_permitida",
        mensagem: "Provide an existing department: the AI and automation don't clear the conversation's department.",
      };
    }
  } else {
    const { data: setor, error: erroSetor } = await admin
      .from("attendant_sectors")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("id", sectorId)
      .maybeSingle();
    if (erroSetor) {
      return { ok: false, motivo: "falha_ao_gravar", mensagem: erroSetor.message };
    }
    if (!setor) {
      return { ok: false, motivo: "setor_inexistente", mensagem: "Department doesn't exist in this organization." };
    }
  }

  const de = conversa.sector_id ?? null;
  const mudou = de !== sectorId;

  // Auditoria: o mesmo evento da rota (a tela de auditoria não aprende um
  // segundo nome para o mesmo fato), com `origem` dizendo quem escolheu.
  const auditar = (redistribuiu: boolean) =>
    audit({
      action: "conversation.sector_changed",
      actorUserId: entrada.ator.userId ?? null,
      actorApiTokenId: entrada.ator.apiTokenId ?? null,
      organizationId,
      resourceType: "conversation",
      resourceId: conversationId,
      requestId: entrada.requestId ?? null,
      metadata: metadadosDaAuditoria(entrada, de, sectorId, redistribuiu, mudou),
    });

  if (!mudou) {
    if (origem === "manual") await auditar(false);
    return { ok: true, de, para: sectorId, mudou: false, redistribuiu: false };
  }

  if (!podeSobrescreverSetorManual(conversa, origem, entrada.sobrescreverSetorManual === true)) {
    return {
      ok: false,
      motivo: "setor_manual_preservado",
      mensagem:
        "This conversation's department was set by a person and isn't overwritten automatically.",
    };
  }

  // A marca anda junto com a coluna: os dois na MESMA escrita, senão a próxima
  // chamada leria um setor novo com a marca velha e a precedência erraria.
  const metadata =
    conversa.metadata && typeof conversa.metadata === "object"
      ? (conversa.metadata as Record<string, unknown>)
      : {};
  const { data: atualizada, error: erroUpdate } = await db
    .from("conversations")
    .update({ sector_id: sectorId, metadata: { ...metadata, [CHAVE_DA_ORIGEM_DO_SETOR]: origem } })
    .eq("id", conversationId)
    .eq("organization_id", organizationId)
    .select("id, sector_id, assigned_to_user_id, status")
    .maybeSingle();
  if (erroUpdate) {
    return { ok: false, motivo: "falha_ao_gravar", mensagem: erroUpdate.message };
  }
  if (!atualizada) {
    // Sumiu entre a leitura e a escrita (ou a RLS de UPDATE não deixou): não é
    // sucesso, e não é 404 de leitura — é a escrita que não alcançou a linha.
    return { ok: false, motivo: "falha_ao_gravar", mensagem: "No row was updated." };
  }

  // Sem dono e em aberto: o vínculo novo pede distribuição. A RPC é a MESMA que
  // o trigger de atribuição usa (`fn_request_channel_routing`) — não inventamos …
  let redistribuiu = false;
  if (!atualizada.assigned_to_user_id && STATUS_NA_FILA.includes(String(atualizada.status) as (typeof STATUS_NA_FILA)[number])) {
    const { error: erroFila } = await admin.rpc("fn_request_channel_routing", {
      p_org: organizationId,
      p_conversation: conversationId,
    });
    if (erroFila) {
      // A fila já está gravada; o evento de distribuição é o que faltou, e o
      // próximo ciclo de atribuição alcança a conversa.
      logger.error("conversation.sector: fn_request_channel_routing falhou", {
        message: erroFila.message,
      });
    } else {
      redistribuiu = true;
    }
  }

  // Auditoria — ver `auditar` acima: o mesmo evento, com a origem de quem
  // escolheu.
  await auditar(redistribuiu);

  return { ok: true, de, para: sectorId, mudou: true, redistribuiu };
}
