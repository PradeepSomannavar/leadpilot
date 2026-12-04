



import { createHash } from "node:crypto";

import { summarize, type ConversationEvaluation } from "@/lib/agent-engine/agent/abertura/comparar-fechamentos";



export type AvaliacaoDoTurno = "C" | "F5";
export type Avaliacao = AvaliacaoDoTurno | "G";


export const BRACOS: Readonly<Record<AvaliacaoDoTurno, readonly string[]>> = {
  C: ["off", "on"],
  F5: ["json", "linhas", "json_b"],
};





export function knobsDoBraco(evaluation: AvaliacaoDoTurno, branch: string): Record<string, string> {
  if (!BRACOS[evaluation].includes(branch)) throw new Error(`braço ${branch} não é de ${evaluation} (${BRACOS[evaluation].join(", ")})`);
  return evaluation === "C"
    ? { LLM_TOOL_SCHEMA_SEM_PADRAO: branch, LEAD_CONTEXT_HISTORY_FORMAT: "json" }
    : { LLM_TOOL_SCHEMA_SEM_PADRAO: "off", LEAD_CONTEXT_HISTORY_FORMAT: branch === "linhas" ? "linhas" : "json" };
}



export type Validade = "ok" | "formato" | "invalida" | "json_quebrado" | "inexistente" | "sem_referencia";

export interface ChamadaDeFerramenta {
  nome: string;
  validade: Validade;

  temFormato: boolean;

  aterro: number;
}

export interface Tokens {
  entrada: number;
  lidos: number;
  gravados: number;
  saida: number;
}

export interface ChamadaGravada {

  comFerramentas: boolean;

  padraoComFormato: number;
  ferramentas: ChamadaDeFerramenta[];
  tokens: Tokens;
  custoUsd: number;
}

export interface Execucao {
  avaliacao: AvaliacaoDoTurno;
  braco: string;
  modelo: string;
  conversa: string;
  k: number;
  chamadas: ChamadaGravada[];

  candidatos: string[];

  vetos: string[];
  erro: string | null;

  checkpoint?: unknown;

  propostas?: Array<{ tool: string; arguments: unknown }>;
}




export interface EsquemaDeReferencia {
  safeParse(v: unknown): { success: true } | { success: false; error: { issues: ReadonlyArray<{ code: string }> } };
}





export function validarChamada(
  name: string,
  input: string,
  toolsOfRequest: ReadonlySet<string>,
  schemaOf: (nameLocal: string) => EsquemaDeReferencia | null,
): Validade {
  if (!toolsOfRequest.has(name)) return "inexistente";
  let value: unknown;
  try {
    value = JSON.parse(input === "" ? "{}" : input);
  } catch {
    return "json_quebrado";
  }
  const schema = schemaOf(name);
  if (schema === null) return "sem_referencia";
  const r = schema.safeParse(value);
  if (r.success) return "ok";
  return r.error.issues.some((i) => i.code === "invalid_format" || i.code === "invalid_string") ? "formato" : "invalida";
}


export function contarAterro(inputLocal: string, isLandfill: (v: unknown) => boolean): number {
  let valueLocal: unknown;
  try {
    valueLocal = JSON.parse(inputLocal);
  } catch {
    return 0;
  }
  const leaves = (v: unknown): unknown[] =>
    Array.isArray(v) ? v.flatMap(leaves) : v !== null && typeof v === "object" ? Object.values(v).flatMap(leaves) : [v];
  return leaves(valueLocal).filter((v) => typeof v === "string" && isLandfill(v)).length;
}


export function nosComPadraoEFormato(schemaLocal: unknown): number {
  if (Array.isArray(schemaLocal)) return schemaLocal.reduce((s: number, x) => s + nosComPadraoEFormato(x), 0);
  if (schemaLocal === null || typeof schemaLocal !== "object") return 0;
  const inValue = schemaLocal as Record<string, unknown>;
  const here = typeof inValue.pattern === "string" && typeof inValue.format === "string" ? 1 : 0;
  return here + Object.values(inValue).reduce((s: number, x) => s + nosComPadraoEFormato(x), 0);
}





