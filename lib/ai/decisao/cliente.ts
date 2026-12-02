
import { z } from "zod";

import { env } from "@/lib/env";

import { basePadraoDaOrigem, MODELO_DA_TYPESAFE, modeloDaOrigem, ORIGEM_PADRAO, type OrigemDoJev } from "./origem";


export function baseDaApiDoJev(origin: OrigemDoJev = ORIGEM_PADRAO): string {
  const configured = (env.JEV_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
  if (configured) return configured;

  if (origin === "openrouter") {
    const fromConversation = (env.OPENROUTER_BASE_URL ?? "").trim().replace(/\/+$/, "").replace(/\/v1$/, "");
    if (fromConversation) return fromConversation;
  }
  return basePadraoDaOrigem(origin);
}


export const MODELO_DO_JEV = MODELO_DA_TYPESAFE;



export type Pergunta =

  | { tipo: "noul"; instrucao: string; criterios?: { true: string; false: string } }
  /** Uma entre até 255 opções, com a probabilidade de cada uma. */
  | { tipo: "choice"; instrucao: string; criterios: Record<string, string | null> }
  /** Posição numa escala ORDENADA de 2 a 10 níveis — a resposta é contínua (ex.: 1.4). */
  | { tipo: "score"; instrucao: string; criterios: readonly [string, string, ...string[]] };

export type Resposta =
  | { tipo: "noul"; noul: number }
  | { tipo: "choice"; escolha: string; probabilidades: Record<string, number>; confianca: number }
  | { tipo: "score"; score: number; probabilidades: Record<string, number>; confianca: number };


export type MotivoDaAusencia =
  | "sem_credencial"
  | "credencial_invalida"
  | "sem_credito"
  | "contrato_invalido"
  | "limite_de_taxa"
  | "provedor_sobrecarregado"
  | "provedor_indisponivel"
  | "resposta_ilegivel"
  /** O disjuntor (`./disjuntor`) segurou a chamada: nada saiu para a rede. */
  | "disjuntor_aberto";


export type MotivoComRede = Exclude<MotivoDaAusencia, "sem_credencial" | "disjuntor_aberto">;

export interface UsoDeTokens {
  tokensDeEntrada: number;

  tokensDeSaida: number;
}

export interface FalhaDaDecisao {
  ok: false;
  motivo: MotivoDaAusencia;

  exigeAcao: boolean;

  defeitoNosso: boolean;
  status: number | null;

  retryAfterMs?: number;

  latenciaMs?: number;
}

export type ResultadoDaDecisao =
  | {
      ok: true;
      respostas: Record<string, Resposta>;
      uso: UsoDeTokens;

      modelo: string;

      latenciaMs: number;
    }
  | FalhaDaDecisao;

export interface EntradaDaDecisao {
  chave: string;
  estado: string | Record<string, unknown> | ReadonlyArray<unknown>;
  perguntas: Record<string, Pergunta>;

  tetoMs?: number;

  origem?: OrigemDoJev;
}

export interface DependenciasDaDecisao {
  fetchImpl?: typeof fetch;

  baseUrl?: string;
}


export const TETO_PADRAO_MS = 1_500;



const noulResponse = z.object({ type: z.literal("noul"), noul: z.number() });
const responseChoice = z.object({
  type: z.literal("choice"),
  choice: z.string(),
  probabilities: z.record(z.string(), z.number()),
  confidence: z.number(),
});
const scoreResponse = z.object({
  type: z.literal("score"),
  score: z.number(),
  probabilities: z.record(z.string(), z.number()),
  confidence: z.number(),
});

const responseBody = z.object({
  model: z.string().optional(),
  answers: z.record(z.string(), z.union([noulResponse, responseChoice, scoreResponse])),
  usage: z
    .object({ input_tokens: z.number().optional(), output_tokens: z.number().optional() })
    .optional(),
});


function forVendor(p: Pergunta): Record<string, unknown> {
  if (p.tipo === "noul") {
    return { type: "noul", instructions: p.instrucao, ...(p.criterios ? { criteria: p.criterios } : {}) };
  }
  if (p.tipo === "choice") {
    return { type: "choice", instructions: p.instrucao, criteria: p.criterios };
  }
  return { type: "score", instructions: p.instrucao, criteria: p.criterios };
}

function fromResponse(a: z.infer<typeof responseBody>["answers"][string]): Resposta {
  if (a.type === "noul") return { tipo: "noul", noul: a.noul };
  if (a.type === "choice") {
    return { tipo: "choice", escolha: a.choice, probabilidades: a.probabilities, confianca: a.confidence };
  }
  return { tipo: "score", score: a.score, probabilidades: a.probabilities, confianca: a.confidence };
}


function fromStatus(
  status: number,
): Pick<FalhaDaDecisao, "motivo" | "exigeAcao" | "defeitoNosso"> {
  if (status === 401 || status === 403) {
    return { motivo: "credencial_invalida", exigeAcao: true, defeitoNosso: false };
  }
  if (status === 400 || status === 422) {
    return { motivo: "contrato_invalido", exigeAcao: true, defeitoNosso: true };
  }
  if (status === 429) return { motivo: "limite_de_taxa", exigeAcao: false, defeitoNosso: false };
  if (status === 529) return { motivo: "provedor_sobrecarregado", exigeAcao: false, defeitoNosso: false };
  if (status >= 400 && status < 500) {
    return { motivo: "sem_credito", exigeAcao: true, defeitoNosso: false };
  }
  return { motivo: "provedor_indisponivel", exigeAcao: false, defeitoNosso: false };
}


function retryAfterMs(res: Response): number | undefined {
  const raw = res.headers.get("retry-after");
  if (raw === null || raw.trim() === "") return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const data = Date.parse(raw);
  return Number.isNaN(data) ? undefined : Math.max(0, data - Date.now());
}


export async function decidir(
  input: EntradaDaDecisao,
  deps: DependenciasDaDecisao = {},
): Promise<ResultadoDaDecisao> {
  if (!input.chave.trim()) {


    return { ok: false, motivo: "sem_credencial", exigeAcao: false, defeitoNosso: false, status: null };
  }

  const questions: Record<string, unknown> = {};
  for (const [id, question] of Object.entries(input.perguntas)) {
    questions[id] = forVendor(question);
  }
  const origin = input.origem ?? ORIGEM_PADRAO;
  const model = modeloDaOrigem(origin);

  const aborter = new AbortController();
  const clock = setTimeout(() => aborter.abort(), input.tetoMs ?? TETO_PADRAO_MS);
  const start = Date.now();
  try {
    const res = await (deps.fetchImpl ?? fetch)(`${deps.baseUrl ?? baseDaApiDoJev(origin)}/v1/systemone`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.chave}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ model: model, state: input.estado, questions }),
      signal: aborter.signal,
    });

    if (!res.ok) {
      const wait = retryAfterMs(res);
      return {
        ok: false,
        ...fromStatus(res.status),
        status: res.status,
        latenciaMs: Date.now() - start,
        ...(wait !== undefined ? { retryAfterMs: wait } : {}),
      };
    }



    const text = await res.text();
    const latencyMs = Date.now() - start;
    const unreadable = {
      ok: false,
      motivo: "resposta_ilegivel",
      exigeAcao: false,
      defeitoNosso: false,
      status: res.status,
      latenciaMs: latencyMs,
    } as const;
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return unreadable;
    }
    const readValue = responseBody.safeParse(raw);
    if (!readValue.success) return unreadable;

    const responses: Record<string, Resposta> = {};
    for (const [id, a] of Object.entries(readValue.data.answers)) responses[id] = fromResponse(a);

    return {
      ok: true,
      respostas: responses,
      modelo: readValue.data.model ?? model,
      latenciaMs: latencyMs,
      uso: {
        tokensDeEntrada: readValue.data.usage?.input_tokens ?? 0,
        tokensDeSaida: readValue.data.usage?.output_tokens ?? 0,
      },
    };
  } catch {


    return {
      ok: false,
      motivo: "provedor_indisponivel",
      exigeAcao: false,
      defeitoNosso: false,
      status: null,
      latenciaMs: Date.now() - start,
    };
  } finally {
    clearTimeout(clock);
  }
}
