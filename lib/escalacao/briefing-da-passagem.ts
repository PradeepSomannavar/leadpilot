/** A MONTAGEM ÚNICA DO BRIEFING DA PASSAGEM — função PURA, um formato, dois motores. */
import { renderDeclaracaoParaHumano, type DeclaracaoDoTurno } from "@/lib/agent-engine/agent/declaracao";
import { falaDoClienteSemMoldura } from "@/lib/agent-engine/edge/crm/moldura-de-midia";

import {
  FRASE_DO_MOTIVO,
  MARCA_DO_JEV,
  PISO_DO_BRIEFING,
  type MotivoDaPassagem,
  type TentativaDaPassagem,
} from "./passagem";

/** O texto que sai quando não há contexto nenhum. */
export { PISO_DO_BRIEFING } from "./passagem";

/**
 * O checkpoint durável, na forma mínima que esta montagem lê. É a mesma linha
 * que `buildHandoffSummary` já recebia — o tipo é local de propósito, para a …
 */
export interface CheckpointParaBriefing {
  commitments: string[];
  objections: string[];
  next_action: string | null;
  rolling_summary: string;
  /**
   * Opcional porque checkpoint gravado antes de a coluna existir não a tem —
   * ausência degrada para o resumo de hoje, nunca quebra a passagem.
   */
  declaracao?: DeclaracaoDoTurno | null;
}

/** A LINHA DO BANCO virando `CheckpointParaBriefing`, sem `as`. */
export function checkpointDoBanco(linha: unknown): CheckpointParaBriefing | null {
  if (linha === null || typeof linha !== "object") return null;
  const l = linha as Record<string, unknown>;
  const lista = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  return {
    commitments: lista(l.commitments),
    objections: lista(l.objections),
    next_action: typeof l.next_action === "string" ? l.next_action : null,
    rolling_summary: typeof l.rolling_summary === "string" ? l.rolling_summary : "",
    declaracao: (l.declaracao ?? null) as DeclaracaoDoTurno | null,
  };
}

export interface EntradaDoBriefing {
  /** O que a IA declarou na ferramenta `request_human_handoff`. */
  declaradoPeloModelo?: {
    tentativas?: ReadonlyArray<{ o_que: string; desfecho?: string }>;
    cliente_quer?: string | null;
  } | null;
  /** Checkpoint durável — a mesma linha que `buildHandoffSummary` já lia. */
  checkpoint: CheckpointParaBriefing | null;
  /**
   * Mensagens do cliente ainda sem resposta NESTE turno, literais — como o turno
   * as entregou ao modelo.
   */
  pendentesDoCliente?: readonly string[];
  /**
   * A declaração do turno quando já existe fresca (fechamento/compaction). Tem
   * precedência sobre a do checkpoint, que é a do turno ANTERIOR.
   */
  declaracaoDoTurno?: DeclaracaoDoTurno | null;
  /**
   * Por que a conversa saiu do automático. Opcional porque o adaptador legado
   * não tem um — e, sem ele, o bloco simplesmente não é impresso.
   */
  motivo?: { codigo: MotivoDaPassagem; texto?: string | null; percebidoPeloJev?: boolean } | null;
  /** Só quando a passagem veio do "Não consigo → escalar" de um caso. */
  caso?: {
    titulo: string;
    summary: string;
    blocker: string;
    razaoHumana?: string | null;
  } | null;
  /**
   * Os campos que um fluxo DETERMINÍSTICO coletou no turno (pergunta de um
   * campo por turno), já em pares rótulo/valor.
   */
  camposColetados?: Readonly<Record<string, string>> | null;
}

/** Tetos do bloco de campos — um cartão não vira página de texto. */
const MAX_CAMPOS_COLETADOS = 12;
const MAX_ROTULO_DO_CAMPO = 80;
const MAX_VALOR_DO_CAMPO = 400;

export interface BriefingDaPassagem {
  /** O texto pronto para leitura humana. Nunca vazio (ver `PISO_DO_BRIEFING`). */
  body: string;
  /** O que o cliente quer, em uma linha — o título do cartão. */
  title: string | null;
  /** As palavras LITERAIS do cliente. Citação, nunca conclusão. */
  notes: string | null;
  /** O texto livre de quem passou (modelo, pessoa que escalou, agente externo). */
  content: string | null;
  /** O que a IA já tentou, na ordem, já normalizado. */
  tentativas: TentativaDaPassagem[];
}