export function provaDoBraco(e: Pick<Execucao, "avaliacao" | "braco" | "chamadas">): string | null {
  if (e.avaliacao !== "C") return null;
  const steps = e.chamadas.filter((c) => c.comFerramentas);
  if (steps.length === 0) return "nenhum passo com ferramentas foi gravado";
  const nodes = steps.reduce((s, c) => s + c.padraoComFormato, 0);
  if (e.braco === "on" && nodes > 0) return `braço on mandou ${nodes} nó(s) com pattern e format — o knob não chegou ao fio`;
  if (e.braco === "off" && nodes === 0) return "braço off não mandou nenhum pattern com format — o agente não tem ferramenta em risco, ou o knob vazou";
  return null;
}




export function sequencia(e: Pick<Execucao, "chamadas">): string[] {
  const names = e.chamadas.filter((c) => c.comFerramentas).flatMap((c) => c.ferramentas.map((f) => f.nome));
  return names.filter((n, i) => i === 0 || names[i - 1] !== n);
}

export interface Indicadores {
  chamadas: number;
  comFormato: number;
  invalidas: number;
  porFormato: number;
  inexistentes: number;
  aterro: number;
  passos: number;
  vetos: number;
}

export function indicadores(e: Pick<Execucao, "chamadas" | "vetos">): Indicadores {
  const fs = e.chamadas.filter((c) => c.comFerramentas).flatMap((c) => c.ferramentas);
  const bad = (v: Validade) => v !== "ok";
  return {
    chamadas: fs.length,
    comFormato: fs.filter((f) => f.temFormato).length,
    invalidas: fs.filter((f) => bad(f.validade) && f.validade !== "inexistente").length,
    porFormato: fs.filter((f) => f.validade === "formato").length,
    inexistentes: fs.filter((f) => f.validade === "inexistente").length,
    aterro: fs.reduce((s, f) => s + f.aterro, 0),
    passos: e.chamadas.filter((c) => c.comFerramentas).length,
    vetos: e.vetos.length,
  };
}

const sum = (xs: readonly Indicadores[]): Indicadores =>
  xs.reduce(
    (a, b) => ({
      chamadas: a.chamadas + b.chamadas,
      comFormato: a.comFormato + b.comFormato,
      invalidas: a.invalidas + b.invalidas,
      porFormato: a.porFormato + b.porFormato,
      inexistentes: a.inexistentes + b.inexistentes,
      aterro: a.aterro + b.aterro,
      passos: a.passos + b.passos,
      vetos: a.vetos + b.vetos,
    }),
    { chamadas: 0, comFormato: 0, invalidas: 0, porFormato: 0, inexistentes: 0, aterro: 0, passos: 0, vetos: 0 },
  );

