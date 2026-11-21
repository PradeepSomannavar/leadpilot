/**
 * O follow-up falando português — tradução de TODO valor de wire que o
 * construtor de fluxo mostra a quem não programa.
 */
import type { z } from "zod";
import type { PrioridadeDaTarefa } from "@/lib/tarefas/tipos";

import type { TriggerConfig } from "./api-schemas";
import { conditionLabel } from "./edge-condition-options";
import {
  CONDITION_FALSE_BRANCH_ID,
  CONDITION_TRUE_BRANCH_ID,
  FALLBACK_BRANCH_ID,
  NO_REPLY_BRANCH_ID,
  REPEAT_BODY_BRANCH_ID,
  REPEAT_DONE_BRANCH_ID,
  type RESERVED_BRANCH_IDS,
  type actionConfigSchema,
  type aiClassifyConfigSchema,
  type conditionConfigSchema,
  type contactFlowFieldTypeSchema,
  type DestinoDaResposta,
  type endConfigSchema,
  type waitConfigSchema,
} from "./graph-schema";
import type { EnrollmentOutcome, EnrollmentStatus } from "./node-handlers";
import type { BaseDaPausa } from "./pausa-de-reentrada";

type ConditionConfig = z.infer<typeof conditionConfigSchema>;
type Check = ConditionConfig["checks"][number];

export type CampoDaCondicao = Check["field"];
export type OperadorDaCondicao = Check["op"];
export type Combinador = ConditionConfig["combinator"];
export type ModoDeRamificacao = NonNullable<ConditionConfig["branching"]>;
export type RamoReservado = (typeof RESERVED_BRANCH_IDS)[number];
export type AlvoDaClassificacao = z.infer<typeof aiClassifyConfigSchema>["target"];
export type ResultadoDoFim = z.infer<typeof endConfigSchema>["outcome"];
export type ModoDeEspera = z.infer<typeof waitConfigSchema>["mode"];
export type ModoDaAcao = z.infer<typeof actionConfigSchema>["mode"];
export type TipoDeCampo = z.infer<typeof contactFlowFieldTypeSchema>;
export type TipoDeGatilho = TriggerConfig["kind"];

/** `{ valor, rotulo }` na ordem de declaração do mapa — pronto para um `<Select>`. */
export function opcoes<K extends string>(mapa: Record<K, string>): ReadonlyArray<{ valor: K; rotulo: string }> {
  return (Object.keys(mapa) as K[]).map((valor) => ({ valor, rotulo: mapa[valor] }));
}

// ─── condição: campo ─────────────────────────────────────────────────────

/**
 * Que tipo de valor o campo compara — o que a tela precisa saber para escolher
 * o controle certo. `etapa` é o caso que hoje sangra:
 */
export type TipoDeValor = "etapa" | "etiqueta" | "numero" | "texto" | "dias";

export interface CampoDeCondicao {
  rotulo: string;
  tipoDeValor: TipoDeValor;
}

export const CAMPOS_DA_CONDICAO: Record<CampoDaCondicao, CampoDeCondicao> = {
  lead_stage: { rotulo: "Pipeline stage", tipoDeValor: "etapa" },
  tag: { rotulo: "Contact tag", tipoDeValor: "etiqueta" },
  steps_taken: { rotulo: "Steps already taken in the flow", tipoDeValor: "numero" },
  last_outcome: { rotulo: "Outcome of the previous step", tipoDeValor: "texto" },
  // O VALOR desta regra é um PRAZO EM DIAS, não uma data: a data mora no campo
  // do negócio (`key`), e o que a tela pede é "quantos dias".
  lead_date: { rotulo: "Date from a deal field", tipoDeValor: "dias" },
};

// ─── condição: o par (campo, operador) ───────────────────────────────────

export interface Comparador {
  /** Item do seletor de operador — já escrito para ser lido junto com o campo. */
  rotulo: string;
  /** A checagem inteira em uma frase, com o valor no lugar. */
  frase: (valor: string | number) => string;
  /**
   * Entra no seletor deste campo? `false` quando o motor entende o par mas
   * oferecê-lo confunde:
   */
  oferecido: boolean;
  /** Presente quando o motor NUNCA satisfaz o par: a tela deve avisar em vez de fingir. */
  aviso?: string;
}

const AVISO_SO_NUMERO =
  "Comparing greater/less than only works with numbers. As it stands, this condition is never true.";
