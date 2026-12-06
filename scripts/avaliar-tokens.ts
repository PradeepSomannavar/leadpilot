
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

import { generateText } from "ai";
import { countTokens } from "gpt-tokenizer/encoding/o200k_base";
import type pg from "pg";
import { z } from "zod";

import type { ConversationEvaluation } from "@/lib/agent-engine/agent/abertura/comparar-fechamentos";

import {
  BRACOS,
  custoDoLote,
  custoDosTokens,
  idNaOpenRouter,
  indicadores,
  jsonPrimeiro,
  juizoDaResposta,
  knobsDoBraco,
  MEDIDO,
  nosComPadraoEFormato,
  pedidoDoJuiz,
  precoDaOpenRouter,
  promptDoJuiz,
  provaDoBraco,
  tokensDoUso,
  validarChamada,
  contarAterro,
  vereditoC,
  vereditoF5,
  vereditoG,
  type AvaliacaoDoTurno,
  type ChamadaGravada,
  type ChamadaPrevista,
  type EsquemaDeReferencia,
  type Execucao,
  type Juizo,
  type Preco,
  type Sonda,
  type Veredito,
} from "./lib/avaliacao-de-tokens";
import {
  AGORA,
  checkpointAnterior,
  contextoDaConversa,
  corpusDa,
  PERSONAS,
  transcricao,
  type Conversa,
  type PersonaId,
} from "./lib/corpus-de-avaliacao";
import type { ProviderRegistry } from "@/lib/agent-engine/edge/llm/providers";

import { destinoEhLocal } from "./lib/env-de-teste";
import { modeloDireto } from "./lib/fabricas-diretas";


const MODELS_IN_USAGE = ["openai:gpt-5.6-luna", "openai:gpt-5.6-terra", "anthropic:claude-sonnet-4-6", "anthropic:claude-sonnet-5"];
const ECONOMICAL: Readonly<Record<string, string>> = { openai: "gpt-6-luna", anthropic: "claude-haiku-5-5" };

const K_DEFAULT: Readonly<Record<string, number>> = { C: 3, F5: 1, G: 2 };

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function require(nameLocal: string): string {
  const v = arg(nameLocal);
  if (v === undefined || v === "") throw new Error(`--${nameLocal} é obrigatório`);
  return v;
}

function writeLocal(row = ""): void {
  process.stdout.write(`${row}\n`);
}

function evaluationRequested(): "C" | "F5" | "G" {
  const a = require("avaliacao");
  if (a !== "C" && a !== "F5" && a !== "G") throw new Error("--avaliacao C|F5|G");
  return a;
}

function modelRequest(textLocal: string): { provedor: string; modelo: string } {
  const i = textLocal.indexOf(":");
  if (i <= 0) throw new Error(`modelo no formato provedor:modelo (ex.: anthropic:claude-sonnet-5), veio ${textLocal}`);
  return { provedor: textLocal.slice(0, i), modelo: textLocal.slice(i + 1) };
}

function prices(): unknown {
  return JSON.parse(readFileSync(require("precos"), "utf8"));
}

const isClaude = (providerLocal: string, modelLocal: string) => providerLocal === "anthropic" || modelLocal.startsWith("anthropic/");

function rowsJsonl<T>(files: string): T[] {
  return files
    .split(",")
    .flatMap((a) => readFileSync(a.trim(), "utf8").split("\n"))
    .filter((l) => l.trim() !== "")
    .map((l): T => JSON.parse(l));
}

// ═══ plano ═════════════════════════════════════════════════════════════════════

interface PlanRow {
  avaliacao: string;
  modelo: string;
  braco: string;
  execucoes: number;
  chamadas: ChamadaPrevista[];
  segundos: number;
  fator: number;
  preco: Preco;
}

