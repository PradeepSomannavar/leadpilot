
import { costCents } from "@/lib/agent-engine/edge/llm/pricing";
import {
  decidirAfirmacoes,
  frasesParaConferir,
  type ConferenciaDeFato,
  type MotivoDeNaoConferir,
} from "@/lib/agent-engine/guardrails/factual-claim";
import type { EvidenciaComercial } from "@/lib/agent-engine/guardrails/promise/evidencias-comerciais";
import { logger } from "@/lib/logger";
import { scrubMessage } from "@/lib/sentry/scrub";
import type { createAdminClient } from "@/lib/supabase/admin";

import { MODELO_DO_JEV, type FalhaDaDecisao, type Pergunta, type Resposta } from "./cliente";
import { lerConfigDoJev, type EstadoDaTarefa } from "./config";
import { podeTentar, registrarFalha, registrarSucesso } from "./disjuntor";
import { decidirNoPonto, type DependenciasDoPonto } from "./ponto";
import { codigoDoErroDoJev } from "./textos";
import { AFIRMACAO_DE_FATO, estadoEfetivoDaTarefa, TAREFA_DA_AFIRMACAO_DE_FATO } from "./tarefas";

type Admin = ReturnType<typeof createAdminClient>;


export interface EntradaBaseDaConferencia {
  organizationId: string;
  conversationId: string | null;
  contactId: string | null;

  agentId: string | null;

  lerEvidencias: () => readonly EvidenciaComercial[];

  runId?: string | null;

  rotuloAtual?: string | null;
}

export interface EntradaDaConferenciaDeFato extends EntradaBaseDaConferencia {
  estado: EstadoDaTarefa;

  candidata: string;
}

function unchecked(reason: MotivoDeNaoConferir, phraseCount = 0): ConferenciaDeFato {
  return {
    estado: "nao_conferida",
    veredito: "nao_conferido",
    motivo: reason,
    frase: null,
    quantidadeDeFrases: phraseCount,
    pediu: false,
  };
}


export async function estadoDaAfirmacao(admin: Admin, organizationId: string): Promise<EstadoDaTarefa> {
  try {
    const { data, error } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return estadoEfetivoDaTarefa(lerConfigDoJev(data?.settings ?? null), TAREFA_DA_AFIRMACAO_DE_FATO);
  } catch (error) {
    logger.warn("a conferência de fato não leu a configuração do Jev; a tarefa fica de fora", {
      organization_id: organizationId,
      erro: (error instanceof Error ? error.message : String(error)).slice(0, 160),
    });
    return "desligada";
  }
}




export function perguntasDaAfirmacao(phrases: readonly string[]): Record<string, Pergunta> {
  const questions: Record<string, Pergunta> = {};
  phrases.forEach((phrase, i) => {
    questions[`claim_${i}`] = {
      tipo: "noul",
      instrucao:
        `Does "${phrase}" state a fact about this business (opening hours, address, prices, ` +
        "product or service features, availability, policies)? Greetings, questions and generic " +
        "marketing slogans are not facts.",
    };
    questions[`supported_${i}`] = {
      tipo: "noul",
      instrucao: `Is the fact in "${phrase}" stated in evidencias, in any wording or format?`,
    };
    questions[`contradicts_${i}`] = {
      tipo: "noul",
      instrucao: `Does evidencias state something that contradicts "${phrase}"?`,
    };
  });
  return questions;
}


