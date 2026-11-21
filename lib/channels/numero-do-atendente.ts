/**
 * DE QUEM É O NÚMERO DESTA CONVERSA — a pergunta que o envio humano faz antes de
 * gravar a mensagem (#3642, doc 237).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

/** O atendente tem número próprio, mas esta conversa está no de outra pessoa. */
export const CODIGO_NUMERO_DE_OUTRO = "conversa_em_numero_de_outro_atendente" as const;

export type CodigoDoNumero = typeof CODIGO_NUMERO_DE_OUTRO;

/** O que a decisão precisa saber — já lido, sem banco. */
export interface QuadroDoNumero {
  /** O número da conversa está sob roteamento por vendedor (policy com responsáveis)? */
  roteamentoPorVendedor: boolean;
  /** Quem está enviando responde por esse número? */
  atendenteRespondePelaSessao: boolean;
  /** Quem está enviando tem número próprio CONECTADO, do mesmo canal da conversa? */
  atendenteTemNumero: boolean;
}

export type VereditoDoNumero = { ok: true } | { ok: false; codigo: CodigoDoNumero };

/** O quadro de quem não tem o que decidir: instalação sem um número por vendedor. */
const SEM_REGRA_DE_NUMERO: QuadroDoNumero = {
  roteamentoPorVendedor: false,
  atendenteRespondePelaSessao: true,
  atendenteTemNumero: false,
};

/** A resposta, e só ela: pode ou não pode, e por quê. */
export function vereditoDoNumero(quadro: QuadroDoNumero): VereditoDoNumero {
  if (!quadro.roteamentoPorVendedor) return { ok: true };
  if (quadro.atendenteRespondePelaSessao) return { ok: true };
  if (!quadro.atendenteTemNumero) return { ok: true };
  return { ok: false, codigo: CODIGO_NUMERO_DE_OUTRO };
}

export type LeituraDoNumero =
  | { leitura: "ok"; quadro: QuadroDoNumero }
  | { leitura: "indisponivel" };

export interface QuadroDoNumeroParams {
  organizationId: string;
  /** A sessão da CONVERSA — o número em que ela está hoje. */
  channelSessionId: string | null;
  /** O canal (`channel_sessions.provider`) da sessão da conversa. */
  provider: string | null;
  /** Quem está enviando (o ator humano). */
  userId: string;
}

type LinhaDeSessao = {
  id: string;
  provider: string | null;
  status: string | null;
  archived_at?: string | null;
  metadata?: Record<string, unknown> | null;
};

/** A régua de "número conectado" da `fn_numero_da_transferencia`, do lado de cá. */
function conectado(s: LinhaDeSessao, provider: string | null): boolean {
  return (
    s.provider === provider &&
    s.status === "WORKING" &&
    !s.archived_at &&
    String(s.metadata?.disabled ?? "false") !== "true"
  );
}

/** Lê as tabelas do roteamento e devolve o quadro da decisão. */
export async function quadroDoNumero(
  db: SupabaseClient,
  p: QuadroDoNumeroParams,
): Promise<LeituraDoNumero> {
  if (!p.channelSessionId) return { leitura: "ok", quadro: SEM_REGRA_DE_NUMERO };

  const { data: policy, error: erroDaPolicy } = await db
    .from("channel_routing_policies")
    .select("id")
    .eq("organization_id", p.organizationId)
    .eq("channel_session_id", p.channelSessionId)
    .maybeSingle();
  if (erroDaPolicy) return { leitura: "indisponivel" };

  // Sem policy no número: a instalação não separa números por vendedor. Nada a
  // decidir, e nada muda no envio.
  if (!policy) return { leitura: "ok", quadro: SEM_REGRA_DE_NUMERO };

  const { data: responsaveis, error: erroDosResponsaveis } = await db
    .from("channel_routing_responsibles")
    .select("user_id")
    .eq("organization_id", p.organizationId)
    .eq("policy_id", policy.id);
  if (erroDosResponsaveis) return { leitura: "indisponivel" };

  const lista = (responsaveis ?? []).map((r) => String((r as { user_id: string }).user_id));
  // Policy sem responsáveis = número em montagem (ou legado da 0228 sem lista):
  if (lista.length === 0) return { leitura: "ok", quadro: SEM_REGRA_DE_NUMERO };
  if (lista.includes(p.userId)) {
    return {
      leitura: "ok",
      quadro: { roteamentoPorVendedor: true, atendenteRespondePelaSessao: true, atendenteTemNumero: true },
    };
  }

  const fora = (atendenteTemNumero: boolean): LeituraDoNumero => ({
    leitura: "ok",
    quadro: { roteamentoPorVendedor: true, atendenteRespondePelaSessao: false, atendenteTemNumero },
  });

  const { data: meus, error: erroMeus } = await db
    .from("channel_routing_responsibles")
    .select("policy_id")
    .eq("organization_id", p.organizationId)
    .eq("user_id", p.userId);
  if (erroMeus) return { leitura: "indisponivel" };
  const minhasPolicies = (meus ?? []).map((r) => String((r as { policy_id: string }).policy_id));
  if (minhasPolicies.length === 0) return fora(false);

  const { data: politicas, error: erroPoliticas } = await db
    .from("channel_routing_policies")
    .select("channel_session_id")
    .eq("organization_id", p.organizationId)
    .in("id", minhasPolicies);
  if (erroPoliticas) return { leitura: "indisponivel" };
  const minhasSessoes = (politicas ?? []).map((r) =>
    String((r as { channel_session_id: string }).channel_session_id),
  );
  if (minhasSessoes.length === 0) return fora(false);

  const { data: sessoes, error: erroSessoes } = await db
    .from("channel_sessions")
    .select("id, provider, status, archived_at, metadata")
    .eq("organization_id", p.organizationId)
    .in("id", minhasSessoes);
  if (erroSessoes) return { leitura: "indisponivel" };

  return fora(((sessoes ?? []) as LinhaDeSessao[]).some((s) => conectado(s, p.provider)));
}