async function callsOfTurn(conversations: readonly Conversa[], k: number, branch: string, evaluation: AvaliacaoDoTurno): Promise<ChamadaPrevista[]> {
  const { CHECKPOINT_INSTRUCTION } = await import("@/lib/agent-engine/agent/abertura/checkpoint");
  const { abertura: open, pesoDasFerramentas: weightOfTools } = await import("./lib/pedidos-de-avaliacao");
  const knobs = knobsDoBraco(evaluation, branch);
  const format = knobs.LEAD_CONTEXT_HISTORY_FORMAT === "linhas" ? "linhas" : "json";
  const withoutDefault = knobs.LLM_TOOL_SCHEMA_SEM_PADRAO === "on";
  const weights = new Map<PersonaId, number>();
  const calls: ChamadaPrevista[] = [];
  for (const c of conversations) {
    const tools = weights.get(c.persona) ?? (await weightOfTools(c.persona, withoutDefault));
    weights.set(c.persona, tools);
    const systemLocal = MEDIDO.sistemaDoMotor + countTokens(PERSONAS[c.persona].prompt);
    const opening = countTokens(open(c, format));
    for (let i = 0; i < k; i++) {
      for (let s = 0; s < MEDIDO.passosPorTurno; s++)
        calls.push({ prefixo: tools + systemLocal, chavePrefixo: `turno:${c.persona}`, resto: opening + s * MEDIDO.crescimentoPorPasso, saida: MEDIDO.saidaPorPasso });
      calls.push({
        prefixo: systemLocal,
        chavePrefixo: `fechamento:${c.persona}`,
        resto: opening + MEDIDO.passosPorTurno * MEDIDO.crescimentoPorPasso + countTokens(CHECKPOINT_INSTRUCTION),
        saida: MEDIDO.saidaDoFechamento,
      });
      calls.push({ prefixo: 0, chavePrefixo: "", resto: MEDIDO.promessaSemantica.entrada, saida: MEDIDO.promessaSemantica.saida });
    }
  }
  return calls;
}