/** Texto útil, ou `null`. Espaço em branco não é conteúdo. */
function limpo(texto: string | null | undefined): string | null {
  const t = (texto ?? "").trim();
  return t === "" ? null : t;
}

/** Descarta tentativa sem texto e apara o resto. */
function normalizarTentativas(
  brutas: ReadonlyArray<{ o_que: string; desfecho?: string }> | undefined,
): TentativaDaPassagem[] {
  const saida: TentativaDaPassagem[] = [];
  for (const t of brutas ?? []) {
    const oQue = limpo(t.o_que);
    if (oQue === null) continue;
    const desfecho = limpo(t.desfecho);
    saida.push(desfecho === null ? { o_que: oQue } : { o_que: oQue, desfecho });
  }
  return saida;
}

/**
 * Descarta campo em branco e apara rótulo/valor nos tetos. A ordem é a de
 * `Object.entries` — determinística para o mesmo objeto, que é o que um fluxo …
 */
function normalizarCamposColetados(
  brutos: Readonly<Record<string, string>> | null | undefined,
): Array<{ rotulo: string; valor: string }> {
  const saida: Array<{ rotulo: string; valor: string }> = [];
  for (const [chave, valorBruto] of Object.entries(brutos ?? {})) {
    if (saida.length >= MAX_CAMPOS_COLETADOS) break;
    const rotulo = limpo(chave);
    const valor = limpo(valorBruto);
    if (rotulo === null || valor === null) continue;
    saida.push({ rotulo: rotulo.slice(0, MAX_ROTULO_DO_CAMPO), valor: valor.slice(0, MAX_VALOR_DO_CAMPO) });
  }
  return saida;
}

/** O bloco de dados coletados. O rótulo de VERIFICAÇÃO não é enfeite: */
function blocoDeCamposColetados(campos: ReadonlyArray<{ rotulo: string; valor: string }>): string {
  if (campos.length === 0) return "";
  return [
    "Data collected automatically (check before using):",
    ...campos.map((c) => `• ${c.rotulo}: ${c.valor}`),
  ].join("\n");
}

/**
 * O bloco que já existia: resumo acumulado → declaração → compromissos →
 * objeções → próxima ação.
 */
function blocoDoCheckpoint(
  checkpoint: CheckpointParaBriefing | null,
  declaracao: DeclaracaoDoTurno | null,
): string {
  if (checkpoint === null) return "";
  const partes: string[] = [];
  if (checkpoint.rolling_summary.trim() !== "") partes.push(checkpoint.rolling_summary.trim());
  // A declaração vem ANTES dos campos antigos de propósito: quem assume uma
  // conversa no meio precisa primeiro do que a pessoa quer e do que foi …
  const declarado = renderDeclaracaoParaHumano(declaracao);
  if (declarado !== "") partes.push(declarado);
  if (checkpoint.commitments.length > 0) partes.push(`Commitments: ${checkpoint.commitments.join("; ")}`);
  if (checkpoint.objections.length > 0) partes.push(`Objections: ${checkpoint.objections.join("; ")}`);
  if (checkpoint.next_action) partes.push(`Next action: ${checkpoint.next_action}`);
  return partes.join("\n");
}

/**
 * Monta o briefing da passagem. PURA: não lê banco, não chama modelo, não muta a
 * entrada.
 */
