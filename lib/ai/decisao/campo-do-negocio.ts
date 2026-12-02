
import { costCents } from "@/lib/agent-engine/edge/llm/pricing";
import { logger } from "@/lib/logger";
import type { createAdminClient } from "@/lib/supabase/admin";

import { MODELO_DO_JEV, type FalhaDaDecisao, type Pergunta, type Resposta } from "./cliente";
import type { ConfigDoJev, EstadoQuePergunta } from "./config";
import { podeTentar, registrarFalha, registrarSucesso } from "./disjuntor";
import { decidirNoPonto, destinoDasTarefas, type DependenciasDoPonto } from "./ponto";
import { codigoDoErroDoJev } from "./textos";
import {
  CONFERENCIA_DE_CAMPO,
  estadoEfetivoDaTarefa,
  TAREFA_DA_CONFERENCIA_DE_CAMPO,
} from "./tarefas";

type Admin = ReturnType<typeof createAdminClient>;


export const LIMIAR_DITO = 0.7;

export const LIMIAR_CONTRARIO = 0.3;


export interface CampoPersonalizado {

  chave: string;

  nome: string;
  valor: unknown;
}

export type MotivoDaRecusa = "cliente_nao_disse" | "cliente_disse_o_contrario";

export interface CampoRecusado {
  campo: string;
  motivo: MotivoDaRecusa;
  /** O erro de ensino que vai de volta ao MODELO — nunca o texto do cliente. */
  mensagem: string;
}

export interface ConferenciaDosCampos {

  gravaveis: string[];
  recusados: CampoRecusado[];

  estado: EstadoQuePergunta | "desligada" | "sem_conversa";

  error_code?: string;
}



const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RE_DATE = /^\d{4}-\d{2}-\d{2}$/;


export function extrairNumeros(text: string): number[] {
  const output: number[] = [];
  for (const raw of text.match(/\d{1,3}(?:\.\d{3})+(?:,\d+)?/g) ?? []) {
    const n = Number(raw.replace(/\./g, "").replace(",", "."));
    if (Number.isFinite(n)) output.push(n);
  }
  const rest = text.replace(/\d{1,3}(?:\.\d{3})+(?:,\d+)?/g, " ");
  for (const raw of rest.match(/\d+(?:[.,]\d+)?\s*(?:mil|milhar|milhares)?/gi) ?? []) {
    const m = /^(\d+(?:[.,]\d+)?)\s*(mil|milhar|milhares)?$/i.exec(raw.trim());
    if (!m) continue;
    const n = Number((m[1] ?? "").replace(",", "."));
    if (!Number.isFinite(n)) continue;
    output.push(m[2] !== undefined ? n * 1000 : n);
  }
  return output;
}


export function numeroDoValor(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const t = value.trim();
  if (!/^-?\d{1,3}(?:\.\d{3})+(?:,\d+)?$|^-?\d+(?:[.,]\d+)?$/.test(t)) return null;
  const n = Number(t.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}


export function degrauUmCobre(value: unknown): boolean {
  if (typeof value === "number") return true;
  if (typeof value !== "string") return false;
  const t = value.trim();
  return RE_EMAIL.test(t) || RE_DATE.test(t) || numeroDoValor(t) !== null;
}


export function valorDitoLiteralmente(value: unknown, messages: readonly string[]): boolean {
  const together = messages.join("\n");
  if (together.trim() === "") return false;
  if (typeof value === "number") {
    return extrairNumeros(together).some((n) => Math.abs(n - value) < 1e-9);
  }
  if (typeof value !== "string") return false;
  const t = value.trim();
  if (RE_EMAIL.test(t)) return together.toLowerCase().includes(t.toLowerCase());
  if (RE_DATE.test(t)) {
    const [year, month, day] = t.split("-");
    if (together.includes(t)) return true;
    if (!year || !month || !day) return false;


    return together.includes(`${day}/${month}/${year}`) || together.includes(`${Number(day)}/${Number(month)}/${year}`);
  }
  const n = numeroDoValor(t);
  if (n === null) return false;
  return extrairNumeros(together).some((x) => Math.abs(x - n) < 1e-9);
}




function valueText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value === null || value === undefined) return "(vazio)";
  return String(value);
}


export function idDaPergunta(key: string, type: "dito" | "contrario", suffix = ""): string {
  const slug =
    key
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase() || "campo";
  return `${type}_${slug}${suffix}`;
}