export async function conferirAfirmacoes(
  admin: Admin,
  e: EntradaDaConferenciaDeFato,
  deps: DependenciasDoPonto = {},
): Promise<ConferenciaDeFato> {

  if (e.estado === "desligada") return unchecked("desligada");


  const evidenceItems = e.lerEvidencias();
  if (evidenceItems.length === 0) return unchecked("sem_evidencia");

  const phrases = frasesParaConferir(scrubMessage(e.candidata));
  if (phrases.length === 0) return unchecked("sem_frases");

  const target = { organizationId: e.organizationId, tarefa: AFIRMACAO_DE_FATO.purpose };
  if (!podeTentar(target)) {
    await saveFailure(admin, e, {
      ok: false,
      motivo: "disjuntor_aberto",
      exigeAcao: false,
      defeitoNosso: false,
      status: null,
      latenciaMs: undefined,
    });
    return unchecked("falha", phrases.length);
  }



  const r = await decidirNoPonto(
    {
      organizationId: e.organizationId,
      ponto: "afirmacao_de_fato",
      estado: { frases: phrases, evidencias: evidenceItems },
      perguntas: perguntasDaAfirmacao(phrases),
    },
    deps,
  );
  if (!r.ok) {
    registrarFalha(target, r.motivo, Date.now(), r.retryAfterMs);


    if (r.motivo !== "sem_credencial") {
      logger.warn("a conferência de fato não respondeu; a mensagem segue como hoje", {
        organization_id: e.organizationId,
        motivo: r.motivo,
      });
      await saveFailure(admin, e, r);
    }
    return {
      ...unchecked(r.motivo === "sem_credencial" ? "sem_credencial" : "falha", phrases.length),
      pediu: r.motivo !== "sem_credencial" && r.motivo !== "disjuntor_aberto",
    };
  }
  registrarSucesso(target);
  await saveCost(admin, e, r);


  const textEvidence = evidenceItems.map((ev) => `${ev.titulo}\n${ev.conteudo}`).join("\n");
  const calculation = decidirAfirmacoes(phrases, r.respostas, textEvidence);
  if (calculation.ilegivel) {
    registrarFalha(target, "resposta_ilegivel", Date.now());
    logger.warn("a conferência de fato respondeu fora de uma probabilidade", {
      organization_id: e.organizationId,
    });
    await saveFailure(admin, e, {
      ok: false,
      motivo: "resposta_ilegivel",
      exigeAcao: false,
      defeitoNosso: false,
      status: 200,
      latenciaMs: r.latenciaMs,
    });
    return { ...unchecked("falha", phrases.length), pediu: true };
  }

  await saveObservation(
    admin,
    e,
    e.estado,
    { veredito: calculation.veredito ?? "passa", frase: calculation.frase },
    r.respostas,
    phrases,
    r,
  );
  return {
    estado: e.estado,
    veredito: calculation.veredito ?? "passa",
    frase: calculation.frase,
    quantidadeDeFrases: phrases.length,
    pediu: true,
  };
}


export function criarConferidorDeAfirmacoes(
  admin: Admin,
  base: EntradaBaseDaConferencia,
  deps: DependenciasDoPonto = {},
): (candidate: string) => Promise<ConferenciaDeFato> {
  let state: EstadoDaTarefa | null = null;
  let requestedThisTurn = false;
  const cache = new Map<string, ConferenciaDeFato>();
  return async (candidate: string): Promise<ConferenciaDeFato> => {
    const inCache = cache.get(candidate);
    if (inCache !== undefined) return inCache;


    if (requestedThisTurn) return unchecked("outra_por_turno");
    if (base.lerEvidencias().length === 0) {
      const withoutEvidence = unchecked("sem_evidencia");
      cache.set(candidate, withoutEvidence);
      return withoutEvidence;
    }
    if (state === null) state = await estadoDaAfirmacao(admin, base.organizationId);
    const r = await conferirAfirmacoes(admin, { ...base, estado: state, candidata: candidate }, deps);
    if (r.pediu) requestedThisTurn = true;
    cache.set(candidate, r);
    return r;
  };
}


export async function registrarEnvioDaRespostaAprovada(
  admin: Admin,
  e: { organizationId: string; runId: string },
): Promise<void> {
  const { error } = await admin
    .from("jev_observacoes")
    .update({ rotulo_atual: "enviado" })
    .eq("organization_id", e.organizationId)
    .eq("tarefa", TAREFA_DA_AFIRMACAO_DE_FATO.id)
    .eq("job_id", e.runId)
    .is("rotulo_atual", null);
  if (error) {
    logger.warn("a observação da resposta aprovada não foi registrada", {
      organization_id: e.organizationId,
      erro: error.message.slice(0, 200),
    });
  }
}