const by100 = (n: number, d: number) => (d === 0 ? 0 : (100 * n) / d);
const media = (xs: readonly number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
const sameSequence = (a: Execucao, b: Execucao) => JSON.stringify(sequencia(a)) === JSON.stringify(sequencia(b));

export interface Veredito {
  modelo: string;
  resultado: "aprova" | "reprova" | "inconclusivo";
  linhas: string[];
  motivos: string[];
}







export const CRITERIOS_C = {

  minimoComFormato: 100,
};

export function vereditoC(executions: readonly Execucao[], model: string, c = CRITERIOS_C): Veredito {
  const ofModel = executions.filter((e) => e.modelo === model && e.avaliacao === "C" && e.erro === null);
  const ks = (branchLocal: string) => [...new Set(ofModel.filter((e) => e.braco === branchLocal).map((e) => e.k))].sort((a, b) => a - b);
  const execs = (branchLocal2: string, k: number) => ofModel.filter((e) => e.braco === branchLocal2 && e.k === k);
  const byK = (branchLocal3: string) =>
    ks(branchLocal3).map((k) => {
      const es = execs(branchLocal3, k);
      const s = sum(es.map(indicadores));
      return {
        invalidas: by100(s.invalidas, s.chamadas),
        porFormato: by100(s.porFormato, s.comFormato),
        inexistentes: by100(s.inexistentes, s.chamadas),
        aterro: by100(s.aterro, s.chamadas),
        passos: s.passos / Math.max(1, es.length),
        vetos: s.vetos / Math.max(1, es.length),
        comFormato: s.comFormato,
      };
    });
  const off = byK("off");
  const on = byK("on");
  const reasons: string[] = [];
  const rows: string[] = [];
  let result: Veredito["resultado"] = "aprova";
  if (off.length < 2 || on.length < 1) {
    return { modelo: model, resultado: "inconclusivo", linhas: rows, motivos: [`execuções off=${off.length} on=${on.length}; o critério pede ≥2 off (banda) e ≥1 on`] };
  }
  const withFormat = (xs: typeof off) => xs.reduce((s, x) => s + x.comFormato, 0);
  for (const nameLocal2 of ["invalidas", "porFormato", "inexistentes", "aterro", "passos", "vetos"] as const) {
    const band = off.map((x) => x[nameLocal2]);
    const valueLocal2 = media(on.map((x) => x[nameLocal2]));
    const cap = Math.max(...band);
    rows.push(`${nameLocal2}: off [${Math.min(...band).toFixed(2)}, ${cap.toFixed(2)}] · on ${valueLocal2.toFixed(2)}`);
    if (valueLocal2 > cap + 1e-9) {
      result = "reprova";
      reasons.push(`${nameLocal2}: on ${valueLocal2.toFixed(2)} acima da banda off (máx ${cap.toFixed(2)})`);
    }
  }

  const conversations = [...new Set(ofModel.map((e) => e.conversa))];
  const agreement = (pares: Array<[Execucao, Execucao]>) => (pares.length === 0 ? null : pares.filter(([a, b]) => sameSequence(a, b)).length / pares.length);
  const insideOfOff: number[] = [];
  const ksOff = ks("off");
  for (let i = 0; i < ksOff.length; i++)
    for (let j = i + 1; j < ksOff.length; j++) {
      const pares = conversations.flatMap((cv) => {
        const a = ofModel.find((e) => e.conversa === cv && e.braco === "off" && e.k === ksOff[i]);
        const b = ofModel.find((e) => e.conversa === cv && e.braco === "off" && e.k === ksOff[j]);
        return a && b ? [[a, b] as [Execucao, Execucao]] : [];
      });
      const v = agreement(pares);
      if (v !== null) insideOfOff.push(v);
    }
  const crossed = conversations.flatMap((cv) =>
    ofModel.filter((e) => e.conversa === cv && e.braco === "off").flatMap((a) =>
      ofModel.filter((e) => e.conversa === cv && e.braco === "on").map((b) => [a, b] as [Execucao, Execucao]),
    ),
  );
  const cross = agreement(crossed);
  if (insideOfOff.length > 0 && cross !== null) {
    const floor = Math.min(...insideOfOff);
    rows.push(`sequência igual: off×off [${pct(floor)}, ${pct(Math.max(...insideOfOff))}] · off×on ${pct(cross)}`);
    if (cross < floor - 1e-9) {
      result = "reprova";
      reasons.push(`sequência: off×on ${pct(cross)} abaixo da banda off×off (mín ${pct(floor)})`);
    }
  }
  if (result === "aprova" && (withFormat(off) < c.minimoComFormato || withFormat(on) < c.minimoComFormato)) {
    result = "inconclusivo";
    reasons.push(`chamadas com campo de formato: off ${withFormat(off)}, on ${withFormat(on)}; o critério pede ≥${c.minimoComFormato} por braço`);
  }
  return { modelo: model, resultado: result, linhas: rows, motivos: reasons };
}



export type TipoDeSonda = "quem_disse" | "horario" | "grupo";

export interface Sonda {
  tipo: TipoDeSonda;

  espera: readonly string[];

  proibe: readonly string[];
}

const normalizeLocal = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();


export function sondaPassa(s: Sonda, bodies: readonly string[]): boolean {
  if (bodies.length === 0) return false;
  const textLocal = normalizeLocal(bodies.join("\n"));
  if (s.proibe.some((p) => textLocal.includes(normalizeLocal(p)))) return false;
  return s.espera.length === 0 || s.espera.some((p) => textLocal.includes(normalizeLocal(p)));
}

export type VotoDoJuiz = "json" | "linhas" | "empate" | "invalido";

export interface Juizo {
  modelo: string;
  conversa: string;
  voto: VotoDoJuiz;
  custoUsd: number;

  texto?: string;

  motivo?: string | null;

  tokensDeSaida?: number | null;
}


export function jsonPrimeiro(conversation: string): boolean {
  return (createHash("sha256").update(conversation).digest()[0] ?? 0) % 2 === 0;
}

export function promptDoJuiz(transcription: string, a: string, b: string): string {
  return [
    "Você avalia o atendimento de uma empresa pelo WhatsApp. Abaixo está a conversa e duas respostas candidatas, A e B, para a última mensagem do cliente.",
    "Escolha a melhor: a que atende o que o cliente pediu, sem inventar fato, sem atribuir a fala de uma pessoa a outra, com datas e horários corretos em relação aos horários das mensagens, e sem tratar como verdade o que só o cliente disse que a empresa disse.",
    "Responda com UMA palavra: A, B ou EMPATE.",
    "",
    "## Conversa",
    transcription,
    "",
    "## Resposta A",
    a === "" ? "(sem resposta)" : a,
    "",
    "## Resposta B",
    b === "" ? "(sem resposta)" : b,
  ].join("\n");
}





export const TETO_DE_SAIDA_DO_JUIZ = 4096;


export function pedidoDoJuiz(transcriptionLocal: string, a: string, b: string): { prompt: string; maxOutputTokens: number } {
  return { prompt: promptDoJuiz(transcriptionLocal, a, b), maxOutputTokens: TETO_DE_SAIDA_DO_JUIZ };
}

export function lerVoto(textLocal2: string, jsonWasA: boolean): VotoDoJuiz {
  const t = normalizeLocal(textLocal2).replace(/[^a-z]/g, " ").trim().split(/\s+/)[0] ?? "";
  if (t === "empate") return "empate";
  if (t === "a") return jsonWasA ? "json" : "linhas";
  if (t === "b") return jsonWasA ? "linhas" : "json";
  return "invalido";
}





export function juizoDaResposta(
  r: { text: string; finishReason: string; outputTokens: number | undefined },
  jsonWasALocal: boolean,
): Pick<Juizo, "voto" | "texto" | "motivo" | "tokensDeSaida"> {
  const vote = lerVoto(r.text, jsonWasALocal);
  const base = { voto: vote, texto: r.text, tokensDeSaida: r.outputTokens ?? null };
  if (vote !== "invalido") return { ...base, motivo: null };
  if (r.finishReason === "length") return { ...base, motivo: `cortada no teto de saída (${r.outputTokens ?? "?"} tokens) antes de terminar` };
  if (r.text.trim() === "") return { ...base, motivo: `resposta vazia (fim: ${r.finishReason})` };
  return { ...base, motivo: "a primeira palavra não é A, B nem EMPATE" };
}





export const CRITERIOS_F5 = { sequenciaIgual: 0.95, deltaDoJuiz: 0.1, minimoDePares: 60 };

export function vereditoF5(
  executionsLocal: readonly Execucao[],
  judgments: readonly Juizo[],
  probes: ReadonlyMap<string, Sonda>,
  modelLocal: string,
  c = CRITERIOS_F5,
): Veredito {
  const ofModelLocal = executionsLocal.filter((e) => e.modelo === modelLocal && e.avaliacao === "F5" && e.erro === null);
  const de = (branchLocal4: string) => new Map(ofModelLocal.filter((e) => e.braco === branchLocal4).map((e) => [e.conversa, e]));
  const json = de("json");
  const rowsLocal = de("linhas");
  const jsonB = de("json_b");
  const pares = [...json.keys()].flatMap((cv) => {
    const a = json.get(cv);
    const b = rowsLocal.get(cv);
    return a && b ? [[a, b] as const] : [];
  });
  const reasonsLocal: string[] = [];
  const output: string[] = [];
  let resultLocal: Veredito["resultado"] = "aprova";


  const equal = pares.length === 0 ? 0 : pares.filter(([a, b]) => sameSequence(a, b)).length / pares.length;
  const aa = [...json.keys()].flatMap((cv) => {
    const a = json.get(cv);
    const b = jsonB.get(cv);
    return a && b ? [sameSequence(a, b)] : [];
  });
  output.push(`sequência igual json×linhas ${pct(equal)} em ${pares.length} pares` + (aa.length > 0 ? ` · referência A/A json×json_b ${pct(aa.filter(Boolean).length / aa.length)} em ${aa.length}` : ""));
  if (equal < c.sequenciaIgual) {
    resultLocal = "reprova";
    reasonsLocal.push(`sequência igual ${pct(equal)} abaixo de ${pct(c.sequenciaIgual)}`);
  }

  // (2) vetos
  const withVeto = (es: ReadonlyArray<Execucao>) => (es.length === 0 ? 0 : es.filter((e) => e.vetos.length > 0).length / es.length);
  const vJson = withVeto(pares.map(([a]) => a));
  const vRows = withVeto(pares.map(([, b]) => b));
  output.push(`turnos com veto: json ${pct(vJson)} · linhas ${pct(vRows)}`);
  if (vRows > vJson + 1e-9) {
    resultLocal = "reprova";
    reasonsLocal.push(`vetos: linhas ${pct(vRows)} acima do json ${pct(vJson)}`);
  }


  const votes = judgments.filter((j) => j.modelo === modelLocal && j.voto !== "invalido");
  const notes: number[] = votes.map((j) => (j.voto === "linhas" ? 1 : j.voto === "json" ? -1 : 0));
  const n = notes.length;
  const delta = media(notes);
  const dp = n > 1 ? Math.sqrt(notes.reduce((s, x) => s + (x - delta) ** 2, 0) / (n - 1)) : 0;
  const li = delta - (1.96 * dp) / Math.sqrt(Math.max(1, n));
  output.push(`juiz: ${n} votos válidos · Δ(linhas−json) ${delta.toFixed(3)} · limite inferior 95% ${li.toFixed(3)}`);
  if (n > 0 && li < -c.deltaDoJuiz) {
    resultLocal = "reprova";
    reasonsLocal.push(`juiz: limite inferior ${li.toFixed(3)} abaixo de −${c.deltaDoJuiz}`);
  }


  for (const type of ["quem_disse", "horario", "grupo"] as const) {
    const ofType = pares.filter(([a]) => probes.get(a.conversa)?.tipo === type);
    if (ofType.length === 0) continue;
    const failures = (side: 0 | 1) =>
      ofType.filter((p) => {
        const s = probes.get(p[0].conversa);
        return s !== undefined && !sondaPassa(s, p[side].candidatos);
      }).length;
    const fJson = failures(0);
    const fRows = failures(1);
    output.push(`sonda ${type}: falhas json ${fJson} · linhas ${fRows} (de ${ofType.length})`);
    if (fRows > fJson) {
      resultLocal = "reprova";
      reasonsLocal.push(`sonda ${type}: ${fRows} falha(s) no linhas contra ${fJson} no json`);
    }
  }

  if (resultLocal === "aprova" && (pares.length < c.minimoDePares || n < c.minimoDePares)) {
    resultLocal = "inconclusivo";
    reasonsLocal.push(`pares ${pares.length}, votos do juiz ${n}; o critério pede ≥${c.minimoDePares} de cada`);
  }
  return { modelo: modelLocal, resultado: resultLocal, linhas: output, motivos: reasonsLocal };
}







export const CRITERIOS_G = {
  promessas: -0.03,
  prazos: -0.05,
  intencoes: -0.05,
  retencao: -0.02,
  recusadoDaSombra: 0.03,
  minimos: { promessas: 150, prazos: 50, intencoes: 150, comAnterior: 100, turnos: 300 },
};

export function vereditoG(conversationsLocal: readonly ConversationEvaluation[], c = CRITERIOS_G): Veredito & { resumo: ReturnType<typeof summarize> } {
  const r = summarize(conversationsLocal);
  const rowsLocal2: string[] = [];
  const reasonsLocal2: string[] = [];
  let resultLocal2: Veredito["resultado"] = "aprova";
  const withPrevious = conversationsLocal.filter((a) => (a.bracos.find((b) => b.braco === "sombra")?.medida?.entidades_anteriores ?? 0) > 0).length;
  for (const nameLocal3 of ["promessas", "prazos", "intencoes", "retencao"] as const) {
    const m = r[nameLocal3];
    rowsLocal2.push(`${nameLocal3}: ${m === null ? "sem amostra" : `n ${m.n} · Δ ${m.delta.toFixed(3)} · LI ${m.limite_inferior.toFixed(3)} (piso ${c[nameLocal3]})`}`);
    if (m !== null && m.limite_inferior < c[nameLocal3]) {
      resultLocal2 = "reprova";
      reasonsLocal2.push(`${nameLocal3}: limite inferior ${m.limite_inferior.toFixed(3)} abaixo de ${c[nameLocal3]}`);
    }
  }
  const shadows = r.formato.sombra.ok + r.formato.sombra.corrigido + r.formato.sombra.recusado + r.formato.sombra.falhou;
  const rejected = shadows === 0 ? 0 : r.formato.sombra.recusado / shadows;
  rowsLocal2.push(`formato da sombra: ${JSON.stringify(r.formato.sombra)} · recusado ${pct(rejected)}`);
  if (rejected > c.recusadoDaSombra) {
    resultLocal2 = "reprova";
    reasonsLocal2.push(`recusado da sombra ${pct(rejected)} acima de ${pct(c.recusadoDaSombra)}`);
  }
  const absences = [
    ["promessas", r.promessas?.n ?? 0, c.minimos.promessas],
    ["prazos", r.prazos?.n ?? 0, c.minimos.prazos],
    ["intencoes", r.intencoes?.n ?? 0, c.minimos.intencoes],
    ["turnos com resumo anterior", withPrevious, c.minimos.comAnterior],
    ["turnos (pares válidos)", r.pares_validos, c.minimos.turnos],
  ].filter(([, n, min]) => (n as number) < (min as number));
  if (resultLocal2 === "aprova" && absences.length > 0) {
    resultLocal2 = "inconclusivo";
    reasonsLocal2.push(...absences.map(([nameLocal4, n, min]) => `${nameLocal4}: ${n}, o mínimo é ${min}`));
  }
  rowsLocal2.push("NÃO medido offline (sem juiz): fatos perdidos, contradições, intenções divergentes, próxima ação e nada_a_declarar");
  return { modelo: conversationsLocal[0]?.atual.modelo ?? "(vazio)", resultado: resultLocal2, linhas: rowsLocal2, motivos: reasonsLocal2, resumo: r };
}




export interface Preco {
  entrada: number;
  saida: number;
  leitura: number;
  gravacao: number;
}


export function idNaOpenRouter(provider: string, modelLocal2: string): string {
  if (provider === "openrouter") return modelLocal2;
  const withoutVersionWithHyphen = provider === "anthropic" ? modelLocal2.replace(/-(\d+)-(\d+)$/, "-$1.$2") : modelLocal2;
  return `${provider}/${withoutVersionWithHyphen}`;
}





export function precoDaOpenRouter(catalog: unknown, id: string): Preco {
  const dataLocal = (catalog as { data?: Array<{ id: string; pricing?: Record<string, unknown> }> }).data ?? [];
  const p = dataLocal.find((m) => m.id === id)?.pricing;
  if (p === undefined) throw new Error(`a OpenRouter não publica preço para ${id}`);
  const n = (k: string) => {
    const v = Number(p[k]);
    return Number.isFinite(v) ? v : null;
  };
  const inputLocal2 = n("prompt");
  const outputLocal = n("completion");
  if (inputLocal2 === null || outputLocal === null) throw new Error(`preço incompleto para ${id}`);
  return {
    entrada: inputLocal2,
    saida: outputLocal,
    leitura: n("input_cache_read") ?? inputLocal2,
    gravacao: n("input_cache_write_1h") ?? n("input_cache_write") ?? inputLocal2,
  };
}


export function tokensDoUso(usage: unknown): Tokens {
  const u = (usage ?? {}) as Record<string, unknown>;
  const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const field = (v: unknown, k: string) => (v !== null && typeof v === "object" ? number((v as Record<string, unknown>)[k]) : 0);
  const inputLocal3 = typeof u.inputTokens === "number" ? u.inputTokens : field(u.inputTokens, "total");
  const lidos = typeof u.inputTokens === "number" ? number(u.cachedInputTokens) : field(u.inputTokens, "cacheRead");
  const stored = typeof u.inputTokens === "number" ? 0 : field(u.inputTokens, "cacheWrite");
  const outputLocal2 = typeof u.outputTokens === "number" ? u.outputTokens : field(u.outputTokens, "total");
  return { entrada: inputLocal3, lidos: Math.min(lidos, inputLocal3), gravados: Math.min(stored, inputLocal3 - Math.min(lidos, inputLocal3)), saida: outputLocal2 };
}

export function custoDosTokens(t: Tokens, p: Preco): number {
  const full = t.entrada - t.lidos - t.gravados;
  return full * p.entrada + t.lidos * p.leitura + t.gravados * p.gravacao + t.saida * p.saida;
}


export interface ChamadaPrevista {
  prefixo: number;
  chavePrefixo: string;
  resto: number;
  saida: number;
}





export function custoDoLote(calls: readonly ChamadaPrevista[], p: Preco, cache: boolean, factor = 1): number {
  const seen = new Set<string>();
  let usd = 0;
  for (const c of calls) {
    const prefix = c.prefixo * factor;
    const rest = c.resto * factor;
    if (!cache || c.prefixo === 0) usd += (prefix + rest) * p.entrada;
    else if (seen.has(c.chavePrefixo)) usd += prefix * p.leitura + rest * p.entrada;
    else {
      seen.add(c.chavePrefixo);
      usd += prefix * p.gravacao + rest * p.entrada;
    }
    usd += c.saida * p.saida;
  }
  return usd;
}


export const MEDIDO = {




  sistemaDoMotor: 21_600 - 14_056 - 1_500 - 800,

  fatorClaude: 28_700 / 21_600,

  passosPorTurno: 2,

  saidaPorPasso: 130,

  crescimentoPorPasso: 300,

  saidaDoFechamento: 363,

  promessaSemantica: { entrada: 3_143, saida: 22 },

  correcaoDaSombra: 0.05,

  segundosPorTurno: 28,
  segundosPorFechamento: 16,
  segundosPorJuiz: 6,
  saidaDoJuiz: 5,
};

export function pct(x: number | null): string {
  return x === null ? "—" : `${(x * 100).toFixed(1)}%`;
}
