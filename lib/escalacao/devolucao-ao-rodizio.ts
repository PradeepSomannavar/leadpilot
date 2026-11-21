/** DEVOLUÇÃO AO RODÍZIO — a regra pura, sem banco (issue #2985, fatia 1). */
import { modoProtegeODono } from "@/lib/ai/elegibilidade/ia-com-dono";
import { PRAZO_MAX_MINUTOS, PRAZO_MIN_MINUTOS } from "@/lib/escalacao/devolucao-automatica";

/**
 * A faixa do prazo é a MESMA da devolução ao agente (`devolucao-automatica.ts`):
 * abaixo de 5 min a devolução volta no meio da digitação;
 */

/** Quantas devoluções antes de a conversa sair do ciclo. */
export const MAX_DEVOLUCOES_AO_RODIZIO = 2;

/** Por quanto tempo a pessoa devolvida fica fora DESTA conversa. */
export const JANELA_DE_EXCLUSAO_MINUTOS = 24 * 60;

/** A TRAVA DAS 3 HORAS (issue #2985), e por que ela existe */
export const JANELA_DE_ENTREGA_RECENTE_MINUTOS = 3 * 60;

/** Chave do objeto dentro de `conversations.metadata`. */
export const CHAVE_DA_DEVOLUCAO_AO_RODIZIO = "devolucao_ao_rodizio";

/** Status em que faz sentido devolver — os mesmos das regras irmãs. */
const STATUS_DEVOLVIVEIS = new Set(["open", "pending", "claimed", "ai_handling"]);

/** O evento de atribuição que veio do rodízio (`fn_channel_routing_claim`). */
export const MOTIVO_DO_RODIZIO = "routing";

export interface ExclusaoDoRodizio {
  /** Quem não recebe esta conversa de novo dentro da janela. */
  user_id: string;
  /** ISO — fim da janela. Exclusão vencida não exclui ninguém. */
  ate: string;
}

export interface MarcasDeDevolucaoAoRodizio {
  devolucoes: number;
  exclusoes: ExclusaoDoRodizio[];
  ultima_devolucao_em?: string;
}

/**
 * A linha da conversa como o cron a lê, já com o que só o banco sabe sobre o
 * ÚLTIMO evento de atribuição.
 */
export interface ConversaEntregueAoRodizio {
  id: string;
  organization_id: string;
  status: string | null;
  assigned_to_user_id: string | null;
  metadata: unknown;
  /** `reason` do último evento de atribuição; `null` quando não há evento nenhum. */
  ultimoEventoMotivo: string | null;
  /** `created_at` do último evento de atribuição — o instante da entrega. */
  entregueEm: string | null;
}

/**
 * Lê o prazo de `organizations.settings`. Ausente, nulo ou fora da faixa é
 * "nunca" — o padrão de quem nunca abriu a tela.
 */
export function lerPrazoDeDevolucaoAoRodizioMinutos(settings: unknown): number | null {
  const routing = (settings as { routing?: unknown } | null)?.routing;
  const valor = (routing as { unanswered_return_minutes?: unknown } | null)
    ?.unanswered_return_minutes;
  if (typeof valor !== "number" || !Number.isFinite(valor)) return null;
  if (valor < PRAZO_MIN_MINUTOS || valor > PRAZO_MAX_MINUTOS) return null;
  return Math.floor(valor);
}

/** O objeto de marcas, ou o vazio — nunca lança, nunca inventa. */
export function lerMarcasDeDevolucaoAoRodizio(metadata: unknown): MarcasDeDevolucaoAoRodizio {
  const vazio: MarcasDeDevolucaoAoRodizio = { devolucoes: 0, exclusoes: [] };
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return vazio;
  const bruto = (metadata as Record<string, unknown>)[CHAVE_DA_DEVOLUCAO_AO_RODIZIO];
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return vazio;
  const objeto = bruto as Record<string, unknown>;

  const devolucoes =
    typeof objeto.devolucoes === "number" && Number.isFinite(objeto.devolucoes) && objeto.devolucoes > 0
      ? Math.floor(objeto.devolucoes)
      : 0;

  const exclusoes: ExclusaoDoRodizio[] = Array.isArray(objeto.exclusoes)
    ? objeto.exclusoes.flatMap((entrada) => {
        if (!entrada || typeof entrada !== "object" || Array.isArray(entrada)) return [];
        const item = entrada as Record<string, unknown>;
        if (typeof item.user_id !== "string" || item.user_id.length === 0) return [];
        if (typeof item.ate !== "string" || Number.isNaN(Date.parse(item.ate))) return [];
        return [{ user_id: item.user_id, ate: item.ate }];
      })
    : [];

  const ultima =
    typeof objeto.ultima_devolucao_em === "string" && !Number.isNaN(Date.parse(objeto.ultima_devolucao_em))
      ? objeto.ultima_devolucao_em
      : undefined;

  return { devolucoes, exclusoes, ...(ultima ? { ultima_devolucao_em: ultima } : {}) };
}

/** Quantas devoluções esta conversa já levou. */
export function contarDevolucoesAoRodizio(metadata: unknown): number {
  return lerMarcasDeDevolucaoAoRodizio(metadata).devolucoes;
}

/** A pessoa está fora desta conversa AGORA? Exclusão vencida não exclui. */
export function pessoaExcluidaDoRodizio(metadata: unknown, userId: string, agoraMs: number): boolean {
  return lerMarcasDeDevolucaoAoRodizio(metadata).exclusoes.some(
    (e) => e.user_id === userId && Date.parse(e.ate) > agoraMs,
  );
}

/**
 * O rodízio respeita a exclusão AQUI — é a única adaptação da regra irmã que o
 * caminho de distribuição precisa.
 */
