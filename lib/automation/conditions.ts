import { z } from "zod";

import type { FatosDoContato } from "@/lib/automation/fatos-do-contato";
import type { UpdateLeadInput } from "@/lib/schemas/leads";

/**
 * Condições do motor de regras: filtros de campo combinados por grupos `all`
 * (todas) / `any` (qualquer uma).
 */
export type ConditionOp =
  | "eq"
  | "neq"
  | "contains"
  | "not_contains"
  | "is_empty"
  | "is_not_empty"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "campo_alterado";

/**
 * Os operadores que NÃO pedem valor: "está vazio" e "está preenchido" perguntam
 * pelo campo, não por um texto (#2727). Uma fonte só:
 */
export const OPERADORES_SEM_VALOR: ReadonlySet<ConditionOp> = new Set<ConditionOp>([
  "is_empty",
  "is_not_empty",
]);

/** O CAMPO ONDE O EVENTO CARREGA OS NOMES DO QUE MUDOU (issue #1749). */
export const CAMPO_DOS_CAMPOS_ALTERADOS = "event.fields";

/** OS NOMES QUE PODEM APARECER EM `event.fields` — e como a tela os chama. */
export const CAMPOS_ALTERAVEIS_DO_NEGOCIO: Record<keyof UpdateLeadInput, string> = {
  title: "Title",
  description: "Description",
  contact_id: "Contact",
  value_cents: "Value",
  recurring_value_cents: "Recurring value",
  recurring_period: "Frequency",
  recurring_months: "Duration (months)",
  currency: "Currency",
  owner_user_id: "Owner",
  owner_agent_id: "Responsible agent",
  expected_close_date: "Expected close date",
  tags: "Tags",
  custom_fields: "Custom fields",
};

function ehCampoAlteravelDoNegocio(nome: string): boolean {
  return Object.hasOwn(CAMPOS_ALTERAVEIS_DO_NEGOCIO, nome);
}

/** O nome que a tela mostra no lugar da coluna (`expected_close_date`). */
export function rotuloDoCampoAlterado(nome: string): string {
  return ehCampoAlteravelDoNegocio(nome) ? CAMPOS_ALTERAVEIS_DO_NEGOCIO[nome as keyof UpdateLeadInput] : nome;
}

/**
 * Os editores oferecem este operador nesta linha? "Foi alterado" só existe
 * sobre a lista de campos do evento, e essa linha só aceita ele:
 */
export function operadorCabeNoCampo(op: ConditionOp, campo: string): boolean {
  return (op === "campo_alterado") === (campo === CAMPO_DOS_CAMPOS_ALTERADOS);
}

/** As recusas da condição "foi alterado" — as mesmas frases na tela e na porta. */
export const RECUSAS_DA_CONDICAO_DO_CAMPO_ALTERADO = {
  campo:
    `The “was changed” condition reads the event's list of fields (\`${CAMPO_DOS_CAMPOS_ALTERADOS}\`): use that field.`,
  semCampo: "Choose which deal field must have changed.",
  campoDesconhecido: "This field doesn't exist on the deal: choose a field from the list.",
} as const;

/**
 * A condição "foi alterado" está preenchida de um jeito que o motor entende?
 * `null` = sim; string = o que dizer a quem montou a regra.
 */
export function validarCondicaoDoCampoAlterado(cond: {
  field: string;
  op: string;
  value: string;
}): string | null {
  if (cond.op !== "campo_alterado") return null;
  if (cond.field !== CAMPO_DOS_CAMPOS_ALTERADOS) {
    return RECUSAS_DA_CONDICAO_DO_CAMPO_ALTERADO.campo;
  }
  if (cond.value.trim() === "") return RECUSAS_DA_CONDICAO_DO_CAMPO_ALTERADO.semCampo;
  if (!ehCampoAlteravelDoNegocio(cond.value.trim())) return RECUSAS_DA_CONDICAO_DO_CAMPO_ALTERADO.campoDesconhecido;
  return null;
}

