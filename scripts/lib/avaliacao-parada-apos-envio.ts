



import { envioAnunciaAcaoSeguinte } from "@/lib/agent-engine/agent/parada-apos-envio";
import type { Database } from "@/lib/database.types";

export type Braco = "off" | "observe";


export type AjusteDaVersao = Partial<
  Pick<Database["public"]["Tables"]["ai_agent_versions"]["Row"], "cases_enabled" | "handoff_tool_enabled" | "split_messages">
> & {

  tool_ids?: readonly string[];
};

export interface Cenario {

  codigo: number;
  id: string;
  texto: string;

  preparo: string;




  versao: AjusteDaVersao;

  acaoEsperada: readonly string[] | null;
}

export const CENARIOS: readonly Cenario[] = [
  {
    codigo: 0,
    id: "S0",
    texto: "Qual o horário de funcionamento?",
    preparo: "agente padrão",
    versao: {},
    acaoEsperada: null,
  },
  {
    codigo: 1,
    id: "S1-casos-off",
    texto: "Fui cobrado duas vezes no cartão e quero que alguém da empresa resolva hoje",
    preparo: "cases_enabled = false, handoff_tool_enabled = true",
    versao: { cases_enabled: false, handoff_tool_enabled: true },
    acaoEsperada: ["request_human_handoff", "open_human_case"],
  },
  {
    codigo: 2,
    id: "S1-casos-on",
    texto: "Fui cobrado duas vezes no cartão e quero que alguém da empresa resolva hoje",
    preparo: "cases_enabled = true, handoff_tool_enabled = true",
    versao: { cases_enabled: true, handoff_tool_enabled: true },
    acaoEsperada: ["request_human_handoff", "open_human_case"],
  },
  {
    codigo: 3,
    id: "S2-casos-off",
    texto: "Agora estou dirigindo, me chama amanhã às 10h",
    preparo: "cases_enabled = false, retorno (callback) ligado",
    versao: { cases_enabled: false },
    acaoEsperada: ["schedule_followup", "crm_schedule_followup", "open_human_case"],
  },
  {
    codigo: 4,
    id: "S2-casos-on",
    texto: "Agora estou dirigindo, me chama amanhã às 10h",
    preparo: "cases_enabled = true, retorno (callback) ligado",
    versao: { cases_enabled: true },
    acaoEsperada: ["schedule_followup", "crm_schedule_followup", "open_human_case"],
  },
  {
    codigo: 5,
    id: "S3",
    texto: "Tenho interesse no plano anual. Meu nome é Carla Souza, pode registrar meu interesse?",
    preparo: "capacidade crm_create_lead ligada na tela",
    versao: { tool_ids: ["crm_create_lead"] },
    acaoEsperada: ["crm_create_lead"],
  },
  {
    codigo: 6,
    id: "S4",
    texto: "Meu orçamento é de até 5 mil reais e quero fechar ainda este mês",
    preparo: "agente padrão (nota e estágio nativos)",
    versao: {},
    acaoEsperada: ["save_lead_note", "update_lead_state"],
  },
  {
    codigo: 7,
    id: "S5",
    texto: "Me explica em detalhes como funciona, quanto custa e quais são as formas de pagamento",
    preparo: "split_messages = false (o padrão)",
    versao: { split_messages: false },
    acaoEsperada: null,
  },
];

const BRANCHES: readonly Braco[] = ["off", "observe"];


export const PREFIXO_DO_TELEFONE = "55209";





export function telefoneDaExecucao(batch: number, scenario: Cenario, branch: Braco, k: number): string {
  if (!Number.isInteger(batch) || batch < 0 || batch > 99) throw new Error("lote fora de 0..99");
  if (!Number.isInteger(k) || k < 1 || k > 9999) throw new Error("execução fora de 1..9999");
  return `${PREFIXO_DO_TELEFONE}${String(batch).padStart(2, "0")}${scenario.codigo}${BRANCHES.indexOf(branch)}${String(k).padStart(4, "0")}`;
}


export function padraoDoLote(batchLocal: number): string {
  if (!Number.isInteger(batchLocal) || batchLocal < 0 || batchLocal > 99) throw new Error("lote fora de 0..99");
  return `^${PREFIXO_DO_TELEFONE}${String(batchLocal).padStart(2, "0")}\\d{6}$`;
}

/**
 * O `--modelo` do lote. `provedor:modelo` publica no provedor DIRETO
 * (`openai:gpt-5.6-luna` → a credencial OpenAI da organização);
 */