const AVISO_SO_TEXTO = "“Contains” only works with text. With a number, this condition is never true.";

/**
 * Regra ainda sem valor. Aspas vazias (`“”`) se liam como "a etapa de nome
 * vazio" — uma regra com cara de pronta.
 */
export const VALOR_A_PREENCHER = "(to be filled in)";

/**
 * Etapa cujo id não tem nome: apagada, de outra organização, ou a leitura dos
 * nomes falhou. O uuid não é nome de nada para quem lê — e entre aspas pareceria.
 */
export const ETAPA_NAO_ENCONTRADA = "(not found)";

const semValor = (valor: string | number): boolean => String(valor).trim() === "";

/** Texto do SISTEMA no lugar do valor: vai sem aspas, para não se ler como algo que a pessoa escreveu. */
const aspas = (valor: string | number): string =>
  semValor(valor) ? VALOR_A_PREENCHER : valor === ETAPA_NAO_ENCONTRADA ? valor : `“${valor}”`;

const FORMA_DE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O valor tem forma de identificador interno (uuid) — nunca é algo que a pessoa digitou. */
export function temFormaDeId(valor: string | number): boolean {
  return FORMA_DE_ID.test(String(valor).trim());
}

function passos(valor: string | number): string {
  if (semValor(valor)) return `${VALOR_A_PREENCHER} steps`;
  const n = Number(valor);
  return Number.isFinite(n) && Math.abs(n) === 1 ? `${valor} step` : `${valor} steps`;
}

/**
 * A frase de cada par. Ordem das chaves = ordem no seletor (o mais usado
 * primeiro), então mexer na ordem aqui mexe na tela.
 */
const AVISO_DATA_PEDE_PRAZO =
  "The date rule compares a DEADLINE IN DAYS, not a value: use «passed at least» or «is due in».";

/** "1 dia" / "3 dias" — a frase da regra de data é lida por quem monta o fluxo. */
function diasEmPalavras(valor: string | number): string {
  const n = Number(valor);
  return Number.isFinite(n) && Math.abs(n) === 1 ? `${valor} day` : `${valor} days`;
}

const AVISO_SO_DATA =
  "«passed at least» and «is due in» only exist for the date rule on a deal field.";