export function montarBriefingDaPassagem(e: EntradaDoBriefing): BriefingDaPassagem {
  const tentativas = normalizarTentativas(e.declaradoPeloModelo?.tentativas);
  const campos = normalizarCamposColetados(e.camposColetados);
  // A declaração fresca vence a do checkpoint: a do checkpoint é do turno
  // anterior, e numa passagem o que vale é o que a pessoa acabou de dizer.
  const declaracao = e.declaracaoDoTurno ?? e.checkpoint?.declaracao ?? null;
  const doCheckpoint = blocoDoCheckpoint(e.checkpoint, declaracao);

  // A moldura da mídia é instrução ao MODELO ("NUNCA responda que não consegue
  // ver/ouvir…") e saía no cartão entre aspas, como se o cliente a tivesse dito. …
  const falas = (e.pendentesDoCliente ?? [])
    .map((t) => falaDoClienteSemMoldura(t.trim()).trim())
    .filter((t) => t !== "");
  const notes = falas.length > 0 ? falas.join("\n") : null;

  // `title` é a LEITURA da IA sobre o que a pessoa quer — nunca a fala dela
  // (isso é `notes`).
  const intencoes = declaracao?.intencoes.map((i) => i.o_que).join("; ") ?? "";
  const title =
    limpo(e.declaradoPeloModelo?.cliente_quer) ??
    limpo(intencoes) ??
    (campos.length > 0 ? `Collected data: ${campos.map((c) => c.rotulo).join(", ")}`.slice(0, 300) : null);

  // Precedência declarada, e não "o que estiver preenchido": o texto de quem
  // ACIONOU a passagem é mais específico que a razão registrada no caso, e é ele …
  const content = limpo(e.motivo?.texto) ?? limpo(e.caso?.razaoHumana);

  const blocos: string[] = [];

  if (e.motivo) {
    const marca = e.motivo.percebidoPeloJev === true ? ` ${MARCA_DO_JEV}` : "";
    blocos.push(`Why the AI handed it over: ${FRASE_DO_MOTIVO[e.motivo.codigo]}${marca}`);
    const escrito = limpo(e.motivo.texto);
    // Autoria variável (o modelo na ferramenta, uma pessoa no MCP), e não
    // confiável em nenhum dos casos: sai entre aspas, como citação.
    if (escrito !== null) blocos.push(`Whoever handed it over wrote: "${escrito}"`);
  }

  // O bloco 2 só é impresso quando ACRESCENTA: se o título saiu da declaração,
  // o bloco do checkpoint já vai dizer a mesma frase, e duas fontes do mesmo …
  if (title !== null && !doCheckpoint.includes(title)) {
    blocos.push(`What the customer wants (according to the AI — check it): ${title}`);
  }

  if (tentativas.length > 0) {
    const lista = tentativas.map(
      (t, i) => `${i + 1}) ${t.o_que}${t.desfecho === undefined ? "" : ` — ${t.desfecho}`}`,
    );
    blocos.push(["What the AI already tried:", ...lista].join("\n"));
  }

  if (falas.length > 0) {
    // LITERAL e entre aspas. Trocar isto pela paráfrase do modelo é a sabotagem
    // que `tests/unit/briefing-da-passagem.test.ts` tem de derrubar.
    blocos.push(
      `The customer's latest messages (their own words): ${falas.map((f) => `"${f}"`).join("; ")}`,
    );
  }

  // Depois da fala do cliente e ANTES do bloco legado — mesma regra dos blocos
  // novos:
  const doBlocoDeCampos = blocoDeCamposColetados(campos);
  if (doBlocoDeCampos !== "") {
    blocos.push(doBlocoDeCampos);
  }

  if (doCheckpoint !== "") {
    // O rótulo só aparece quando há bloco novo acima. Sem isso, o caminho legado
    // (o adaptador `buildHandoffSummary`) ganharia uma linha que ele nunca teve …
    blocos.push(
      blocos.length === 0 ? doCheckpoint : `Accumulated context (according to the AI — check it):
${doCheckpoint}`,
    );
  }

  if (e.caso) {
    const doCaso: string[] = [`Case: ${e.caso.titulo}`];
    const resumo = limpo(e.caso.summary);
    if (resumo !== null) doCaso.push(resumo);
    const bloqueio = limpo(e.caso.blocker);
    if (bloqueio !== null) doCaso.push(`Blocker: ${bloqueio}`);
    const razao = limpo(e.caso.razaoHumana);
    if (razao !== null) doCaso.push(`The person who escalated wrote: "${razao}"`);
    blocos.push(doCaso.join("\n"));
  }

  return {
    body: blocos.length === 0 ? PISO_DO_BRIEFING : blocos.join("\n"),
    title,
    notes,
    content,
    tentativas,
  };
}
