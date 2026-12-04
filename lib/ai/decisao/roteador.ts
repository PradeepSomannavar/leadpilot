
import type pg from "pg";

import type { IntentVerdict } from "@/lib/agent-engine/agent/intent-classifier";
import type { RouterMember } from "@/lib/agent-engine/agent/router-config";
// Do módulo PURO, nunca de `lib/agent-engine/agent/**`: a cerca do Jev proíbe
// que o caminho dele alcance quem envia mensagem (ver o cabeçalho daqui).
import {
  CABECALHO_DOS_FATOS_NO_PROMPT,
  formatarFatosDoCrm,
  type FatosDoCrm,
} from "@/lib/leads/fatos-do-crm-no-prompt";
import { costCents } from "@/lib/agent-engine/edge/llm/pricing";
import { logger } from "@/lib/logger";
import { scrubMessage } from "@/lib/sentry/scrub";

import { MODELO_DO_JEV, type MotivoDaAusencia, type Pergunta } from "./cliente";
import { lerConfigDoJev, type EstadoDaTarefa, type EstadoQuePergunta } from "./config";
import { podeTentar, registrarFalha, registrarSucesso } from "./disjuntor";
import { configDaTarefaNoPool, registrarFalhaQuePedeAcao } from "./pool";
import { decidirNoPonto, type DependenciasDoPonto } from "./ponto";
import { estadoEfetivoDaTarefa, roteadorCabeNaPergunta, TAREFA_DO_ROTEADOR } from "./tarefas";
import { codigoDoErroDoJev } from "./textos";

export { MEMBROS_NO_MAXIMO } from "./tarefas";


const NONE = "none";

const INSTRUCTION =
  "Which of these intents describes the customer's LAST message? It decides which area of the company will serve them.";


export function perguntaDoRoteador(
  members: readonly RouterMember[],

  facts?: FatosDoCrm | null,
): Pergunta | null {
  if (!roteadorCabeNaPergunta(members.length)) return null;
  const criteria: Record<string, string> = {};
  for (const m of members) {
    const examples = m.examples.length > 0 ? ` Exemplos: ${m.examples.join("; ")}.` : "";
    criteria[m.intentName] = `${m.intentDescription}.${examples}`;
  }
  criteria[NONE] = "None of the intents above applies.";


  const factsText = scrubMessage(formatarFatosDoCrm(facts));


  const instruction =
    factsText === ""
      ? INSTRUCTION
      : `${INSTRUCTION}\n\n${CABECALHO_DOS_FATOS_NO_PROMPT}\n${factsText}`;
  return { tipo: "choice", instrucao: instruction, criterios: criteria };
}

export interface EscolhaDoJev {

  estado: EstadoQuePergunta;

  veredito: IntentVerdict;
  confianca: number;

  modelo: string;
  tokensDeEntrada: number;
  tokensDeSaida: number;
  latenciaMs: number;
}


interface JevFailure {
  motivo: MotivoDaAusencia;
  status: number | null;
  latenciaMs: number | null;
  linhaId: string | null;
}

type JevResponse = { escolha: EscolhaDoJev; falha: null } | { escolha: null; falha: JevFailure | null };

const WITHOUT_OPINION: JevResponse = { escolha: null, falha: null };


const withoutNetwork = (reason: "sem_credencial" | "disjuntor_aberto"): JevResponse => ({
  escolha: null,
  falha: { motivo: reason, status: null, latenciaMs: null, linhaId: null },
});

export interface EntradaDoRoteador {
  organizationId: string;

  mensagem: string;
  membros: readonly RouterMember[];
  contactId: string | null;
  jobId: string | null;

  fatosDoCrmDoTurno?: () => Promise<FatosDoCrm | null>;
}