const COMPARADORES: Record<CampoDaCondicao, Record<OperadorDaCondicao, Comparador>> = {
  lead_stage: {
    eq: {
      rotulo: "is in the stage",
      frase: (v) => `The lead is in stage ${aspas(v)}`,
      oferecido: true,
    },
    neq: {
      rotulo: "is not in the stage",
      frase: (v) => `The lead isn't in stage ${aspas(v)}`,
      oferecido: true,
    },
    contains: {
      rotulo: "contains",
      frase: (v) => `The lead's stage identifier contains ${aspas(v)}`,
      oferecido: false,
      aviso:
        "The stage is compared by its internal identifier, not by its name — choose the stage instead of typing part of it.",
    },
    gte: {
      rotulo: "is at least",
      frase: (v) => `The lead's stage is at least ${aspas(v)}`,
      oferecido: false,
      aviso: AVISO_SO_NUMERO,
    },
    lte: {
      rotulo: "is at most",
      frase: (v) => `The lead's stage is at most ${aspas(v)}`,
      oferecido: false,
      aviso: AVISO_SO_NUMERO,
    },
    passou_ha: {
      rotulo: "passed",
      frase: () => "The lead's stage — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: AVISO_SO_DATA,
    },
    falta_para: {
      rotulo: "falta",
      frase: () => "The lead's stage — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: AVISO_SO_DATA,
    },
  },
  tag: {
    // O par que dá nome à regra deste módulo: no motor, `tag` é lista.
    eq: {
      rotulo: "has the tag",
      frase: (v) => `The contact has the tag ${aspas(v)}`,
      oferecido: true,
    },
    neq: {
      rotulo: "doesn't have the tag",
      frase: (v) => `The contact doesn't have the tag ${aspas(v)}`,
      oferecido: true,
    },
    contains: {
      // Mesmo resultado que `eq` (o motor testa pertinência nos dois): descreve
      // o que está salvo, mas não repete a opção no seletor.
      rotulo: "has the tag",
      frase: (v) => `The contact has the tag ${aspas(v)}`,
      oferecido: false,
    },
    gte: {
      rotulo: "is at least",
      frase: (v) => `The contact's tag is at least ${aspas(v)}`,
      oferecido: false,
      aviso: AVISO_SO_NUMERO,
    },
    lte: {
      rotulo: "is at most",
      frase: (v) => `The contact's tag is at most ${aspas(v)}`,
      oferecido: false,
      aviso: AVISO_SO_NUMERO,
    },
    passou_ha: {
      rotulo: "passed",
      frase: () => "The contact's tag — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: AVISO_SO_DATA,
    },
    falta_para: {
      rotulo: "falta",
      frase: () => "The contact's tag — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: AVISO_SO_DATA,
    },
  },
  steps_taken: {
    gte: {
      rotulo: "is at least",
      frase: (v) => `The flow has taken at least ${passos(v)}`,
      oferecido: true,
    },
    lte: {
      rotulo: "is at most",
      frase: (v) => `The flow has taken at most ${passos(v)}`,
      oferecido: true,
    },
    eq: {
      rotulo: "is exactly",
      frase: (v) => `The flow has taken exactly ${passos(v)}`,
      oferecido: true,
    },
    neq: {
      rotulo: "is not",
      frase: (v) => `The flow hasn't taken exactly ${passos(v)}`,
      oferecido: true,
    },
    contains: {
      rotulo: "contains",
      frase: (v) => `The number of steps contains ${aspas(v)}`,
      oferecido: false,
      aviso: AVISO_SO_TEXTO,
    },
    passou_ha: {
      rotulo: "passed",
      frase: () => "The steps taken — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: AVISO_SO_DATA,
    },
    falta_para: {
      rotulo: "falta",
      frase: () => "The steps taken — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: AVISO_SO_DATA,
    },
  },
  last_outcome: {
    eq: {
      rotulo: "foi",
      frase: (v) => `The previous step's outcome was ${aspas(v)}`,
      oferecido: true,
    },
    neq: {
      rotulo: "was not",
      frase: (v) => `The previous step's outcome wasn't ${aspas(v)}`,
      oferecido: true,
    },
    contains: {
      rotulo: "contains",
      frase: (v) => `The previous step's outcome contains ${aspas(v)}`,
      oferecido: true,
    },
    gte: {
      rotulo: "is at least",
      frase: (v) => `The previous step's outcome is at least ${aspas(v)}`,
      oferecido: false,
      aviso: AVISO_SO_NUMERO,
    },
    lte: {
      rotulo: "is at most",
      frase: (v) => `The previous step's outcome is at most ${aspas(v)}`,
      oferecido: false,
      aviso: AVISO_SO_NUMERO,
    },
    passou_ha: {
      rotulo: "passed",
      frase: () => "The previous step's outcome — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: AVISO_SO_DATA,
    },
    falta_para: {
      rotulo: "falta",
      frase: () => "The previous step's outcome — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: AVISO_SO_DATA,
    },
  },
  lead_date: {
    passou_ha: {
      rotulo: "passed",
      frase: (v) =>
        Number(v) === 0
          ? "The field's date is today or has already passed"
          : `The field's date passed ${diasEmPalavras(v)} or more ago`,
      oferecido: true,
    },
    falta_para: {
      rotulo: "falta",
      frase: (v) =>
        Number(v) === 0
          ? "The field's date is today or still to come"
          : `${diasEmPalavras(v)} or more until the field's date`,
      oferecido: true,
    },
    eq: {
      rotulo: "is equal to",
      frase: (v) => `The field's date equals ${aspas(v)}`,
      oferecido: false,
      aviso: AVISO_DATA_PEDE_PRAZO,
    },
    neq: {
      rotulo: "is different from",
      frase: (v) => `The field's date is different from ${aspas(v)}`,
      oferecido: false,
      aviso: AVISO_DATA_PEDE_PRAZO,
    },
    contains: {
      rotulo: "contains",
      frase: (v) => `The field's date contains ${aspas(v)}`,
      oferecido: false,
      aviso: AVISO_DATA_PEDE_PRAZO,
    },
    gte: {
      rotulo: "is at least",
      frase: (v) => `The field's date is at least ${aspas(v)}`,
      oferecido: false,
      aviso: AVISO_DATA_PEDE_PRAZO,
    },
    lte: {
      rotulo: "is at most",
      frase: (v) => `The field's date is at most ${aspas(v)}`,
      oferecido: false,
      aviso: AVISO_DATA_PEDE_PRAZO,
    },
  },
};