export function filtrarCandidatosExcluidos<T extends { userId: string }>(
  candidatos: readonly T[],
  metadata: unknown,
  agoraMs: number,
): T[] {
  const { exclusoes } = lerMarcasDeDevolucaoAoRodizio(metadata);
  if (exclusoes.length === 0) return [...candidatos];
  return candidatos.filter(
    (c) => !exclusoes.some((e) => e.user_id === c.userId && Date.parse(e.ate) > agoraMs),
  );
}

/**
 * A marca que a devolução grava: mais uma devolução contada, a pessoa fora por
 * 24 h e as exclusões vencidas podadas (senão o metadata cresce para sempre). …
 */
export function registrarDevolucaoAoRodizio(
  metadata: unknown,
  userId: string,
  agoraMs: number,
): Record<string, unknown> {
  const atuais = lerMarcasDeDevolucaoAoRodizio(metadata);
  const vivas = atuais.exclusoes.filter((e) => Date.parse(e.ate) > agoraMs && e.user_id !== userId);
  const ate = new Date(agoraMs + JANELA_DE_EXCLUSAO_MINUTOS * 60_000).toISOString();
  const base =
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? { ...(metadata as Record<string, unknown>) }
      : {};
  return {
    ...base,
    [CHAVE_DA_DEVOLUCAO_AO_RODIZIO]: {
      devolucoes: atuais.devolucoes + 1,
      exclusoes: [...vivas, { user_id: userId, ate }],
      ultima_devolucao_em: new Date(agoraMs).toISOString(),
    } satisfies MarcasDeDevolucaoAoRodizio,
  };
}

/**
 * A METADE DAS MENSAGENS. Saiu alguma mensagem de GENTE depois da entrega?
 * `sent_via` `user` é o inbox;
 */
export function houveRespostaHumanaDepoisDaEntrega(
  entregueEm: string,
  ultimaRespostaHumanaEm: string | null,
): boolean {
  if (!ultimaRespostaHumanaEm) return false;
  const entrega = Date.parse(entregueEm);
  const resposta = Date.parse(ultimaRespostaHumanaEm);
  if (Number.isNaN(entrega) || Number.isNaN(resposta)) return true;
  return resposta > entrega;
}

export interface Selecao {
  prazoPorOrg: ReadonlyMap<string, number>;
  agoraMs: number;
}

export type MotivoDeNaoDevolver =
  | "sem_prazo"
  | "status_nao_devolvivel"
  | "ia_com_dono"
  | "sem_dono"
  | "ciclos_esgotados"
  | "ultimo_evento_nao_e_rodizio"
  | "sem_entrega"
  | "entrega_antiga"
  | "dentro_do_prazo";

/** O PORTÃO BARATO: tudo o que o banco responde sem tocar em mensagem. */
export function avaliarEntregaAoRodizio(
  c: ConversaEntregueAoRodizio,
  sel: Selecao,
): { candidata: true; minutos: number; entregueEm: string } | { candidata: false; motivo: MotivoDeNaoDevolver } {
  const minutos = sel.prazoPorOrg.get(c.organization_id);
  if (minutos === undefined) return { candidata: false, motivo: "sem_prazo" };
  if (!STATUS_DEVOLVIVEIS.has(c.status ?? "")) return { candidata: false, motivo: "status_nao_devolvivel" };
  // #3967: no modo "IA com o dono" a IA responde SEM soltar o dono, então
  // "ninguém respondeu" nunca é abandono — é o desenho.
  if (modoProtegeODono({ metadata: c.metadata, assignedToUserId: c.assigned_to_user_id })) {
    return { candidata: false, motivo: "ia_com_dono" };
  }
  // Sem dono não há entrega para desfazer: a devolução já aconteceu, ou a
  // conversa nunca foi do rodízio. Nos dois casos não há nada a fazer.
  if (c.assigned_to_user_id === null) return { candidata: false, motivo: "sem_dono" };
  if (contarDevolucoesAoRodizio(c.metadata) >= MAX_DEVOLUCOES_AO_RODIZIO) {
    return { candidata: false, motivo: "ciclos_esgotados" };
  }
  if (c.ultimoEventoMotivo !== MOTIVO_DO_RODIZIO) {
    return { candidata: false, motivo: "ultimo_evento_nao_e_rodizio" };
  }
  const entregaMs = c.entregueEm === null ? NaN : Date.parse(c.entregueEm);
  if (Number.isNaN(entregaMs)) return { candidata: false, motivo: "sem_entrega" };
  // A trava de estoque vem ANTES do prazo: com ela, "entregue há dias" sai por
  // `entrega_antiga` e não por `dentro_do_prazo` — o motivo importa para quem …
  if (sel.agoraMs - entregaMs > JANELA_DE_ENTREGA_RECENTE_MINUTOS * 60_000) {
    return { candidata: false, motivo: "entrega_antiga" };
  }
  if (sel.agoraMs - entregaMs < minutos * 60_000) return { candidata: false, motivo: "dentro_do_prazo" };
  return { candidata: true, minutos, entregueEm: c.entregueEm! };
}

/** As conversas que passaram no portão, cada uma com o prazo e a entrega. */
export function selecionarCandidatasAoRodizio(
  conversas: readonly ConversaEntregueAoRodizio[],
  sel: Selecao,
): Array<{ conversa: ConversaEntregueAoRodizio; minutos: number; entregueEm: string }> {
  const out: Array<{ conversa: ConversaEntregueAoRodizio; minutos: number; entregueEm: string }> = [];
  for (const conversa of conversas) {
    const r = avaliarEntregaAoRodizio(conversa, sel);
    if (r.candidata) out.push({ conversa, minutos: r.minutos, entregueEm: r.entregueEm });
  }
  return out;
}