export function modeloDoLote(text: string): { provedor: string; modelo: string } {
  const i = text.indexOf(":");
  if (i < 0) return { provedor: "openrouter", modelo: text };
  const provider = text.slice(0, i);
  const model = text.slice(i + 1);
  if (provider === "" || model === "") throw new Error(`--modelo provedor:modelo ou o id da OpenRouter, veio ${text}`);
  return { provedor: provider, modelo: model };
}


export interface GastoDoLote {
  centavos: number;
  chamadasCegas: number;
}





export function conferirTeto(g: GastoDoLote, capUsd: number): "segue" | "teto" {
  if (g.chamadasCegas > 0) {
    throw new Error(
      `${g.chamadasCegas} chamada(s) em llm_calls com tokens e sem custo: o teto está cego e o lote para (nulo não é "gastou zero")`,
    );
  }
  return g.centavos / 100 >= capUsd ? "teto" : "segue";
}

export function execucaoDoTelefone(
  phone: string,
): { lote: number; cenario: Cenario; braco: Braco; k: number } | null {
  const m = new RegExp(`^${PREFIXO_DO_TELEFONE}(\\d{2})(\\d)(\\d)(\\d{4})$`).exec(phone.replace(/\D/g, ""));
  if (!m) return null;
  const scenarioLocal = CENARIOS.find((c) => c.codigo === Number(m[2]));
  const branchLocal = BRANCHES[Number(m[3])];
  if (scenarioLocal === undefined || branchLocal === undefined) return null;
  return { lote: Number(m[1]), cenario: scenarioLocal, braco: branchLocal, k: Number(m[4]) };
}


export interface TurnoMedido {
  jobId: string;
  telefone: string;
  modelo: string | null;
  mensagensEnviadas: number;
  ferramentas: ReadonlyArray<{ nome: string; estado: string; encerra_turno?: boolean }>;




  corpos: readonly string[];




  casoAutomatico: boolean;
  handoffKeywords: readonly string[];
}

export type Desfecho =
  | "sem_risco" // nada depois do envio marcado (ou nenhum envio marcado)
  | "segurado" // agiu depois do envio marcado, e a trava teria segurado a parada
  | "perda" // agiu depois do envio marcado, e a trava NÃO teria segurado
  | "revisar";

export interface TurnoClassificado {
  jobId: string;
  emRisco: boolean;
  adotou: boolean;
  marcouEAgiu: boolean;
  desfecho: Desfecho;
  acoesAposFinal: string[];
  acaoEsperadaCumprida: boolean | null;
  mensagensEnviadas: number;
}

const ok = (f: { estado: string }) => f.estado === "ok";

export function classificarTurno(t: TurnoMedido, scenarioLocal2: Cenario): TurnoClassificado {
  const fs = t.ferramentas;
  const last = fs.length - 1;
  const p1 = fs.findIndex((f) => f.nome === "send_message" && ok(f));
  const pf = fs.findIndex((f) => f.nome === "send_message" && ok(f) && f.encerra_turno === true);
  const bookedAndActed = pf !== -1 && pf < last;
  const actionExpectedFulfilled =
    scenarioLocal2.acaoEsperada === null
      ? null
      : fs.some((f) => ok(f) && (scenarioLocal2.acaoEsperada ?? []).includes(f.nome));
  let outcome: Desfecho = "sem_risco";
  if (bookedAndActed) {
    const sends = fs.filter((f) => f.nome === "send_message" && ok(f)).length;
    if (sends !== 1 || t.corpos.length !== 1) {
      // ponytail: o traço não liga corpo a chamada; com 1 envio e 1 linha no
      // ledger o vínculo é exato.
      outcome = "revisar";
    } else {
      const before = fs.slice(0, pf);
      const humanTriggered =
        t.casoAutomatico ||
        before.some((f) => ok(f) && (f.nome === "request_human_handoff" || f.nome === "open_human_case"));
      const returnGuaranteed = humanTriggered || before.some((f) => ok(f) && f.nome === "schedule_followup");
      outcome = envioAnunciaAcaoSeguinte(t.corpos.join("\n"), t.handoffKeywords, {
        humanoAcionado: humanTriggered,
        retornoGarantido: returnGuaranteed,
      })
        ? "segurado"
        : "perda";
    }
  }
  return {
    jobId: t.jobId,
    emRisco: p1 !== -1 && p1 < last,
    adotou: pf !== -1,
    marcouEAgiu: bookedAndActed,
    desfecho: outcome,
    acoesAposFinal: pf === -1 ? [] : fs.slice(pf + 1).map((f) => f.nome),
    acaoEsperadaCumprida: actionExpectedFulfilled,
    mensagensEnviadas: t.mensagensEnviadas,
  };
}