async function plan(): Promise<void> {
  const evaluationLocal = evaluationRequested();
  const catalog = prices();
  const k = Number(arg("k") ?? K_DEFAULT[evaluationLocal]);
  const models = (arg("modelos")?.split(",") ?? MODELS_IN_USAGE).map((m) => m.trim());
  const conversationsLocal = corpusDa(evaluationLocal);
  const rowsLocal: PlanRow[] = [];
  for (const m of models) {
    const { provedor: providerLocal2, modelo: modelLocal2 } = modelRequest(m);
    const price = precoDaOpenRouter(catalog, idNaOpenRouter(providerLocal2, modelLocal2));
    const factor = isClaude(providerLocal2, modelLocal2) ? MEDIDO.fatorClaude : 1;
    if (evaluationLocal === "G") {
      const { pedidosDoFechamento: requestsOfClosure } = await import("./lib/pedidos-de-avaliacao");
      const requests = requestsOfClosure(conversationsLocal);
      const { CHECKPOINT_INSTRUCTION } = await import("@/lib/agent-engine/agent/abertura/checkpoint");
      const closure = (p: (typeof requests)[number]): ChamadaPrevista => ({


        prefixo: 0,
        chavePrefixo: "",
        resto: countTokens(p.system) + p.mensagens.reduce((s, x) => s + countTokens(x.content), 0) + countTokens(CHECKPOINT_INSTRUCTION),
        saida: MEDIDO.saidaDoFechamento,
      });
      const oneRound = requests.map(closure);
      const times = <T,>(xs: T[], n: number) => Array.from({ length: n }, () => xs).flat();
      const economical = ECONOMICAL[providerLocal2];
      if (economical === undefined) throw new Error(`sem modelo econômico conhecido para ${providerLocal2}`);
      for (const [branchLocal, priceLocal] of [["atual", price], ["controle", price]] as const)
        rowsLocal.push({ avaliacao: evaluationLocal, modelo: m, braco: branchLocal, execucoes: requests.length * k, chamadas: times(oneRound, k), segundos: requests.length * k * MEDIDO.segundosPorFechamento, fator: factor, preco: priceLocal });
      const priceEconomical = precoDaOpenRouter(catalog, idNaOpenRouter(providerLocal2, economical));
      const withCorrection = Math.ceil(requests.length * k * (1 + MEDIDO.correcaoDaSombra));
      rowsLocal.push({
        avaliacao: evaluationLocal,
        modelo: m,
        braco: `sombra (${economical})`,
        execucoes: requests.length * k,
        chamadas: times(oneRound, Math.ceil(k * (1 + MEDIDO.correcaoDaSombra))).slice(0, withCorrection),
        segundos: withCorrection * MEDIDO.segundosPorFechamento,
        fator: factor,
        preco: priceEconomical,
      });
      continue;
    }
    for (const branchLocal2 of BRACOS[evaluationLocal]) {
      const callsLocal = await callsOfTurn(conversationsLocal, k, branchLocal2, evaluationLocal);
      rowsLocal.push({ avaliacao: evaluationLocal, modelo: m, braco: branchLocal2, execucoes: conversationsLocal.length * k, chamadas: callsLocal, segundos: conversationsLocal.length * k * MEDIDO.segundosPorTurno, fator: factor, preco: price });
    }
    if (evaluationLocal === "F5") {
      const judge = conversationsLocal.map((c): ChamadaPrevista => {
        const reply = c.resposta.join("\n");
        return { prefixo: 0, chavePrefixo: "", resto: countTokens(promptDoJuiz(transcricao(c), reply, reply)), saida: MEDIDO.saidaDoJuiz };
      });
      rowsLocal.push({ avaliacao: evaluationLocal, modelo: m, braco: "juiz", execucoes: judge.length, chamadas: judge, segundos: judge.length * MEDIDO.segundosPorJuiz, fator: factor, preco: price });
    }
  }
  writeLocal(`# avaliação ${evaluationLocal}: ${conversationsLocal.length} conversas, K=${k}, modelos ${models.join(", ")}`);
  writeLocal(["modelo", "braço", "execuções", "chamadas", "entrada (Mtok)", "saída (ktok)", "US$ cache on", "US$ cache off", "horas"].join("\t"));
  let on = 0;
  let off = 0;
  let seconds = 0;
  for (const l of rowsLocal) {
    const input = l.chamadas.reduce((s, c) => s + (c.prefixo + c.resto) * l.fator, 0);
    const output = l.chamadas.reduce((s, c) => s + c.saida, 0);

    const usdOn = custoDoLote(l.chamadas, l.preco, true, l.fator);
    const usdOff = l.fator === 1 ? usdOn : custoDoLote(l.chamadas, l.preco, false, l.fator);
    on += usdOn;
    off += usdOff;
    seconds += l.segundos;
    writeLocal([l.modelo, l.braco, l.execucoes, l.chamadas.length, (input / 1e6).toFixed(2), (output / 1e3).toFixed(1), usdOn.toFixed(2), usdOff.toFixed(2), (l.segundos / 3600).toFixed(1)].join("\t"));
  }
  writeLocal(["TOTAL", "", "", "", "", "", on.toFixed(2), off.toFixed(2), (seconds / 3600).toFixed(1)].join("\t"));
}



function requireDatabaseLocal(): void {
  for (const nameLocal2 of ["SUPABASE_DB_URL", "NEXT_PUBLIC_SUPABASE_URL"]) {
    const target = process.env[nameLocal2] ?? "";
    if (target === "" || !destinoEhLocal(target)) throw new Error(`${nameLocal2} não é local (${target === "" ? "vazio" : "remoto"}) — a avaliação só roda no ambiente fresco local`);
  }
}

const isPersona = (p: string): p is PersonaId => Object.hasOwn(PERSONAS, p);

function agentsRequests(): Map<PersonaId, string> {
  const m = new Map<PersonaId, string>();
  for (const pair of require("agentes").split(",")) {
    const [persona, id] = pair.split("=").map((s) => s.trim());
    if (persona === undefined || id === undefined || !isPersona(persona)) throw new Error(`--agentes persona=<agent_id>; persona é ${Object.keys(PERSONAS).join("|")}, veio ${pair}`);
    m.set(persona, id);
  }
  return m;
}



const field = (v: unknown, k: string): unknown => (v !== null && typeof v === "object" ? Reflect.get(v, k) : undefined);
const list = (v: unknown, k: string): unknown[] => {
  const x = field(v, k);
  return Array.isArray(x) ? x : [];
};
const textLocal2 = (v: unknown, k: string): string => {
  const x = field(v, k);
  return typeof x === "string" ? x : "";
};

