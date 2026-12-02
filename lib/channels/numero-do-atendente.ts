import type { SupabaseClient } from "@supabase/supabase-js";

export const CODIGO_NUMERO_DE_OUTRO = "conversa_em_numero_de_outro_atendente" as const;

export type CodigoDoNumero = typeof CODIGO_NUMERO_DE_OUTRO;

export interface QuadroDoNumero {
  roteamentoPorVendedor: boolean;
  atendenteRespondePelaSessao: boolean;
  atendenteTemNumero: boolean;
}

export type VereditoDoNumero = { ok: true } | { ok: false; codigo: CodigoDoNumero };

const WITHOUT_RULE_OF_NUMBER: QuadroDoNumero = {
  roteamentoPorVendedor: false,
  atendenteRespondePelaSessao: true,
  atendenteTemNumero: false,
};

export function vereditoDoNumero(board: QuadroDoNumero): VereditoDoNumero {
  if (!board.roteamentoPorVendedor) return { ok: true };
  if (board.atendenteRespondePelaSessao) return { ok: true };
  if (!board.atendenteTemNumero) return { ok: true };
  return { ok: false, codigo: CODIGO_NUMERO_DE_OUTRO };
}

export type LeituraDoNumero =
  | { leitura: "ok"; quadro: QuadroDoNumero }
  | { leitura: "indisponivel" };

export interface QuadroDoNumeroParams {
  organizationId: string;
  channelSessionId: string | null;
  provider: string | null;
  userId: string;
}

type RowOfSession = {
  id: string;
  provider: string | null;
  status: string | null;
  archived_at?: string | null;
  metadata?: Record<string, unknown> | null;
};

function connected(s: RowOfSession, provider: string | null): boolean {
  return (
    s.provider === provider &&
    s.status === "WORKING" &&
    !s.archived_at &&
    String(s.metadata?.disabled ?? "false") !== "true"
  );
}

export async function quadroDoNumero(
  db: SupabaseClient,
  p: QuadroDoNumeroParams,
): Promise<LeituraDoNumero> {
  if (!p.channelSessionId) return { leitura: "ok", quadro: WITHOUT_RULE_OF_NUMBER };

  const { data: policy, error: errorOfPolicy } = await db
    .from("channel_routing_policies")
    .select("id")
    .eq("organization_id", p.organizationId)
    .eq("channel_session_id", p.channelSessionId)
    .maybeSingle();
  if (errorOfPolicy) return { leitura: "indisponivel" };

  if (!policy) return { leitura: "ok", quadro: WITHOUT_RULE_OF_NUMBER };

  const { data: owners, error: errorOfOwners } = await db
    .from("channel_routing_responsibles")
    .select("user_id")
    .eq("organization_id", p.organizationId)
    .eq("policy_id", policy.id);
  if (errorOfOwners) return { leitura: "indisponivel" };

  const list = (owners ?? []).map((r) => String((r as { user_id: string }).user_id));
  if (list.length === 0) return { leitura: "ok", quadro: WITHOUT_RULE_OF_NUMBER };
  if (list.includes(p.userId)) {
    return {
      leitura: "ok",
      quadro: { roteamentoPorVendedor: true, atendenteRespondePelaSessao: true, atendenteTemNumero: true },
    };
  }

  const outside = (attendantHasNumber: boolean): LeituraDoNumero => ({
    leitura: "ok",
    quadro: { roteamentoPorVendedor: true, atendenteRespondePelaSessao: false, atendenteTemNumero: attendantHasNumber },
  });

  const { data: my, error: errorMy } = await db
    .from("channel_routing_responsibles")
    .select("policy_id")
    .eq("organization_id", p.organizationId)
    .eq("user_id", p.userId);
  if (errorMy) return { leitura: "indisponivel" };
  const myPolicies = (my ?? []).map((r) => String((r as { policy_id: string }).policy_id));
  if (myPolicies.length === 0) return outside(false);

  const { data: policies, error: errorPolicies } = await db
    .from("channel_routing_policies")
    .select("channel_session_id")
    .eq("organization_id", p.organizationId)
    .in("id", myPolicies);
  if (errorPolicies) return { leitura: "indisponivel" };
  const mySessions = (policies ?? []).map((r) =>
    String((r as { channel_session_id: string }).channel_session_id),
  );
  if (mySessions.length === 0) return outside(false);

  const { data: sessions, error: errorSessions } = await db
    .from("channel_sessions")
    .select("id, provider, status, archived_at, metadata")
    .eq("organization_id", p.organizationId)
    .in("id", mySessions);
  if (errorSessions) return { leitura: "indisponivel" };

  return outside(((sessions ?? []) as RowOfSession[]).some((s) => connected(s, p.provider)));
}