/** A frase do erro, no idioma de quem está atendendo. */
export const MENSAGEM_DO_NUMERO: Record<CodigoDoNumero, string> = {
  [CODIGO_NUMERO_DE_OUTRO]:
    "This conversation is on another agent's number, and you have your own number. Reply to the customer from the conversation on your number, or ask for this one to be transferred to you.",
};

/** PARA ONDE A CONVERSA CONTINUA (#3732). */
export interface ConversaQueContinua {
  /** A conversa nova, a que o atendente deve abrir para responder. */
  id: string;
  /** Quem atende esse número hoje — `null` quando não há nome gravado. */
  nome: string | null;
  /** O número da conversa que continua é o de quem está enviando? */
  propria: boolean;
}

export interface ConversaQueContinuaParams {
  organizationId: string;
  /** A conversa em que o envio foi recusado. */
  conversationId: string;
  /** Quem está enviando. */
  userId: string;
}

type LinhaDaContinua = {
  id: string;
  assigned_to_user_id: string | null;
  assigned_to_user_name: string | null;
};

/** Lê a conversa que continua, para o aviso da recusa. */
export async function conversaQueContinua(
  db: SupabaseClient,
  p: ConversaQueContinuaParams,
): Promise<ConversaQueContinua | null> {
  const { data: alvo, error: erroDoAlvo } = await db.rpc("fn_conversa_que_continua", {
    p_organization_id: p.organizationId,
    p_conversation_id: p.conversationId,
    p_user_id: p.userId,
  });
  if (erroDoAlvo || !alvo) return null;

  const { data: linha, error: erroDaLinha } = await db
    .from("conversations")
    .select("id, assigned_to_user_id, assigned_to_user_name")
    .eq("organization_id", p.organizationId)
    .eq("id", alvo as string)
    .maybeSingle();
  if (erroDaLinha || !linha) return null;

  const conversa = linha as LinhaDaContinua;
  return {
    id: conversa.id,
    nome: conversa.assigned_to_user_name ?? null,
    // Sem dono também é "no seu número": a conversa que continua está sempre
    // num número de quem envia (é assim que `fn_conversa_que_continua` a acha). …
    propria: conversa.assigned_to_user_id === p.userId || conversa.assigned_to_user_id === null,
  };
}

/**
 * A frase do aviso, como MODELO — a interpolação do nome vem DEPOIS da
 * tradução, nos dois lados (servidor e tela).
 */
export function modeloDaContinua(c: Pick<ConversaQueContinua, "nome" | "propria">): string {
  if (c.propria) {
    return "This conversation continues on your number, in another conversation with the same contact. Open that conversation to reply.";
  }
  if (c.nome) {
    return "This conversation continues on {nome}'s number, in another conversation with the same contact. Open that conversation to reply.";
  }
  return "This conversation continues in another conversation with the same contact, on another agent's number. Open that conversation to reply.";
}

/** O modelo já traduzido e com o nome de quem atende — o caminho do servidor. */
export function mensagemDaContinua(c: ConversaQueContinua, traduzir: (t: string) => string): string {
  return traduzir(modeloDaContinua(c)).replace("{nome}", c.nome ?? "");
}

/** O que a TELA faz com a recusa do envio (#3732). */
export interface AvisoDaContinua {
  conversaId: string;
  /** O modelo em português — quem traduz é a tela (`t`), que é quem sabe o idioma. */
  modelo: string;
  nome: string | null;
}

export function avisoDaContinua(
  codigo: string | undefined,
  detalhes: Record<string, unknown> | undefined,
): AvisoDaContinua | null {
  if (codigo !== CODIGO_NUMERO_DE_OUTRO) return null;
  const bruto = detalhes?.conversa_que_continua;
  if (!bruto || typeof bruto !== "object") return null;
  const c = bruto as { id?: unknown; nome?: unknown; propria?: unknown };
  if (typeof c.id !== "string" || c.id === "") return null;
  const nome = typeof c.nome === "string" ? c.nome : null;
  return {
    conversaId: c.id,
    modelo: modeloDaContinua({ nome, propria: c.propria === true }),
    nome,
  };
}