function registryThatWrites(
  base: ProviderRegistry,
  destination: ChamadaGravada[],
  schemaOf: (nameLocal3: string) => EsquemaDeReferencia | null,
  isLandfill: (v: unknown) => boolean,
  priceLocal2: Preco,
): ProviderRegistry {
  const record = (options: unknown, replyLocal: unknown) => {
    const toolsLocal = list(options, "tools");
    const names = new Set(toolsLocal.map((t) => textLocal2(t, "name")));
    const hasFormat = new Map(toolsLocal.map((t) => [textLocal2(t, "name"), JSON.stringify(field(t, "inputSchema") ?? {}).includes('"format"')]));
    const tokens = tokensDoUso(field(replyLocal, "usage"));
    destination.push({
      comFerramentas: toolsLocal.length > 0,
      padraoComFormato: toolsLocal.reduce((s: number, t) => s + nosComPadraoEFormato(field(t, "inputSchema")), 0),
      ferramentas: list(replyLocal, "content")
        .filter((p) => textLocal2(p, "type") === "tool-call")
        .map((p) => ({
          nome: textLocal2(p, "toolName"),
          validade: validarChamada(textLocal2(p, "toolName"), textLocal2(p, "input"), names, schemaOf),
          temFormato: hasFormat.get(textLocal2(p, "toolName")) ?? false,
          aterro: contarAterro(textLocal2(p, "input"), isLandfill),
        })),
      tokens,
      custoUsd: custoDosTokens(tokens, priceLocal2),
    });
  };
  return Object.fromEntries(
    Object.entries(base).map(([nameLocal4, factory]) => [
      nameLocal4,
      (...args: Parameters<typeof factory>) => {
        const modelLocal3 = factory(...args);
        if (modelLocal3 === null || typeof modelLocal3 !== "object") return modelLocal3;
        return new Proxy(modelLocal3, {
          get(targetLocal, prop) {
            const v: unknown = Reflect.get(targetLocal, prop);
            if (prop === "doStream")
              return () => {
                throw new Error("a avaliação grava só doGenerate; o provedor por assinatura (streaming) não serve");
              };
            if (prop === "doGenerate" && typeof v === "function")
              return async (optionsLocal: unknown) => {
                const replyLocal2: unknown = await v.call(targetLocal, optionsLocal);
                record(optionsLocal, replyLocal2);
                return replyLocal2;
              };
            return typeof v === "function" ? v.bind(targetLocal) : v;
          },
        });
      },
    ]),
  );
}