export const MENSAGEM_DO_NUMERO: Record<CodigoDoNumero, string> = {
  [CODIGO_NUMERO_DE_OUTRO]:
    "This conversation is on another agent's number, and you have your own number. Reply to the customer from the conversation on your number, or ask for this one to be transferred to you.",
};

export interface ConversaQueContinua {
  id: string;
  nome: string | null;
  propria: boolean;
}

export interface ConversaQueContinuaParams {
  organizationId: string;
  conversationId: string;
  userId: string;
}

type RowOfContinues = {
  id: string;
  assigned_to_user_id: string | null;
  assigned_to_user_name: string | null;
};

export async function conversaQueContinua(
  db: SupabaseClient,
  p: ConversaQueContinuaParams,
): Promise<ConversaQueContinua | null> {
  const { data: target, error: errorOfTarget } = await db.rpc("fn_conversa_que_continua", {
    p_organization_id: p.organizationId,
    p_conversation_id: p.conversationId,
    p_user_id: p.userId,
  });
  if (errorOfTarget || !target) return null;

  const { data: row, error: errorOfRow } = await db
    .from("conversations")
    .select("id, assigned_to_user_id, assigned_to_user_name")
    .eq("organization_id", p.organizationId)
    .eq("id", target as string)
    .maybeSingle();
  if (errorOfRow || !row) return null;

  const conversation = row as RowOfContinues;
  return {
    id: conversation.id,
    nome: conversation.assigned_to_user_name ?? null,
    propria: conversation.assigned_to_user_id === p.userId || conversation.assigned_to_user_id === null,
  };
}

export function modeloDaContinua(c: Pick<ConversaQueContinua, "nome" | "propria">): string {
  if (c.propria) {
    return "This conversation continues on your number, in another conversation with the same contact. Open that conversation to reply.";
  }
  if (c.nome) {
    return "This conversation continues on {nome}'s number, in another conversation with the same contact. Open that conversation to reply.";
  }
  return "This conversation continues in another conversation with the same contact, on another agent's number. Open that conversation to reply.";
}

export function mensagemDaContinua(c: ConversaQueContinua, translate: (t: string) => string): string {
  return translate(modeloDaContinua(c)).replace("{nome}", c.nome ?? "");
}

export interface AvisoDaContinua {
  conversaId: string;
  modelo: string;
  nome: string | null;
}

export function avisoDaContinua(
  code: string | undefined,
  details: Record<string, unknown> | undefined,
): AvisoDaContinua | null {
  if (code !== CODIGO_NUMERO_DE_OUTRO) return null;
  const raw = details?.conversa_que_continua;
  if (!raw || typeof raw !== "object") return null;
  const c = raw as { id?: unknown; nome?: unknown; propria?: unknown };
  if (typeof c.id !== "string" || c.id === "") return null;
  const name = typeof c.nome === "string" ? c.nome : null;
  return {
    conversaId: c.id,
    modelo: modeloDaContinua({ nome: name, propria: c.propria === true }),
    nome: name,
  };
}