export function perguntasDoCampo(name: string, value: unknown, ids: { dito: string; contrario: string }): Record<string, Pergunta> {
  const target = valueText(value);
  return {
    [ids.dito]: {
      tipo: "noul",
      instrucao: `Did the customer state, in their messages still unanswered this turn, that ${name} is ${target} — in any wording or format?`,
      criterios: {
        true: "The customer themselves wrote this value (number, date, email, money or word), in any format or paraphrase.",
        false: "The value isn't in what they wrote, or only the AI inferred it from something else.",
      },
    },
    [ids.contrario]: {
      tipo: "noul",
      instrucao: `In the same messages, did the customer say they DON'T want or AREN'T ${target} for ${name}?`,
      criterios: {
        true: "They say they don't want it, want to change it, want out of it, or that the value isn't that.",
        false: "Nothing there refuses or contradicts this value.",
      },
    },
  };
}


function probability(response: Resposta | undefined): number | null {
  if (response?.tipo !== "noul") return null;
  return Number.isFinite(response.noul) && response.noul >= 0 && response.noul <= 1 ? response.noul : null;
}


export function gravaPeloJev(said: number, opposite: number): boolean {
  return said > LIMIAR_DITO && opposite < LIMIAR_CONTRARIO;
}


function guidance(name: string, value: unknown, reason: MotivoDaRecusa): string {
  if (reason === "cliente_disse_o_contrario") {
    return `This turn's messages say the opposite of ${name} = ${valueText(value)}: don't save it — ask the customer what the right value is.`;
  }
  return `The customer didn't say ${name} = ${valueText(value)} in this turn's messages; don't save it on your own — if you need this data, ask them.`;
}



export interface EntradaDaConferencia {
  organizationId: string;
  conversationId: string | null;
  contactId: string | null;

  agentId: string | null;
  campos: readonly CampoPersonalizado[];

  mensagens: readonly string[];
  config: ConfigDoJev;
}

const ALL = (fields: readonly CampoPersonalizado[]): string[] => fields.map((c) => c.chave);