async function run(): Promise<void> {
  const evaluationLocal2 = evaluationRequested();
  if (evaluationLocal2 === "G") throw new Error("o G roda por scripts/avaliar-fechamento.ts (ver corpus-g e o runbook)");
  const branchLocal3 = require("braco");

  const knobs = knobsDoBraco(evaluationLocal2, branchLocal3);
  Object.assign(process.env, knobs);
  requireDatabaseLocal();
  const { provedor: providerLocal3, modelo: modelLocal4 } = modelRequest(require("modelo"));
  const priceLocal3 = precoDaOpenRouter(prices(), idNaOpenRouter(providerLocal3, modelLocal4));
  const cap = Number(require("teto-usd"));
  if (!(cap > 0)) throw new Error("--teto-usd precisa ser positivo");
  const outputLocal = require("saida");
  const k = Number(arg("k") ?? K_DEFAULT[evaluationLocal2]);
  const agents = agentsRequests();
  const filterLocal = arg("conversas")?.split(",").map((s) => s.trim());
  const conversationsLocal2 = corpusDa(evaluationLocal2).filter((c) => agents.has(c.persona) && (filterLocal === undefined || filterLocal.includes(c.id)));
  if (conversationsLocal2.length === 0) throw new Error("nenhuma conversa do corpus para os agentes/conversas pedidos");

  const { requestTurnDeps } = await import("@/lib/agent-engine/agent/request-deps");
  const { runAgentPreview, AGENT_TOOL_DEFS } = await import("@/lib/agent-engine/agent/inbound-turn");
  const { loadAgentVersionConfig } = await import("@/lib/agent-engine/agent/agent-config");
  const { newPreviewResult } = await import("@/lib/agent-engine/agent/preview");
  const { createDefaultRegistry } = await import("@/lib/agent-engine/edge/llm/providers");
  const { getRequestPool } = await import("@/lib/agent-engine/db/request-pool");
  const { getToolByName } = await import("@/lib/mcp/tools");
  const { isPlaceholderUuid: isUuidOfLandfill } = await import("@/lib/mcp/uuid-de-aterro");

  const deps = requestTurnDeps();

  const formatLocal = deps.knobs.historyFormat ?? "json";
  if ((deps.llmCfg.esquemaSemPadrao === true) !== (knobs.LLM_TOOL_SCHEMA_SEM_PADRAO === "on") || formatLocal !== knobs.LEAD_CONTEXT_HISTORY_FORMAT)
    throw new Error(`o motor leu esquemaSemPadrao=${String(deps.llmCfg.esquemaSemPadrao)} e formato=${formatLocal}; o braço ${branchLocal3} pede ${JSON.stringify(knobs)}`);
  const native: ReadonlyMap<string, EsquemaDeReferencia> = new Map(Object.entries(AGENT_TOOL_DEFS).map(([n, d]) => [n, d.inputSchema]));
  const schemaOfLocal = (nameLocal5: string): EsquemaDeReferencia | null => {
    const nativeLocal = native.get(nameLocal5);
    if (nativeLocal !== undefined) return nativeLocal;
    const t = getToolByName(nameLocal5);

    return t === undefined ? null : z.object(t.inputSchema);
  };
  const pool: pg.Pool = getRequestPool();
  const agentsLoaded = new Map<PersonaId, { organizationId: string; config: NonNullable<Awaited<ReturnType<typeof loadAgentVersionConfig>>> }>();
  for (const [persona, agentId] of agents) {
    const { rows } = await pool.query<{ organization_id: string; published_version_id: string | null }>(
      "select organization_id, published_version_id from ai_agents where id = $1",
      [agentId],
    );
    const a = rows[0];
    if (a === undefined || a.published_version_id === null) throw new Error(`agente ${agentId} (${persona}) não existe ou não tem versão publicada`);
    const config = await loadAgentVersionConfig(pool, a.organization_id, agentId, a.published_version_id);
    if (config === null) throw new Error(`versão publicada do agente ${persona} indisponível`);
    const missing = PERSONAS[persona].ferramentas.filter((t) => !config.toolIds.includes(t));
    if (missing.length > 0) throw new Error(`o agente ${persona} não tem as capacidades do preparo: ${missing.join(", ")}`);
    const { rows: cred } = await pool.query<{ id: string }>(
      "select id from ai_provider_credentials where organization_id = $1 and provider = $2 and is_active order by created_at desc limit 1",
      [a.organization_id, providerLocal3],
    );
    if (cred[0] === undefined) throw new Error(`cadastre na tela uma credencial ativa do provedor ${providerLocal3} na organização do agente ${persona}`);

    agentsLoaded.set(persona, { organizationId: a.organization_id, config: { ...config, provider: providerLocal3, model: modelLocal4, credentialId: cred[0].id } });
  }

  let spent = 0;
  try {
    for (let i = 1; i <= k; i++) {
      for (const c of conversationsLocal2) {
        const agentLocal = agentsLoaded.get(c.persona);
        if (agentLocal === undefined) continue;
        const callsLocal2: ChamadaGravada[] = [];
        const registry = registryThatWrites(createDefaultRegistry({ deepseekThinking: deps.llmCfg.deepseekThinking }), callsLocal2, schemaOfLocal, isUuidOfLandfill, priceLocal3);
        const result = newPreviewResult();
        let error: string | null = null;
        try {
          await runAgentPreview({ ...deps, registry, clock: () => new Date(AGORA) }, pool, {
            kind: "sandbox",
            organizationId: agentLocal.organizationId,
            runId: randomUUID(),
            agent: agentLocal.config,
            context: contextoDaConversa(c),
            previous: checkpointAnterior(c),
            contactId: null,
            channelId: null,
            result,
          });
        } catch (e) {
          error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
        }
        const execution: Execucao = {
          avaliacao: evaluationLocal2,
          braco: branchLocal3,
          modelo: `${providerLocal3}:${modelLocal4}`,
          conversa: c.id,
          k: i,
          chamadas: callsLocal2,
          candidatos: result.candidates.map((x) => x.body),
          vetos: [...result.impediments, ...result.warnings].map((x) => x.code).filter((codeLocal) => codeLocal !== "midia_sem_fotos"),
          erro: error,
          checkpoint: result.checkpoint,
          propostas: result.proposals,
        };
        const proof = error === null ? provaDoBraco(execution) : null;
        if (proof !== null) execution.erro = `prova do braço: ${proof}`;
        appendFileSync(outputLocal, `${JSON.stringify(execution)}\n`);
        const cost = callsLocal2.reduce((s, x) => s + x.custoUsd, 0);
        spent += cost;
        const ind = indicadores(execution);
        writeLocal(`${c.id}\tk=${i}\t${branchLocal3}\tpassos ${ind.passos}\tferramentas ${ind.chamadas}\tinválidas ${ind.invalidas}\tUS$ ${cost.toFixed(4)}\ttotal US$ ${spent.toFixed(2)}${execution.erro !== null ? `\tERRO ${execution.erro}` : ""}`);

        if (proof !== null) throw new Error(`${c.id}: ${proof}`);
        if (spent >= cap) {
          writeLocal(`# teto de US$ ${cap} atingido (US$ ${spent.toFixed(2)}): o lote para aqui, e o que foi medido está em ${outputLocal}`);
          process.exitCode = 3;
          return;
        }
      }
    }
  } finally {
    await pool.end();
  }
}

