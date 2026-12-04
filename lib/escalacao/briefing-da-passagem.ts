
import { renderDeclaracaoParaHumano, type DeclaracaoDoTurno } from "@/lib/agent-engine/agent/declaracao";
import { falaDoClienteSemMoldura } from "@/lib/agent-engine/edge/crm/moldura-de-midia";

import {
  FRASE_DO_MOTIVO,
  MARCA_DO_JEV,
  PISO_DO_BRIEFING,
  type MotivoDaPassagem,
  type TentativaDaPassagem,
} from "./passagem";


export { PISO_DO_BRIEFING } from "./passagem";


export interface CheckpointParaBriefing {
  commitments: string[];
  objections: string[];
  next_action: string | null;
  rolling_summary: string;

  declaracao?: DeclaracaoDoTurno | null;
}


export function checkpointDoBanco(row: unknown): CheckpointParaBriefing | null {
  if (row === null || typeof row !== "object") return null;
  const l = row as Record<string, unknown>;
  const list = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  return {
    commitments: list(l.commitments),
    objections: list(l.objections),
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

  checkpoint: CheckpointParaBriefing | null;

  pendentesDoCliente?: readonly string[];

  declaracaoDoTurno?: DeclaracaoDoTurno | null;

  motivo?: { codigo: MotivoDaPassagem; texto?: string | null; percebidoPeloJev?: boolean } | null;

  caso?: {
    titulo: string;
    summary: string;
    blocker: string;
    razaoHumana?: string | null;
  } | null;

  camposColetados?: Readonly<Record<string, string>> | null;
}


const MAX_FIELDS_COLLECTED = 12;
const MAX_LABEL_OF_FIELD = 80;
const MAX_VALUE_OF_FIELD = 400;

export interface BriefingDaPassagem {

  body: string;

  title: string | null;

  notes: string | null;

  content: string | null;

  tentativas: TentativaDaPassagem[];
}


function clean(text: string | null | undefined): string | null {
  const t = (text ?? "").trim();
  return t === "" ? null : t;
}


function normalizeAttempts(
  raw: ReadonlyArray<{ o_que: string; desfecho?: string }> | undefined,
): TentativaDaPassagem[] {
  const output: TentativaDaPassagem[] = [];
  for (const t of raw ?? []) {
    const oThat = clean(t.o_que);
    if (oThat === null) continue;
    const outcome = clean(t.desfecho);
    output.push(outcome === null ? { o_que: oThat } : { o_que: oThat, desfecho: outcome });
  }
  return output;
}


function normalizeFieldsCollected(
  rawLocal: Readonly<Record<string, string>> | null | undefined,
): Array<{ rotulo: string; valor: string }> {
  const outputLocal: Array<{ rotulo: string; valor: string }> = [];
  for (const [key, valueRaw] of Object.entries(rawLocal ?? {})) {
    if (outputLocal.length >= MAX_FIELDS_COLLECTED) break;
    const label = clean(key);
    const value = clean(valueRaw);
    if (label === null || value === null) continue;
    outputLocal.push({ rotulo: label.slice(0, MAX_LABEL_OF_FIELD), valor: value.slice(0, MAX_VALUE_OF_FIELD) });
  }
  return outputLocal;
}


function blockOfFieldsCollected(fields: ReadonlyArray<{ rotulo: string; valor: string }>): string {
  if (fields.length === 0) return "";
  return [
    "Data collected automatically (check before using):",
    ...fields.map((c) => `• ${c.rotulo}: ${c.valor}`),
  ].join("\n");
}


function blockOfCheckpoint(
  checkpoint: CheckpointParaBriefing | null,
  declaration: DeclaracaoDoTurno | null,
): string {
  if (checkpoint === null) return "";
  const parts: string[] = [];
  if (checkpoint.rolling_summary.trim() !== "") parts.push(checkpoint.rolling_summary.trim());


  const declared = renderDeclaracaoParaHumano(declaration);
  if (declared !== "") parts.push(declared);
  if (checkpoint.commitments.length > 0) parts.push(`Commitments: ${checkpoint.commitments.join("; ")}`);
  if (checkpoint.objections.length > 0) parts.push(`Objections: ${checkpoint.objections.join("; ")}`);
  if (checkpoint.next_action) parts.push(`Next action: ${checkpoint.next_action}`);
  return parts.join("\n");
}


export function montarBriefingDaPassagem(e: EntradaDoBriefing): BriefingDaPassagem {
  const attempts = normalizeAttempts(e.declaradoPeloModelo?.tentativas);
  const fieldsLocal = normalizeFieldsCollected(e.camposColetados);


  const declarationLocal = e.declaracaoDoTurno ?? e.checkpoint?.declaracao ?? null;
  const ofCheckpoint = blockOfCheckpoint(e.checkpoint, declarationLocal);



  const utterances = (e.pendentesDoCliente ?? [])
    .map((t) => falaDoClienteSemMoldura(t.trim()).trim())
    .filter((t) => t !== "");
  const notes = utterances.length > 0 ? utterances.join("\n") : null;



  const intents = declarationLocal?.intencoes.map((i) => i.o_que).join("; ") ?? "";
  const title =
    clean(e.declaradoPeloModelo?.cliente_quer) ??
    clean(intents) ??
    (fieldsLocal.length > 0 ? `Collected data: ${fieldsLocal.map((c) => c.rotulo).join(", ")}`.slice(0, 300) : null);



  const content = clean(e.motivo?.texto) ?? clean(e.caso?.razaoHumana);

  const blocks: string[] = [];

  if (e.motivo) {
    const mark = e.motivo.percebidoPeloJev === true ? ` ${MARCA_DO_JEV}` : "";
    blocks.push(`Why the AI handed it over: ${FRASE_DO_MOTIVO[e.motivo.codigo]}${mark}`);
    const written = clean(e.motivo.texto);
    // Autoria variável (o modelo na ferramenta, uma pessoa no MCP), e não
    // confiável em nenhum dos casos: sai entre aspas, como citação.
    if (written !== null) blocks.push(`Whoever handed it over wrote: "${written}"`);
  }



  if (title !== null && !ofCheckpoint.includes(title)) {
    blocks.push(`What the customer wants (according to the AI — check it): ${title}`);
  }

  if (attempts.length > 0) {
    const listLocal = attempts.map(
      (t, i) => `${i + 1}) ${t.o_que}${t.desfecho === undefined ? "" : ` — ${t.desfecho}`}`,
    );
    blocks.push(["What the AI already tried:", ...listLocal].join("\n"));
  }

  if (utterances.length > 0) {


    blocks.push(
      `The customer's latest messages (their own words): ${utterances.map((f) => `"${f}"`).join("; ")}`,
    );
  }



  const ofBlockOfFields = blockOfFieldsCollected(fieldsLocal);
  if (ofBlockOfFields !== "") {
    blocks.push(ofBlockOfFields);
  }

  if (ofCheckpoint !== "") {


    blocks.push(
      blocks.length === 0 ? ofCheckpoint : `Accumulated context (according to the AI — check it):
${ofCheckpoint}`,
    );
  }

  if (e.caso) {
    const ofCase: string[] = [`Case: ${e.caso.titulo}`];
    const summaryLocal = clean(e.caso.summary);
    if (summaryLocal !== null) ofCase.push(summaryLocal);
    const block = clean(e.caso.blocker);
    if (block !== null) ofCase.push(`Blocker: ${block}`);
    const reason = clean(e.caso.razaoHumana);
    if (reason !== null) ofCase.push(`The person who escalated wrote: "${reason}"`);
    blocks.push(ofCase.join("\n"));
  }

  return {
    body: blocks.length === 0 ? PISO_DO_BRIEFING : blocks.join("\n"),
    title,
    notes,
    content,
    tentativas: attempts,
  };
}