async function ask(
  pool: pg.Pool,
  input: EntradaDoRoteador,
  state: EstadoQuePergunta,
  question: Pergunta,
  deps: DependenciasDoPonto,
): Promise<JevResponse> {
  const target = { organizationId: input.organizationId, tarefa: TAREFA_DO_ROTEADOR.id };
  if (!podeTentar(target)) return withoutNetwork("disjuntor_aberto");

  const r = await decidirNoPonto(
    {
      ponto: "intent_router",
      organizationId: input.organizationId,
      estado: scrubMessage(input.mensagem),
      perguntas: { roteador: question },
    },
    deps,
  );
  if (!r.ok) {
    registrarFalha(target, r.motivo, Date.now(), r.retryAfterMs);
    if (r.motivo !== "sem_credencial") {
      logger.warn("Jev não respondeu sobre o roteador; vale só a IA de sempre", {
        organization_id: input.organizationId,
        motivo: r.motivo,
      });
    }
    const rowId = r.exigeAcao
      ? await registrarFalhaQuePedeAcao(pool, { ...input, purpose: "intent_router" }, r)
      : null;
    if (r.motivo === "sem_credencial" || r.motivo === "disjuntor_aberto") return withoutNetwork(r.motivo);
    return {
      escolha: null,
      falha: { motivo: r.motivo, status: r.status, latenciaMs: r.latenciaMs ?? null, linhaId: rowId },
    };
  }

  const response = r.respostas["roteador"];
  if (response?.tipo !== "choice") {
    registrarFalha(target, "resposta_ilegivel", Date.now());
    logger.warn("Jev respondeu ao roteador fora de uma escolha; vale só a IA de sempre", {
      organization_id: input.organizationId,
    });
    return {
      escolha: null,
      falha: { motivo: "resposta_ilegivel", status: null, latenciaMs: r.latenciaMs, linhaId: null },
    };
  }

  registrarSucesso(target);
  const known = response.escolha !== NONE && input.membros.some((m) => m.intentName === response.escolha);
  const probability = response.probabilidades[response.escolha] ?? response.confianca;
  return {
    escolha: {
      estado: state,


      veredito: known
        ? { intentName: response.escolha, confidence: probability }
        : { intentName: null, confidence: response.escolha === NONE ? probability : 0 },
      confianca: response.confianca,
      modelo: r.modelo,
      tokensDeEntrada: r.uso.tokensDeEntrada,
      tokensDeSaida: r.uso.tokensDeSaida,
      latenciaMs: r.latenciaMs,
    },
    falha: null,
  };
}


async function recordCoverage(pool: pg.Pool, input: EntradaDoRoteador, failure: JevFailure): Promise<void> {
  try {
    if (failure.linhaId !== null) {
      await pool.query(
        `update public.llm_calls set origem_da_escolha = 'reserva_do_jev'
          where id = $1 and organization_id = $2`,
        [failure.linhaId, input.organizationId],
      );
      return;
    }
    await pool.query(
      `insert into public.llm_calls
         (organization_id, contact_id, job_id, purpose, provider, model,
          input_tokens, output_tokens, cost_cents, latency_ms, status, error_code, http_status, origem_da_escolha)
       values ($1, $2, $3, 'intent_router', 'typesafe', $4, 0, 0, 0, $5, 'erro', $6, $7, 'reserva_do_jev')`,
      [
        input.organizationId,
        input.contactId,
        input.jobId,
        `typesafe/${MODELO_DO_JEV}`,
        failure.latenciaMs,
        codigoDoErroDoJev(failure.motivo),
        failure.status,
      ],
    );
  } catch (error) {
    logger.warn("cobertura do Jev no roteador não foi gravada", {
      organization_id: input.organizationId,
      erro: error instanceof Error ? error.message.slice(0, 200) : typeof error,
    });
  }
}

export interface RegistroDoRoteador {
  organizationId: string;
  contactId: string | null;
  jobId: string | null;
  jev: EscolhaDoJev;

  decidiu: boolean;

  observacao: {
    conversationId: string | null;
    messageId: string | null;

    rotuloDoJev: string;

    rotuloDaIa: string | null;
    intencaoDaIa?: string | null;
  } | null;
}


export async function registrarRoteadorDoJev(pool: pg.Pool, r: RegistroDoRoteador): Promise<void> {
  const cost = [
    r.organizationId,
    r.contactId,
    r.jobId,
    `typesafe/${r.jev.modelo}`,
    r.jev.tokensDeEntrada,
    r.jev.tokensDeSaida,


    costCents(r.jev.modelo, {
      inputTokens: r.jev.tokensDeEntrada,
      outputTokens: r.jev.tokensDeSaida,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    }),
    r.jev.latenciaMs,


    r.observacao === null ? "jev_teste" : r.decidiu ? "jev" : "jev_observacao",
  ];
  const costInsert = `insert into public.llm_calls
       (organization_id, contact_id, job_id, purpose, provider, model,
        input_tokens, output_tokens, cost_cents, latency_ms, status, origem_da_escolha)
     values ($1, $2, $3, 'intent_router', 'typesafe', $4, $5, $6, $7, $8, 'ok', $9)`;
  try {
    if (r.observacao === null) {
      await pool.query(costInsert, cost);
      return;
    }
    await pool.query(
      `with observacao as (
         insert into public.jev_observacoes
           (organization_id, tarefa, estado, conversation_id, message_id, job_id,
            rotulo_jev, probabilidade_jev, confianca_jev, rotulo_atual, modelo, latencia_ms,
            intencao_jev, intencao_atual)
         values ($1, $10, $11, $12, $13, $3, $14, $15, $16, $17, $18, $8, $19, $20)
         -- O retry do job pergunta de novo sobre a MESMA mensagem: a primeira
         -- resposta fica, e o custo da segunda entra em llm_calls, porque houve.
         on conflict (organization_id, tarefa, message_id) where message_id is not null do nothing
       )
       ${costInsert}`,
      [
        ...cost,
        TAREFA_DO_ROTEADOR.id,
        r.jev.estado,
        r.observacao.conversationId,
        r.observacao.messageId,
        r.observacao.rotuloDoJev,
        r.jev.veredito.confidence,
        r.jev.confianca,
        r.observacao.rotuloDaIa,
        r.jev.modelo,
        r.jev.veredito.intentName,
        r.observacao.intencaoDaIa ?? null,
      ],
    );
  } catch (error) {

    logger.warn("resposta do Jev sobre o roteador não foi gravada", {
      organization_id: r.organizationId,
      erro: error instanceof Error ? error.message.slice(0, 200) : typeof error,
    });
  }
}