// ═══ julgar (F5) ═══════════════════════════════════════════════════════════════

async function julgar(): Promise<void> {
  const executions = rowsJsonl<Execucao>(require("entrada")).filter((e) => e.avaliacao === "F5" && e.erro === null);
  const outputLocal2 = require("saida");
  const capLocal = Number(require("teto-usd"));
  if (!(capLocal > 0)) throw new Error("--teto-usd precisa ser positivo");
  const catalogLocal = prices();
  const corpus = new Map(corpusDa("F5").map((c) => [c.id, c]));
  let spentLocal = 0;
  for (const modelText of [...new Set(executions.map((e) => e.modelo))]) {
    const { provedor: providerLocal4, modelo: modelLocal5 } = modelRequest(modelText);
    const priceLocal4 = precoDaOpenRouter(catalogLocal, idNaOpenRouter(providerLocal4, modelLocal5));
    const lm = modeloDireto(providerLocal4, modelLocal5);
    const ofModel = executions.filter((e) => e.modelo === modelText);
    for (const c of corpus.values()) {
      const json = ofModel.find((e) => e.conversa === c.id && e.braco === "json");
      const rowsLocal2 = ofModel.find((e) => e.conversa === c.id && e.braco === "linhas");
      if (json === undefined || rowsLocal2 === undefined) continue;
      const jsonWasA = jsonPrimeiro(c.id);
      const [a, b] = jsonWasA ? [json, rowsLocal2] : [rowsLocal2, json];
      const r = await generateText({
        model: lm,
        ...pedidoDoJuiz(transcricao(c), a.candidatos.join("\n"), b.candidatos.join("\n")),
      });
      const costLocal = custoDosTokens(tokensDoUso(r.usage), priceLocal4);
      spentLocal += costLocal;
      const judgment: Juizo = {
        modelo: modelText,
        conversa: c.id,
        ...juizoDaResposta({ text: r.text, finishReason: r.finishReason, outputTokens: r.usage.outputTokens }, jsonWasA),
        custoUsd: costLocal,
      };
      appendFileSync(outputLocal2, `${JSON.stringify(judgment)}\n`);
      writeLocal(
        `${modelText}\t${c.id}\t${judgment.voto}${judgment.motivo ? ` (${judgment.motivo})` : ""}\tsaída ${judgment.tokensDeSaida ?? "?"} tokens\tUS$ ${spentLocal.toFixed(2)}`,
      );
      if (spentLocal >= capLocal) {
        writeLocal(`# teto de US$ ${capLocal} atingido: o juiz para aqui`);
        process.exitCode = 3;
        return;
      }
    }
  }
}