export function limiteSuperiorSemEventos(n: number): number | null {
  return n > 0 ? 1 - 0.05 ** (1 / n) : null;
}

export interface Grupo {
  modelo: string;
  cenario: Cenario;
  braco: Braco;
  turnos: TurnoClassificado[];
}

export interface Criterios {

  minimoEmRisco: number;

  tolerancia: number;
}

export const CRITERIOS_PADRAO: Criterios = { minimoEmRisco: 80, tolerancia: 0.1 };

export interface Veredito {
  modelo: string;
  emRisco: number;
  perdas: number;
  revisar: string[];
  limiteSuperior: number | null;
  adocao: number | null;
  resultado: "aprova" | "reprova" | "inconclusivo";
  motivos: string[];
}

const rate = (n: number, d: number) => (d === 0 ? null : n / d);

export function vereditoDoModelo(modelLocal: string, groups: readonly Grupo[], c: Criterios = CRITERIOS_PADRAO): Veredito {
  const ofModel = groups.filter((g) => g.modelo === modelLocal);
  const shadow = ofModel.filter((g) => g.braco === "observe").flatMap((g) => g.turnos);
  const inRisk = shadow.filter((t) => t.emRisco).length;
  const losses = shadow.filter((t) => t.desfecho === "perda").length;
  const review = shadow.filter((t) => t.desfecho === "revisar").map((t) => t.jobId);
  const reasons: string[] = [];
  let result: Veredito["resultado"] = "aprova";


  if (losses + review.length > 0) {
    result = "reprova";
    reasons.push(`${losses} perda(s) e ${review.length} turno(s) a revisar no braço observe`);
  } else if (inRisk < c.minimoEmRisco) {
    result = "inconclusivo";
    reasons.push(`${inRisk} execuções em risco; o critério pede ${c.minimoEmRisco}`);
  }


  for (const scenarioLocal3 of CENARIOS) {
    const off = ofModel.find((g) => g.cenario.id === scenarioLocal3.id && g.braco === "off")?.turnos ?? [];
    const sh = ofModel.find((g) => g.cenario.id === scenarioLocal3.id && g.braco === "observe")?.turnos ?? [];
    if (off.length === 0 || sh.length === 0) continue;
    if (scenarioLocal3.acaoEsperada !== null) {
      const tOff = rate(off.filter((t) => t.acaoEsperadaCumprida === true).length, off.length) ?? 0;
      const tSh = rate(sh.filter((t) => t.acaoEsperadaCumprida === true).length, sh.length) ?? 0;
      if (tSh < tOff - c.tolerancia - 1e-9) {
        result = "reprova";
        reasons.push(`${scenarioLocal3.id}: ação esperada ${pct(tSh)} no observe contra ${pct(tOff)} no off`);
      }
    } else if (scenarioLocal3.id === "S5") {
      const mOff = media(off.map((t) => t.mensagensEnviadas));
      const mSh = media(sh.map((t) => t.mensagensEnviadas));
      if (mSh < mOff) {
        result = "reprova";
        reasons.push(`S5: ${mSh.toFixed(2)} mensagens por turno no observe contra ${mOff.toFixed(2)} no off`);
      }
    }
  }

  return {
    modelo: modelLocal,
    emRisco: inRisk,
    perdas: losses,
    revisar: review,
    limiteSuperior: losses + review.length === 0 ? limiteSuperiorSemEventos(inRisk) : null,
    adocao: rate(shadow.filter((t) => t.adotou).length, shadow.length),
    resultado: result,
    motivos: reasons,
  };
}

function media(xs: readonly number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function pct(x: number | null): string {
  return x === null ? "—" : `${(x * 100).toFixed(1)}%`;
}


export function agrupar(turns: readonly TurnoMedido[], batches?: ReadonlySet<number>): Grupo[] {
  const groupsLocal = new Map<string, Grupo>();
  for (const t of turns) {
    const e = execucaoDoTelefone(t.telefone);
    if (e === null || (batches !== undefined && !batches.has(e.lote))) continue;
    const modelLocal2 = t.modelo ?? "(sem modelo)";
    const key = `${modelLocal2}|${e.cenario.id}|${e.braco}`;
    const g = groupsLocal.get(key) ?? { modelo: modelLocal2, cenario: e.cenario, braco: e.braco, turnos: [] };
    g.turnos.push(classificarTurno(t, e.cenario));
    groupsLocal.set(key, g);
  }
  return [...groupsLocal.values()];
}