/** Como se lê o par (campo, operador). Total: todo par salvo tem descrição, mesmo o que não se oferece mais. */
export function comparador(campo: CampoDaCondicao, op: OperadorDaCondicao): Comparador {
  return COMPARADORES[campo][op];
}

/** Só os operadores que fazem sentido para este campo — a lista do `<Select>`. */
export function comparadoresDoCampo(
  campo: CampoDaCondicao,
): ReadonlyArray<{ op: OperadorDaCondicao; rotulo: string }> {
  return (Object.keys(COMPARADORES[campo]) as OperadorDaCondicao[])
    .filter((op) => COMPARADORES[campo][op].oferecido)
    .map((op) => ({ op, rotulo: COMPARADORES[campo][op].rotulo }));
}

/**
 * Como transformar um valor salvo no que a pessoa escolheu. A etapa é gravada
 * pelo `stage_id` — é o que o motor compara —, e só quem tem a lista de etapas …
 */
export interface NomesDeValor {
  /** «Etapa · Funil» da etapa com este id, ou `null` quando nenhuma etapa tem esse id. */
  etapa?: (id: string) => string | null;
}

/** A checagem inteira em uma frase — para resumo do nó, `aria-label` e revisão antes de publicar. */
export function fraseDaCondicao(
  campo: CampoDaCondicao,
  op: OperadorDaCondicao,
  valor: string | number,
  nomes: NomesDeValor = {},
): string {
  return comparador(campo, op).frase(valorExibido(campo, valor, nomes));
}

function valorExibido(campo: CampoDaCondicao, valor: string | number, nomes: NomesDeValor): string | number {
  if (campo !== "lead_stage" || semValor(valor)) return valor;
  const texto = String(valor).trim();
  const nome = nomes.etapa?.(texto);
  if (nome) return nome;
  // Sem nome resolvido, um fluxo antigo que guardou o NOME digitado ("PAGO")
  // continua legível — o formulário e o publish avisam que ele não aponta para …
  return temFormaDeId(texto) ? ETAPA_NAO_ENCONTRADA : valor;
}

/** A regra que é verdadeira para TODO contato. Não é erro de digitação: */
export function regraValeSempre(campo: CampoDaCondicao, op: OperadorDaCondicao, valor: string | number): boolean {
  if (campo !== "steps_taken" || op !== "gte") return false;
  const n = Number(String(valor).trim());
  return String(valor).trim() !== "" && Number.isFinite(n) && n <= 0;
}

export const COMBINADORES: Record<Combinador, string> = {
  and: "All conditions",
  or: "Any of the conditions",
};

/**
 * Grafo v2: como o nó de condição abre as saídas dele. `combined` avalia tudo
 * junto e sai por Sim/Não;
 */
export const MODOS_DE_RAMIFICACAO: Record<ModoDeRamificacao, string> = {
  combined: "One exit for all rules together",
  per_check: "One exit for each rule",
};

/**
 * Os ramos que o contrato reserva. Não redeclaramos o texto: ele vem de
 * `conditionLabel`, que já é a fonte da verdade do rótulo que a aresta mostra …
 */
/** Os mesmos ramos, em frase — o registro do DOSSIÊ, não o da etiqueta. */
/**
 * O escape de um nó que JÁ tem saídas específicas, em frase. "caminho normal"
 * (abaixo) descreve a única saída de um nó simples;
 */
export const FRASE_DE_OUTROS_CASOS = "in the other cases";

export const RAMOS_RESERVADOS_EM_FRASE: Record<RamoReservado, string> = {
  [FALLBACK_BRANCH_ID]: "the normal path",
  [NO_REPLY_BRANCH_ID]: "when nobody replies",
  [CONDITION_TRUE_BRANCH_ID]: "when the condition is true",
  [CONDITION_FALSE_BRANCH_ID]: "when the condition is false",
  [REPEAT_BODY_BRANCH_ID]: "when there's still a round left",
  [REPEAT_DONE_BRANCH_ID]: "when the rounds are over",
};

/** A frase de um ramo qualquer, reservado ou declarado pelo usuário. */
export function fraseDoRamo(branchId: string): string | null {
  return RAMOS_RESERVADOS_EM_FRASE[branchId as RamoReservado] ?? null;
}