/**
 * As condições de CAMPO da regra, achatando os grupos — na ordem em que estão
 * gravadas.
 */
export function condicoesDeCampo(conditions: Conditions): RuleCondition[] {
  const achadas: RuleCondition[] = [];
  const visita = (nos: readonly ConditionNode[]): void => {
    for (const no of nos) {
      if (ehGrupo(no)) visita(no.all ?? no.any ?? []);
      else achadas.push(no);
    }
  };
  if (Array.isArray(conditions)) visita(conditions);
  else visita((conditions as ConditionGroup | null | undefined)?.all ?? (conditions as ConditionGroup | null | undefined)?.any ?? []);
  return achadas;
}

/**
 * O teto de condições de UMA regra (#2727). Vale no TOPO: a lista simples e os
 * filhos do grupo do topo. Antes desta fatia o teto era `10` no array;
 */
export const MAXIMO_DE_CONDICOES = 10;

/** A ordem em que os operadores aparecem no seletor da tela. */
export const OPS_DE_CONDICAO = [
  "eq",
  "neq",
  "contains",
  "not_contains",
  "is_empty",
  "is_not_empty",
  "gt",
  "gte",
  "lt",
  "lte",
  "campo_alterado",
] as const satisfies readonly ConditionOp[];

export interface RuleCondition {
  field: string;
  op: ConditionOp;
  value: string;
}

/**
 * Um grupo combina os filhos por E (`all`) ou por OU (`any`). Um grupo tem
 * EXATAMENTE uma das duas chaves;
 */
export interface ConditionGroup {
  all?: ConditionNode[];
  any?: ConditionNode[];
}

/** Um nó é uma condição de campo ou um grupo (por isso é aninhável). */
export type ConditionNode = RuleCondition | ConditionGroup;

/** O que `automation_rules.conditions` aceita: a lista antiga (≡ `all`) ou um grupo. */
export type Conditions = ConditionNode[] | ConditionGroup;

function ehGrupo(no: ConditionNode): no is ConditionGroup {
  return typeof no === "object" && no !== null && !("field" in no);
}

/** Um nó é uma CONDIÇÃO de campo (tem `field`), não um grupo. */
export function ehCondicaoDeCampo(no: ConditionNode): no is RuleCondition {
  return typeof no === "object" && no !== null && "field" in no;
}

/** Quantas CONDIÇÕES de campo a regra tem, somando o grupo do topo. */
export function contarCondicoes(conditions: Conditions): number {
  const soma = (nos: readonly ConditionNode[]): number =>
    nos.reduce((total, no) => total + (ehGrupo(no) ? soma(no.all ?? no.any ?? []) : 1), 0);
  if (Array.isArray(conditions)) return soma(conditions);
  // Vem de jsonb: pode ser `null`/`undefined`/qualquer coisa. Contar 0 é a
  // resposta honesta — estourar aqui derrubaria a tela de operação inteira.
  const grupo = conditions as ConditionGroup | null | undefined;
  return soma(grupo?.all ?? grupo?.any ?? []);
}

/** Vazio = ausente, string vazia/branca ou lista vazia. `0` e `false` NÃO são vazios. */
function ehVazio(valor: unknown): boolean {
  if (valor === undefined || valor === null) return true;
  if (typeof valor === "string") return valor.trim() === "";
  if (Array.isArray(valor)) return valor.length === 0;
  return false;
}

/**
 * A forma sobre a qual `contains` compara — nos DOIS lados (#2973): minúsculas,
 * sem acento, e a pontuação trocada por espaço.
 */