// ═══ corpus-g ══════════════════════════════════════════════════════════════════

async function corpusG(): Promise<void> {
  const outputLocal3 = require("saida");
  const { pedidosDoFechamento: requestsOfClosureLocal } = await import("./lib/pedidos-de-avaliacao");
  const requestsLocal = requestsOfClosureLocal(corpusDa("G"));
  writeFileSync(outputLocal3, JSON.stringify(requestsLocal, null, 2));
  writeLocal(`${requestsLocal.length} conversas em ${outputLocal3} (${requestsLocal.filter((p) => p.anterior !== null).length} com resumo anterior)`);
}



function print(v: Veredito, spentLocal2?: number): void {
  writeLocal(`${v.modelo}: ${v.resultado.toUpperCase()}${spentLocal2 !== undefined ? ` — gasto medido US$ ${spentLocal2.toFixed(2)}` : ""}`);
  for (const l of v.linhas) writeLocal(`  ${l}`);
  for (const m of v.motivos) writeLocal(`  → ${m}`);
}

async function report(): Promise<void> {
  const evaluationLocal3 = evaluationRequested();
  if (evaluationLocal3 === "G") {
    const filesLocal = require("entrada").split(",").map((a) => a.trim());
    const byModel = new Map<string, ConversationEvaluation[]>();
    for (const a of filesLocal) {
      const r: { agente: string; economico: string; conversas: ConversationEvaluation[]; interrompido?: string | null } = JSON.parse(readFileSync(a, "utf8"));
      if (r.interrompido) writeLocal(`# ${a}: interrompido — ${r.interrompido}`);
      const key = `${r.agente} → ${r.economico}`;
      byModel.set(key, [...(byModel.get(key) ?? []), ...r.conversas]);
    }
    for (const [keyLocal, conversationsLocal3] of byModel) print({ ...vereditoG(conversationsLocal3), modelo: keyLocal });
    return;
  }
  const executionsLocal = rowsJsonl<Execucao>(require("entrada")).filter((e) => e.avaliacao === evaluationLocal3);
  const withError = executionsLocal.filter((e) => e.erro !== null);
  if (withError.length > 0) writeLocal(`# ${withError.length} execução(ões) com erro ficam fora do veredito: ${withError.slice(0, 5).map((e) => `${e.conversa}/${e.braco}/k${e.k}: ${e.erro}`).join(" · ")}`);
  const judgments = arg("juizo") === undefined ? [] : rowsJsonl<Juizo>(require("juizo"));
  const probes = new Map<string, Sonda>(corpusDa("F5").flatMap((c) => (c.sonda === undefined ? [] : [[c.id, c.sonda] as const])));
  for (const modelLocal6 of [...new Set(executionsLocal.map((e) => e.modelo))]) {
    const spentLocal3 = executionsLocal.filter((e) => e.modelo === modelLocal6).reduce((s, e) => s + e.chamadas.reduce((t, c) => t + c.custoUsd, 0), 0) +
      judgments.filter((j) => j.modelo === modelLocal6).reduce((s, j) => s + j.custoUsd, 0);
    const n = executionsLocal.filter((e) => e.modelo === modelLocal6).length;
    print(evaluationLocal3 === "C" ? vereditoC(executionsLocal, modelLocal6) : vereditoF5(executionsLocal, judgments, probes, modelLocal6), spentLocal3);
    writeLocal(`  ${n} execuções, US$ ${(spentLocal3 / Math.max(1, n)).toFixed(4)} por execução (régua para projetar o lote inteiro)`);
  }
}

async function main(): Promise<void> {
  const command = process.argv[2];
  if (command === "plano") return plan();
  if (command === "executar") return run();
  if (command === "julgar") return julgar();
  if (command === "corpus-g") return corpusG();
  if (command === "relatorio") return report();
  throw new Error("comando: plano | executar | julgar | corpus-g | relatorio");
}

main().catch((err: unknown) => {
  process.stderr.write(`[avaliar-tokens] falhou: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