/** Uma frase deste módulo encaixada depois de "quando". */
function encaixa(frase: string): string {
  return frase.charAt(0).toLocaleLowerCase("pt-BR") + frase.slice(1);
}

/**
 * Ramo de uma CLASSE da IA. Nomeia a IA como quem julgou, de propósito: quem lê
 * o histórico precisa saber que um modelo decidiu, não uma regra fixa.
 */
export function fraseDaClasse(nomeDaClasse: string): string {
  return `when the AI classifies the reply as “${nomeDaClasse}”`;
}

/** Ramo de uma REGRA que o usuário batizou. Regra do negócio não é resposta de ninguém. */
export function fraseDaRegraNomeada(rotulo: string): string {
  return `when the rule “${rotulo}” holds`;
}

/**
 * Ramo de uma regra SEM nome: em vez do id, a própria condição por extenso.
 * `regra-2` na tela do operador é o defeito que este módulo existe para impedir.
 */
export function fraseDaRegraSemNome(
  campo: CampoDaCondicao,
  op: OperadorDaCondicao,
  valor: string | number,
  nomes: NomesDeValor = {},
): string {
  return `when ${encaixa(fraseDaCondicao(campo, op, valor, nomes))}`;
}

export const RAMOS_RESERVADOS: Record<RamoReservado, string> = {
  [FALLBACK_BRANCH_ID]: conditionLabel({ type: "always" }),
  [NO_REPLY_BRANCH_ID]: conditionLabel({ type: "class_match", value: NO_REPLY_BRANCH_ID }),
  [CONDITION_TRUE_BRANCH_ID]: conditionLabel({ type: "cond_result", value: true }),
  [CONDITION_FALSE_BRANCH_ID]: conditionLabel({ type: "cond_result", value: false }),
  [REPEAT_BODY_BRANCH_ID]: "Next round",
  [REPEAT_DONE_BRANCH_ID]: "Ended",
};

// ─── classificação pela IA ───────────────────────────────────────────────

const MINIMO_MINUTOS_DE_ESPERA = 15;

/**
 * O antigo "Grace (minutos, mín. 15)" — que não é palavra nenhuma para o dono
 * de uma loja.
 */
export const ESPERA_PELA_RESPOSTA = {
  rotulo: "Wait for a reply for (minutes)",
  /**
   * Função, não string: o texto cita o rótulo da aresta (`conditionLabel`,
   * também traduzível) e o mínimo em minutos, então só pode ser composto no …
   */
  ajuda: (t: (texto: string) => string = (s) => s) =>
    `${t("If the contact doesn't reply within that time, the flow continues on its own along the path")} ` +
    `“${t(conditionLabel({ type: "class_match", value: "no_reply" }))}”. ` +
    `${t("Minimum of")} ${MINIMO_MINUTOS_DE_ESPERA} ${t("minutes.")}`,
  minimoMinutos: MINIMO_MINUTOS_DE_ESPERA,
} as const;

export const SE_INFORMACAO_JA_EXISTIR = {
  rotulo: "If the information already exists",
  ajuda: "The capture form or the record may already have the name (or the field). Choose whether the flow skips it, asks again, or requests confirmation.",
  skip: "Skip this step",
  overwrite: "Ask again and replace",
  confirm: "Confirm with the user",
} as const;

export function fraseDeConfirmacao(valor: string, destino: "contact_name" | "lead_custom"): string {
  const v = valor.trim();
  if (destino === "contact_name") {
    return `The name we have is ${v}. Reply YES to confirm or send the correct name.`;
  }
  return `We have "${v}" in this field. Reply YES to confirm or send the correct value.`;
}

export const ALVOS_DA_CLASSIFICACAO: Record<AlvoDaClassificacao, string> = {
  last_reply: "Last reply",
  summary: "Summary",
};

// ─── espera e ação ───────────────────────────────────────────────────────

export const MODOS_DE_ESPERA: Record<ModoDeEspera, string> = {
  fixed: "Fixed time",
  smart: "The AI picks the time",
};

export const MODOS_DA_ACAO: Record<ModoDaAcao, string> = {
  text: "Fixed text",
  ai_message: "Message written by the AI",
  template: "Ready-made message template",
};

// ─── prioridade da tarefa (ação create_task, #1540) ────────────────────────

/** Wire de prioridade da tarefa — rótulos do formulário e do card. */
export const PRIORIDADES_DA_TAREFA: Record<PrioridadeDaTarefa, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