export function normalizarParaContains(valor: unknown): string {
  return String(valor)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\p{P}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A forma de comparar de uma regra. Regra que a normalização esvazia (feita só
 * de pontuação, como "?") compara como antes do #2973 — só sem caixa:
 */
function formaDaRegra(valorDaRegra: string): (valor: unknown) => string {
  return normalizarParaContains(valorDaRegra) === ""
    ? (valor) => String(valor).toLowerCase()
    : normalizarParaContains;
}

/**
 * As colunas de CPF no contexto da automação, que carrega a linha inteira do
 * contato (`select("*")`).
 */
export const COLUNAS_DE_CPF_DO_CONTATO: ReadonlySet<string> = new Set([
  "contact.cpf_hash",
  "contact.cpf_encrypted",
]);

export function resolveField(context: Record<string, unknown>, path: string): unknown {
  let cur: unknown = context;
  for (const part of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/** `contains` entre um valor de campo e o texto da condição. */
function contem(raw: unknown, alvo: string): boolean {
  const forma = formaDaRegra(alvo);
  const needle = forma(alvo);
  if (Array.isArray(raw)) return raw.some((item) => forma(item) === needle);
  return forma(raw).includes(needle);
}

/** Comparação de ordem (`gt`/`gte`/`lt`/`lte`). Número compara como número; */
function compara(raw: unknown, alvo: string, op: "gt" | "gte" | "lt" | "lte"): boolean {
  const a = Number(raw);
  const b = Number(alvo);
  const ambosNumeros =
    String(raw).trim() !== "" && alvo.trim() !== "" && Number.isFinite(a) && Number.isFinite(b);
  const cmp = ambosNumeros
    ? a === b
      ? 0
      : a < b
        ? -1
        : 1
    : String(raw) === alvo
      ? 0
      : String(raw) < alvo
        ? -1
        : 1;
  switch (op) {
    case "gt":
      return cmp > 0;
    case "gte":
      return cmp >= 0;
    case "lt":
      return cmp < 0;
    case "lte":
      return cmp <= 0;
  }
}

/* ──────────── as condições do CONTATO: follow-up vivo e horário (#3814) ───── */

/** DUAS CONDIÇÕES QUE PERGUNTAM AO BANCO, NÃO AO EVENTO. */
export const CAMPOS_DO_CONTATO = {
  /** `sim`/`nao` — "tem inscrição viva em algum fluxo da organização". */
  followUpVivo: "contato.followup_vivo",
  /** `sim`/`nao` com janela e tipo opcionais — "tem compromisso futuro". */
  horarioMarcado: "contato.horario_marcado",
} as const;

export type CampoDoContato = (typeof CAMPOS_DO_CONTATO)[keyof typeof CAMPOS_DO_CONTATO];

const CAMPOS_DO_CONTATO_VALIDOS: ReadonlySet<string> = new Set(Object.values(CAMPOS_DO_CONTATO));

/** As duas respostas possíveis — as MESMAS palavras na tela e no jsonb. */
export const RESPOSTAS_DE_SIM_NAO = ["sim", "nao"] as const;

export type RespostaDeSimNao = (typeof RESPOSTAS_DE_SIM_NAO)[number];

/** A janela máxima da agenda, em dias. Um ano cobre "nos próximos N dias" real. */
export const DIAS_MAXIMOS_DA_AGENDA = 365;

/**
 * O que a condição "tem horário marcado" pede: a resposta, e — opcionalmente —
 * o prazo e o tipo de atendimento.
 */
export type RegraDeHorario = {
  resposta: RespostaDeSimNao;
  dias: number | null;
  tipo: string | null;
};

/** Este campo é uma das condições do contato (e não um caminho do contexto)? */
export function ehCampoDoContato(field: string): field is CampoDoContato {
  return CAMPOS_DO_CONTATO_VALIDOS.has(field);
}

/**
 * `sim` · `sim|7` · `sim|7|Manutenção` → o que a condição pede. `null` quando o
 * texto não é nenhum destes — quem decide o que fazer com isso é o chamador …
 */
export function lerValorDeHorario(valor: string): RegraDeHorario | null {
  if (typeof valor !== "string") return null;
  const [primeira = "", segunda, ...doTipo] = valor.split("|");
  const resposta = primeira.trim();
  const dias = segunda?.trim();
  const tipo = doTipo.length > 0 ? doTipo.join("|").trim() : undefined;
  if (!RESPOSTAS_DE_SIM_NAO.includes(resposta as RespostaDeSimNao)) return null;
  const janela = dias === undefined || dias === "" ? null : Number(dias);
  if (janela !== null && (!Number.isInteger(janela) || janela < 1 || janela > DIAS_MAXIMOS_DA_AGENDA)) {
    return null;
  }
  const nomeDoTipo = tipo === undefined || tipo === "" ? null : tipo.slice(0, 120);
  return { resposta: resposta as RespostaDeSimNao, dias: janela, tipo: nomeDoTipo };
}

/** O caminho de volta: o que o editor decompõe e remonta ao salvar. */
export function montarValorDeHorario(regra: RegraDeHorario): string {
  const partes: string[] = [regra.resposta];
  if (regra.dias !== null) partes.push(String(regra.dias));
  if (regra.tipo !== null && regra.tipo.trim() !== "") {
    // Sem dias, o tipo ocupa a segunda posição vazia: `sim||Manutenção`.
    if (regra.dias === null) partes.push("");
    partes.push(regra.tipo.trim());
  }
  return partes.join("|");
}

/** A frase que a pessoa lê quando a condição do contato está mal preenchida. */
export const RECUSAS_DA_CONDICAO_DO_CONTATO = {
  semResposta: "Choose “yes” or “no” in this condition.",
  diasForaDaFaixa: `The calendar deadline goes from 1 to ${DIAS_MAXIMOS_DA_AGENDA} days.`,
  operador: "This condition only accepts “equals” — yes or no.",
} as const;

/**
 * A condição do contato está preenchida de um jeito que o motor entende?
 * `null` = sim;
 */
export function validarCondicaoDoContato(cond: {
  field: string;
  op: string;
  value: string;
}): string | null {
  if (!ehCampoDoContato(cond.field)) return null;
  if (cond.op !== "eq") return RECUSAS_DA_CONDICAO_DO_CONTATO.operador;
  if (cond.field === CAMPOS_DO_CONTATO.followUpVivo) {
    const valor = cond.value.trim();
    return RESPOSTAS_DE_SIM_NAO.includes(valor as RespostaDeSimNao)
      ? null
      : RECUSAS_DA_CONDICAO_DO_CONTATO.semResposta;
  }
  const regra = lerValorDeHorario(cond.value);
  if (regra) return null;
  // Duas recusas diferentes porque o conserto é diferente: quem digitou "talvez"
  // errou a resposta; quem digitou "sim|999" errou o prazo.
  const [, dias] = cond.value.split("|").map((parte) => parte.trim());
  const janela = dias === undefined || dias === "" ? null : Number(dias);
  return janela !== null && Number.isFinite(janela)
    ? RECUSAS_DA_CONDICAO_DO_CONTATO.diasForaDaFaixa
    : RECUSAS_DA_CONDICAO_DO_CONTATO.semResposta;
}

/**
 * O valor com que a linha NASCE no editor quando a pessoa escolhe uma destas
 * condições — e o que preservar se o valor atual já serve para o campo novo …
 */
export function valorPadraoDoCampo(campo: string, valorAtual: string): string | null {
  // "Foi alterado" nasce sem campo escolhido: o valor de outra condição (ex.:
  // "aprovado") não é nome de campo e seria recusado na hora de salvar.
  if (campo === CAMPO_DOS_CAMPOS_ALTERADOS) return ehCampoAlteravelDoNegocio(valorAtual) ? valorAtual : "";
  if (!ehCampoDoContato(campo)) return null;
  return validarCondicaoDoContato({ field: campo, op: "eq", value: valorAtual }) === null
    ? valorAtual
    : "sim";
}

/** Alguma condição da regra (inclusive dentro de grupo) pergunta pelo contato? */
export function usaFatosDoContato(conditions: Conditions): boolean {
  const olha = (nos: readonly ConditionNode[]): boolean =>
    nos.some((no) => (ehGrupo(no) ? olha(no.all ?? no.any ?? []) : ehCampoDoContato(no.field)));
  if (Array.isArray(conditions)) return olha(conditions);
  const grupo = conditions as ConditionGroup | null | undefined;
  return olha(grupo?.all ?? grupo?.any ?? []);
}

/**
 * As duas condições do contato como o editor as desenha: rótulo PT-BR (o mesmo
 * texto que vai para `t()` e para o dicionário), operador e o controle de valor …
 */
export const CONDICOES_DO_CONTATO = [
  { value: CAMPOS_DO_CONTATO.followUpVivo, label: "Contact has a live follow-up", op: "eq", kind: "sim_nao" },
  {
    value: CAMPOS_DO_CONTATO.horarioMarcado,
    label: "Contact has an appointment booked",
    op: "eq",
    kind: "sim_nao",
  },
] as const satisfies ReadonlyArray<{
  value: string;
  label: string;
  op: ConditionOp;
  kind: "sim_nao";
}>;

/** Instante em ms — `NaN` para data inválida, que nunca casa janela nenhuma. */
function instante(iso: string): number {
  return Date.parse(iso);
}

/**
 * A avaliação das condições do contato. Os fatos vêm de fora (uma leitura por
 * avaliação, `fatos-do-contato.ts`);
 */
function avaliaCondicaoDoContato(
  cond: RuleCondition,
  fatos: FatosDoContato | null | undefined,
): boolean {
  if (!fatos || cond.op !== "eq") return false;

  if (cond.field === CAMPOS_DO_CONTATO.followUpVivo) {
    const querVivo = cond.value.trim() === "sim";
    return fatos.inscricao_viva === null ? false : fatos.inscricao_viva === querVivo;
  }

  const regra = lerValorDeHorario(cond.value);
  if (!regra || fatos.horarios === null) return false;

  const inicio = instante(fatos.agora);
  const limite = regra.dias === null ? null : inicio + regra.dias * 24 * 60 * 60 * 1000;
  const tipoPedido = regra.tipo === null ? null : normalizarParaContains(regra.tipo);

  const casa = fatos.horarios.some((horario) => {
    const quando = instante(horario.starts_at);
    if (!Number.isFinite(quando)) return false;
    if (limite !== null && quando > limite) return false;
    if (tipoPedido !== null && tipoPedido !== "") {
      const doHorario = horario.tipo === null ? "" : normalizarParaContains(horario.tipo);
      if (!doHorario.includes(tipoPedido)) return false;
    }
    return true;
  });

  return casa === (regra.resposta === "sim");
}

function matches(
  cond: RuleCondition,
  context: Record<string, unknown>,
  fatos?: FatosDoContato | null,
): boolean {
  // As condições do CONTATO não moram no contexto: quem responde é o fato lido
  // no banco, uma vez por avaliação.
  if (ehCampoDoContato(cond.field)) return avaliaCondicaoDoContato(cond, fatos);

  // "Foi alterado" pergunta ao EVENTO, não à linha: o valor de hoje não diz se o
  // campo mudou — e um campo apagado não tem valor nenhum para comparar.
  if (cond.op === "campo_alterado") {
    if (cond.value.trim() === "") return false;
    const alterados = resolveField(context, CAMPO_DOS_CAMPOS_ALTERADOS);
    return Array.isArray(alterados) ? contem(alterados, cond.value) : false;
  }

  const raw = resolveField(context, cond.field);
  const ausente = raw === undefined || raw === null;

  // Presença primeiro: SÓ estes dois operadores decidem campo ausente.
  if (cond.op === "is_empty") return ehVazio(raw);
  if (cond.op === "is_not_empty") return !ehVazio(raw);

  // Todo o resto exige um valor presente.
  if (ausente) return false;
  // Coluna de CPF responde só se está preenchida: nenhum comparador a alcança.
  if (COLUNAS_DE_CPF_DO_CONTATO.has(cond.field)) return false;

  switch (cond.op) {
    case "eq":
      return String(raw) === cond.value;
    case "neq":
      return String(raw) !== cond.value;
    case "contains":
      return contem(raw, cond.value);
    case "not_contains":
      return !contem(raw, cond.value);
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      return compara(raw, cond.value, cond.op);
  }
}

function avaliaNo(
  no: ConditionNode,
  context: Record<string, unknown>,
  fatos?: FatosDoContato | null,
): boolean {
  if (ehGrupo(no)) {
    if (Array.isArray(no.all)) return no.all.every((filho) => avaliaNo(filho, context, fatos));
    if (Array.isArray(no.any)) return no.any.some((filho) => avaliaNo(filho, context, fatos));
    // Grupo sem chave: nada a exigir.
    return true;
  }
  return matches(no, context, fatos);
}

/**
 * Avalia as condições guardadas. A lista simples (formato antigo) vale como
 * `all`; um objeto `{all|any}` combina os filhos, recursivamente.
 */
export function evaluateConditions(
  conditions: Conditions,
  context: Record<string, unknown>,
  fatos?: FatosDoContato | null,
): boolean {
  if (Array.isArray(conditions)) return conditions.every((no) => avaliaNo(no, context, fatos));
  return avaliaNo(conditions, context, fatos);
}

// ─── Schema (uma fonte para o avaliador e para a porta da API) ──────────────

export const conditionSchema = z
  .object({
    field: z.string().min(1).max(200),
    op: z.enum(OPS_DE_CONDICAO),
    value: z.string().max(500),
  })
  /**
   * A PORTA também confere a condição do contato (#3814).
   *
   * O campo é livre (`lead.custom_fields.x`), então o formato do valor não cabe
   * no schema de forma declarativa; o que dá para exigir é o que o AVALIADOR
   * entende. Sem esta conferência, `value: "talvez"` era gravado e a regra
   * simplesmente nunca casava — a mesma loteria de antes, agora com o banco
   * dizendo "salvo". A frase da recusa é a que a tela mostra (`t()` sobre a
   * mensagem), e por isso ela nasce em português aqui.
   */
  .superRefine((cond, ctx) => {
    const recusa = validarCondicaoDoContato(cond);
    if (recusa) ctx.addIssue({ code: z.ZodIssueCode.custom, message: recusa, path: [] });
    // A condição "foi alterado" (#1749): lê `event.fields`, então o campo e o
    // valor têm forma própria — a mesma conferência vale para a API e para a …
    const recusaDoCampo = validarCondicaoDoCampoAlterado(cond);
    if (recusaDoCampo) ctx.addIssue({ code: z.ZodIssueCode.custom, message: recusaDoCampo, path: [] });
  });

/** O grupo do TOPO — e só ele (#2727, escopo desta fatia). */
const conditionGroupSchema: z.ZodType<ConditionGroup> = z.union([
  z.object({
    all: z.array(conditionSchema).max(MAXIMO_DE_CONDICOES),
    any: z.undefined().optional(),
  }),
  z.object({
    any: z.array(conditionSchema).max(MAXIMO_DE_CONDICOES),
    all: z.undefined().optional(),
  }),
]);

/**
 * O que a API aceita em `conditions`: a lista antiga (≡ `all`) ou o grupo do
 * topo. O teto de `MAXIMO_DE_CONDICOES` mora no TOPO, nos dois formatos.
 */
export const conditionsSchema: z.ZodType<Conditions> = z.union([
  z.array(conditionSchema).max(MAXIMO_DE_CONDICOES),
  conditionGroupSchema,
]);