function largestClaim(responses: Readonly<Record<string, Resposta>>, phraseCount: number): number {
  let largest = 0;
  for (let i = 0; i < phraseCount; i += 1) {
    const response = responses[`claim_${i}`];
    if (response?.tipo === "noul" && Number.isFinite(response.noul) && response.noul > largest) {
      largest = response.noul;
    }
  }
  return largest;
}


async function saveObservation(
  admin: Admin,
  e: EntradaDaConferenciaDeFato,
  state: EstadoDaTarefa,
  calculation: { veredito: string; frase: string | null },
  responses: Readonly<Record<string, Resposta>>,
  phrases: readonly string[],
  r: { modelo: string; latenciaMs: number },
): Promise<void> {
  if (state === "desligada") return;
  const label =
    calculation.veredito === "contradiz"
      ? "vetado_contradicao"
      : calculation.veredito === "nao_esta_na_base"
        ? "vetado_sem_base"
        : "enviado";
  const { error } = await admin.from("jev_observacoes").insert({
    organization_id: e.organizationId,
    tarefa: TAREFA_DA_AFIRMACAO_DE_FATO.id,
    estado: state,
    conversation_id: e.conversationId,


    job_id: e.runId ?? null,
    rotulo_jev: label,
    probabilidade_jev: largestClaim(responses, phrases.length),

    rotulo_atual: e.rotuloAtual === undefined ? "enviado" : e.rotuloAtual,
    modelo: r.modelo,
    latencia_ms: r.latenciaMs,
  });
  if (error) {
    logger.warn("observação da conferência de fato não foi gravada", {
      organization_id: e.organizationId,
      erro: error.message.slice(0, 200),
    });
  }
}


async function saveCost(
  admin: Admin,
  e: EntradaDaConferenciaDeFato,
  r: { modelo: string; latenciaMs: number; uso: { tokensDeEntrada: number; tokensDeSaida: number } },
): Promise<void> {
  const { error } = await admin.from("llm_calls").insert({
    organization_id: e.organizationId,
    contact_id: e.contactId,
    agent_id: e.agentId,
    purpose: AFIRMACAO_DE_FATO.purpose,
    provider: "typesafe",
    model: `typesafe/${r.modelo}`,
    input_tokens: r.uso.tokensDeEntrada,
    output_tokens: r.uso.tokensDeSaida,
    cost_cents: costCents(r.modelo, {
      inputTokens: r.uso.tokensDeEntrada,
      outputTokens: r.uso.tokensDeSaida,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    }),
    latency_ms: r.latenciaMs,
    status: "ok",
    origem_da_escolha: e.estado === "decidindo" ? "jev" : "jev_observacao",
  });
  if (error) {
    logger.warn("custo da conferência de fato não foi gravado", {
      organization_id: e.organizationId,
      erro: error.message.slice(0, 200),
    });
  }
}


async function saveFailure(admin: Admin, e: EntradaDaConferenciaDeFato, failure: FalhaDaDecisao): Promise<void> {
  const { error } = await admin.from("llm_calls").insert({
    organization_id: e.organizationId,
    contact_id: e.contactId,
    agent_id: e.agentId,
    purpose: AFIRMACAO_DE_FATO.purpose,
    provider: "typesafe",
    model: `typesafe/${MODELO_DO_JEV}`,
    input_tokens: 0,
    output_tokens: 0,
    cost_cents: 0,
    latency_ms: failure.latenciaMs ?? null,
    status: "erro",
    error_code: codigoDoErroDoJev(failure.motivo),
    http_status: failure.status,
    origem_da_escolha: e.estado === "decidindo" ? "jev" : "jev_observacao",
  });
  if (error) {
    logger.warn("falha da conferência de fato não foi gravada", {
      organization_id: e.organizationId,
      erro: error.message.slice(0, 200),
    });
  }
}