export interface JevNoRoteador {

  estado: Promise<EstadoDaTarefa>;

  modo?: Promise<"comparacao" | "sob_demanda">;

  escolha: Promise<EscolhaDoJev | null>;

  observar(r: {
    conversationId: string | null;
    messageId: string | null;

    rotuloDe: (verdict: IntentVerdict) => string;

    vereditoDaIa: IntentVerdict | null;
    decidiu: boolean;

    aIaCobriu: boolean;
  }): void;
}

export function consultarJevNoRoteador(
  pool: pg.Pool,
  input: EntradaDoRoteador,
  deps: DependenciasDoPonto = {},
): JevNoRoteador {
  const config = input.mensagem.trim() === ""
    ? Promise.resolve(lerConfigDoJev(null))
    : configDaTarefaNoPool(pool, input.organizationId, TAREFA_DO_ROTEADOR);
  const state: Promise<EstadoDaTarefa> = config.then((c) => estadoEfetivoDaTarefa(c, TAREFA_DO_ROTEADOR)).catch(() => 'desligada');
  const mode = config.then((c) => c.modo_roteador).catch(() => 'comparacao' as const);


  const response: Promise<JevResponse> = state
    .then(async (e) => {
      if (e === "desligada") return WITHOUT_OPINION;


      const facts =
        input.fatosDoCrmDoTurno === undefined
          ? null
          : await input.fatosDoCrmDoTurno().catch(() => null);
      const question = perguntaDoRoteador(input.membros, facts);
      return question === null ? WITHOUT_OPINION : ask(pool, input, e, question, deps);
    })
    // O turno espera esta promessa quando o Jev decide: rejeitada, ela levaria
    // o roteamento inteiro para o caminho de erro. Sem escolha, vale a de sempre.
    .catch((error: unknown) => {
      logger.warn("Jev não pôde ser perguntado sobre o roteador; vale só a IA de sempre", {
        organization_id: input.organizationId,
        erro: error instanceof Error ? error.name : typeof error,
      });
      return WITHOUT_OPINION;
    });
  const choice = response.then((r) => r.escolha);
  return {
    estado: state,
    modo: mode,
    escolha: choice,
    observar: ({ conversationId, messageId, rotuloDe: labelOf, vereditoDaIa: aiVerdict, decidiu: decided, aIaCobriu: aiCovered }) => {
      void response
        .then(({ escolha: jev, falha: failure }) =>
          jev === null
            ? aiCovered && failure !== null
              ? recordCoverage(pool, input, failure)
              : undefined
            : registrarRoteadorDoJev(pool, {
                organizationId: input.organizationId,
                contactId: input.contactId,
                jobId: input.jobId,
                jev,
                decidiu: decided,
                observacao: {
                  conversationId,
                  messageId,
                  rotuloDoJev: labelOf(jev.veredito),
                  rotuloDaIa: aiVerdict === null ? null : labelOf(aiVerdict),
                  intencaoDaIa: aiVerdict?.intentName ?? null,
                },
              }),
        )
        // Ninguém espera esta promessa: sem o catch, um `rotuloDe` que lançasse
        // viraria rejeição solta, e o Node derruba o processo do worker por ela.
        .catch((error: unknown) => {
          logger.warn("resposta do Jev sobre o roteador não foi gravada", {
            organization_id: input.organizationId,
            erro: error instanceof Error ? error.message.slice(0, 200) : typeof error,
          });
        });
    },
  };
}