export async function conferirCamposDoNegocio(
  admin: Admin,
  e: EntradaDaConferencia,
  deps: DependenciasDoPonto = {},
): Promise<ConferenciaDosCampos> {
  const task = TAREFA_DA_CONFERENCIA_DE_CAMPO;
  const state = estadoEfetivoDaTarefa(e.config, task);
  if (state === "desligada") {
    return { gravaveis: ALL(e.campos), recusados: [], estado: "desligada" };
  }


  if (e.mensagens.length === 0) {
    return { gravaveis: ALL(e.campos), recusados: [], estado: state, error_code: "sem_mensagens_do_turno" };
  }


  const remainingItems: CampoPersonalizado[] = [];
  for (const field of e.campos) {
    const literal = degrauUmCobre(field.valor) && valorDitoLiteralmente(field.valor, e.mensagens);
    if (!literal) remainingItems.push(field);
  }
  if (remainingItems.length === 0) {
    return { gravaveis: ALL(e.campos), recusados: [], estado: state };
  }

  const target = { organizationId: e.organizationId, tarefa: CONFERENCIA_DE_CAMPO.purpose };
  if (!podeTentar(target)) {
    return { gravaveis: ALL(e.campos), recusados: [], estado: state, error_code: codigoDoErroDoJev("disjuntor_aberto") };
  }

  const questions: Record<string, Pergunta> = {};
  const ids = new Map<string, { campo: CampoPersonalizado; dito: string; contrario: string }>();
  const used = new Set<string>();
  for (const field of remainingItems) {
    let base = idDaPergunta(field.chave, "dito").slice("dito_".length);
    while (used.has(base)) base = `${base}_x`;
    used.add(base);
    const pair = { campo: field, dito: `dito_${base}`, contrario: `contrario_${base}` };
    ids.set(pair.dito, pair);
    Object.assign(questions, perguntasDoCampo(field.nome, field.valor, pair));
  }

  const r = await decidirNoPonto(
    { organizationId: e.organizationId, estado: e.mensagens.join("\n"), perguntas: questions },
    {
      ...deps,

      ...(deps.buscarDestino || deps.buscarChave
        ? {}
        : { buscarDestino: (org: string) => destinoDasTarefas(org, [task]) }),
    },
  );
  if (!r.ok) {
    registrarFalha(target, r.motivo, Date.now(), r.retryAfterMs);
    if (r.motivo !== "sem_credencial") {
      logger.warn("Jev não respondeu sobre os campos do negócio; o valor foi gravado como antes", {
        organization_id: e.organizationId,
        motivo: r.motivo,
      });
    }
    await saveFailure(admin, e, r);
    return { gravaveis: ALL(e.campos), recusados: [], estado: state, error_code: codigoDoErroDoJev(r.motivo) };
  }

  const paired = [...ids.entries()].map(([reportedId, pair]) => {
    const said = probability(r.respostas[reportedId]);
    const opposite = probability(r.respostas[pair.contrario]);
    return { ...pair, dito: said, contrario: opposite };
  });
  if (paired.some((p) => p.dito === null || p.contrario === null)) {
    registrarFalha(target, "resposta_ilegivel", Date.now());
    logger.warn("Jev respondeu a um campo do negócio fora de uma probabilidade", {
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
    return { gravaveis: ALL(e.campos), recusados: [], estado: state, error_code: codigoDoErroDoJev("resposta_ilegivel") };
  }
  registrarSucesso(target);
  await saveCost(admin, e, state, r);

  const verdicts = paired.map((p) => {
    const said = p.dito ?? 0;
    const opposite = p.contrario ?? 0;
    const ok = gravaPeloJev(said, opposite);
    const reason: MotivoDaRecusa = opposite >= LIMIAR_CONTRARIO ? "cliente_disse_o_contrario" : "cliente_nao_disse";
    return { ...p, dito: said, contrario: opposite, ok, motivo: reason };
  });

  await saveObservation(admin, e, state, verdicts, r);



  const vetoedValues = state === "decidindo" ? verdicts.filter((v) => !v.ok) : [];
  const rejected: CampoRecusado[] = vetoedValues.map((v) => ({
    campo: v.campo.chave,
    motivo: v.motivo,
    mensagem: guidance(v.campo.nome, v.campo.valor, v.motivo),
  }));
  const vetoedItems = new Set(rejected.map((r2) => r2.campo));
  return {
    gravaveis: ALL(e.campos).filter((key) => !vetoedItems.has(key)),
    recusados: rejected,
    estado: state,
  };
}

/** O que a observação guarda por campo: SÓ rótulos e ponteiros. */
async function saveObservation(
  admin: Admin,
  e: EntradaDaConferencia,
  state: EstadoQuePergunta,
  verdicts: ReadonlyArray<{
    campo: CampoPersonalizado;
    dito: number;
    ok: boolean;
    motivo: MotivoDaRecusa;
  }>,
  r: { modelo: string; latenciaMs: number },
): Promise<void> {
  if (verdicts.length === 0) return;
  const { error } = await admin.from("jev_observacoes").insert(
    verdicts.map((v) => ({
      organization_id: e.organizationId,
      tarefa: TAREFA_DA_CONFERENCIA_DE_CAMPO.id,
      estado: state,
      conversation_id: e.conversationId,


      rotulo_jev: v.ok ? "gravado" : v.motivo,
      probabilidade_jev: v.dito,


      rotulo_atual: "gravado",
      modelo: r.modelo,
      latencia_ms: r.latenciaMs,
    })),
  );
  if (error) {
    logger.warn("observação da conferência de campo não foi gravada", {
      organization_id: e.organizationId,
      erro: error.message.slice(0, 200),
    });
  }
}


async function saveCost(
  admin: Admin,
  e: EntradaDaConferencia,
  state: EstadoQuePergunta,
  r: { modelo: string; latenciaMs: number; uso: { tokensDeEntrada: number; tokensDeSaida: number } },
): Promise<void> {
  const { error } = await admin.from("llm_calls").insert({
    organization_id: e.organizationId,
    contact_id: e.contactId,
    agent_id: e.agentId,
    purpose: CONFERENCIA_DE_CAMPO.purpose,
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

    origem_da_escolha: state === "decidindo" ? "jev" : "jev_observacao",
  });
  if (error) {
    logger.warn("custo da conferência de campo não foi gravado", {
      organization_id: e.organizationId,
      erro: error.message.slice(0, 200),
    });
  }
}


async function saveFailure(admin: Admin, e: EntradaDaConferencia, failure: FalhaDaDecisao): Promise<void> {
  const { error } = await admin.from("llm_calls").insert({
    organization_id: e.organizationId,
    contact_id: e.contactId,
    agent_id: e.agentId,
    purpose: CONFERENCIA_DE_CAMPO.purpose,
    provider: "typesafe",
    model: `typesafe/${MODELO_DO_JEV}`,
    input_tokens: 0,
    output_tokens: 0,
    cost_cents: 0,
    latency_ms: failure.latenciaMs ?? null,
    status: "erro",
    error_code: codigoDoErroDoJev(failure.motivo),
    http_status: failure.status,
    origem_da_escolha: "jev_observacao",
  });
  if (error) {
    logger.warn("falha da conferência de campo não foi gravada", {
      organization_id: e.organizationId,
      erro: error.message.slice(0, 200),
    });
  }
}
