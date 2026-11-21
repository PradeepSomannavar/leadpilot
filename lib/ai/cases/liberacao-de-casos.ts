/**
 * DE QUEM É A PERMISSÃO DE ABRIR CASO — a pergunta que a tela de Casos precisa
 * responder ANTES de mostrar um vazio.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/** O que a leitura conseguiu afirmar sobre a chave. */
export type EstadoDaChaveDeCasos = "ligada" | "desligada" | "indefinida";

export interface LiberacaoDeCasos {
  estado: EstadoDaChaveDeCasos;
  /**
   * Só tem sentido quando `estado === "desligada"`: algum RASCUNHO (não
   * publicado) já tem a chave ligada. O vazio então é "falta publicar".
   */
  rascunhoLigado: boolean;
  /** O agente da organização, quando existe exatamente um — alvo do link direto. */
  agenteUnicoId: string | null;
  /** Quantos agentes vivos (não arquivados) a organização tem. */
  agentes: number;
}

export const LIBERACAO_INDEFINIDA: LiberacaoDeCasos = {
  estado: "indefinida",
  rascunhoLigado: false,
  agenteUnicoId: null,
  agentes: 0,
};

interface AgenteRow {
  id: string;
  published_version_id: string | null;
}

interface VersaoRow {
  id: string;
  agent_id: string;
  status: string | null;
  cases_enabled: boolean | null;
}

/**
 * Lê a organização inteira e responde se algum agente publicado consegue abrir
 * caso. Duas consultas em vez de um embed:
 */
export async function lerLiberacaoDeCasos(
  client: SupabaseClient,
  organizationId: string,
): Promise<LiberacaoDeCasos> {
  const { data: agentes, error: erroAgentes } = await client
    .from("ai_agents")
    .select("id, published_version_id")
    .eq("organization_id", organizationId)
    .is("archived_at", null);
  if (erroAgentes) {
    logger.error("[ai/cases] não consegui listar os agentes — a tela não pode dizer que a chave está desligada", {
      organization_id: organizationId,
      detail: erroAgentes.message.slice(0, 200),
    });
    return LIBERACAO_INDEFINIDA;
  }
  const vivos = (agentes ?? []) as AgenteRow[];

  const { data: versoes, error: erroVersoes } = await client
    .from("ai_agent_versions")
    .select("id, agent_id, status, cases_enabled")
    .eq("organization_id", organizationId)
    .eq("cases_enabled", true);
  if (erroVersoes) {
    logger.error("[ai/cases] não consegui ler as versões dos agentes — a tela não pode dizer que a chave está desligada", {
      organization_id: organizationId,
      detail: erroVersoes.message.slice(0, 200),
    });
    return LIBERACAO_INDEFINIDA;
  }
  const todas = (versoes ?? []) as VersaoRow[];
  const porId = new Map(todas.map((v) => [v.id, v]));
  const agentesVivos = new Set(vivos.map((a) => a.id));

  // Ligada = a versão que o motor de fato lê (o ponteiro publicado) tem a chave.
  const ligada = vivos.some(
    (a) => a.published_version_id !== null && porId.get(a.published_version_id)?.cases_enabled === true,
  );
  if (ligada) {
    return { estado: "ligada", rascunhoLigado: false, agenteUnicoId: null, agentes: vivos.length };
  }

  const rascunhoLigado = todas.some(
    (v) => v.status === "draft" && v.cases_enabled === true && agentesVivos.has(v.agent_id),
  );

  return {
    estado: "desligada",
    rascunhoLigado,
    // `vivos[0]` é `indefinido` para o TS sob `noUncheckedIndexedAccess`, mesmo
    // com o `length === 1` ao lado: a checagem de tamanho não estreita o índice.
    agenteUnicoId: vivos.length === 1 ? (vivos[0]?.id ?? null) : null,
    agentes: vivos.length,
  };
}

export type MotivoDoVazioDeCasos = "sem_agente" | "chave_desligada" | "falta_publicar";

export interface AvisoDeVazioDeCasos {
  motivo: MotivoDoVazioDeCasos;
  /** Para onde o botão leva. `null` = este papel não abre a tela do agente. */
  href: string | null;
  alvo: "agente" | "lista";
  /** Quem pode de fato mudar e publicar a chave (admin). */
  podeEditar: boolean;
}

export interface PermissoesDoLeitor {
  /** Abre `/app/ai/agents/[id]` (manager+). Abaixo disso a página redireciona 403. */
  podeVerAgente: boolean;
  /** Muda e publica versão (admin). */
  podeEditar: boolean;
}

/**
 * Traduz a leitura em um aviso para a tela — ou em `null`, que é o caso normal
 * (alguém pode abrir caso: o vazio é "ninguém pediu ainda" e não se explica).
 */
export function avisoDeVazioDeCasos(
  liberacao: LiberacaoDeCasos,
  permissoes: PermissoesDoLeitor,
): AvisoDeVazioDeCasos | null {
  if (liberacao.estado !== "desligada") return null;

  const alvo: "agente" | "lista" = liberacao.agenteUnicoId !== null ? "agente" : "lista";
  // Link só para quem a página do agente deixa entrar. Para o papel `agent`
  // (que VÊ a tela de Casos mas não a de agente), um link aqui seria um 403 …
  const href = permissoes.podeVerAgente
    ? alvo === "agente"
      ? `/app/ai/agents/${liberacao.agenteUnicoId}#cases_enabled`
      : "/app/ai/agents"
    : null;

  const motivo: MotivoDoVazioDeCasos =
    liberacao.agentes === 0 ? "sem_agente" : liberacao.rascunhoLigado ? "falta_publicar" : "chave_desligada";

  return { motivo, href, alvo, podeEditar: permissoes.podeEditar };
}