// ─── pergunta do fluxo de atendimento (nó collect) ───────────────────────

/** Tipo do valor que uma pergunta espera — rótulos do formulário e do card. */
export const TIPOS_DE_CAMPO: Record<TipoDeCampo, string> = {
  text: "Free text",
  number: "Number",
  date: "Date",
  boolean: "Yes or no",
  select: "Choose from a list",
  cpf: "Tax ID (CPF, checks the digit)",
};

// ─── nó final ────────────────────────────────────────────────────────────

/**
 * Rótulo VISÍVEL e sob contrato: `tests/e2e/followup-journey.spec.ts` escolhe a
 * opção "Convertido" pelo nome e confere "Esgotado" no card.
 */
export const RESULTADOS_DO_FIM: Record<ResultadoDoFim, string> = {
  converted: "Converted",
  exhausted: "Exhausted",
  custom: "Custom",
};

// ─── o acompanhamento depois de rodar ────────────────────────────────────

/**
 * Situação de um `followup_enrollment`. Duas divergem do que a Fila mostra
 * hoje (`QueueTab.tsx`), de propósito, e a Wave 2 unifica:
 */
export const SITUACOES_DO_ACOMPANHAMENTO: Record<EnrollmentStatus, string> = {
  active: "In progress",
  waiting_reply: "Waiting for reply",
  // Não é "pausado": ninguém a parou e ela tem hora para voltar. Quem lê a fila
  // precisa saber que este acompanhamento está vivo e só não fala agora.
  dormente: "Waiting for the follow-up date",
  paused_handoff: "Paused — a human took over",
  // O mesmo rótulo da linha do tempo (`eventos-legiveis.ts`): os dois pararam o
  // envio, mas por razões diferentes, e a diferença é o que quem lê precisa ver.
  paused_manual: "Paused by a person",
  coletando: "Collecting script responses",
  completed: "Completed",
  cancelled: "Canceled",
  dead: "Stopped due to a failure",
};

/** Os status em que quem opera ainda pode ENCERRAR o acompanhamento (#3434). */
export const STATUS_CANCELAVEIS: readonly EnrollmentStatus[] = [
  "active",
  "waiting_reply",
  "paused_handoff",
  "paused_manual",
  "coletando",
  "dormente",
];

/** O mesmo `includes` dos três pontos, para nenhum deles reescrever a regra. */
export function statusCancelavel(status: string): boolean {
  return (STATUS_CANCELAVEIS as readonly string[]).includes(status);
}

/** Como o acompanhamento terminou — na voz de quem opera o dossiê (#2014). */
export const DESFECHOS: Record<EnrollmentOutcome, string> = {
  converted: "Converted",
  replied: "The contact replied",
  exhausted: "Ended without conversion",
  opted_out: "Asked to stop",
  handoff: "Handed off to a human",
};

// ─── gatilho do fluxo ────────────────────────────────────────────────────

/**
 * "Manual" e "Silêncio" são o texto que `TriggerConfigControl.tsx` já mostra e
 * que `followup-builder.spec.ts` seleciona pelo nome — mantidos ao pé da letra.
 */
export const GATILHOS: Record<TipoDeGatilho, string> = {
  appointment_no_show:"No-show confirmed by the team",
  manual: "Manual",
  webhook: "Triggered by an automation in Webhooks",
  lead_created: "Lead created",
  silence: "Silence",
  stage_change: "Pipeline stage change",
  // "Caso" é a palavra que a tela de escalação já usa. O rótulo diz o FATO que
  // dispara ("o agente pediu ajuda"), não o nome da tabela — quem lê é dono de …
  case_opened: "When the agent asks a human for help",
  inbound_after_silence: "Client came back",
  conversation_end: "End of the conversation",
};

/**
 * De onde conta a pausa antes de o gatilho de silêncio recomeçar
 * (`params.reentry_pause_basis`).
 */
export const BASES_DA_PAUSA_DE_REENTRADA: Record<BaseDaPausa, string> = {
  ultima_mensagem: "From the client's last message",
  ultimo_envio: "From this flow's last send",
};


// --- onde a resposta é gravada (#3363) --------------------------------------

/** `collect.destino` — os rótulos do seletor "Onde a resposta é guardada". */
export const DESTINOS_DA_RESPOSTA: Record<DestinoDaResposta, string> = {
  contato: "Contact card",
  negocio: "Deal card",
};
