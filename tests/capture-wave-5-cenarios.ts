
import pg from "pg";

import { CREDS, carimbar } from "./qa-helpers";
import { resolveBand, type ScoreBand } from "@/lib/kanban/score-band";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const envVars = carregarEnvLocal();
const pool = new pg.Pool({ connectionString: envVars.SUPABASE_DB_URL });
const ORG = CREDS.org_id as string;

type State = "PASS" | "FALHA" | "BLOQUEADO";
const results: { n: string; nome: string; estado: State; detalhe: string }[] = [];
function record(n: string, name: string, ok: boolean, detail: string, state?: State): void {
  const e: State = state ?? (ok ? "PASS" : "FALHA");
  results.push({ n, nome: name, estado: e, detalhe: detail });
  console.info(`${e.padEnd(9)} [${n}] ${name} — ${detail}`);
}

interface Case {
  n: string;
  nome: string;

  recusar: boolean;
  campos: Record<string, unknown>;
}

const ANCORA = "11111111-1111-1111-1111-111111111111";
const LASTRO = {
  factors: [{ pontos: 20, frase: "Cliente confirmou o orçamento", ancora: { kind: "activity", id: ANCORA } }],
};

const CASES: Case[] = [
  {
    n: "C16.a",
    nome: "score COM razão e lastro é aceito",
    recusar: false,
    campos: { ai_probability: 72, ai_probability_reason: "dois compromissos e nenhuma objeção aberta", ai_probability_evidence: LASTRO },
  },
  {
    n: "C16.b",
    nome: "score SEM razão é recusado",
    recusar: true,
    campos: { ai_probability: 72, ai_probability_reason: null, ai_probability_evidence: LASTRO },
  },
  {
    n: "C16.c",
    nome: "razão só com espaços é recusada — string vazia não é razão",
    recusar: true,
    campos: { ai_probability: 72, ai_probability_reason: "   ", ai_probability_evidence: LASTRO },
  },
  {
    n: "C16.d",
    nome: "razão sem lastro nenhum é recusada — razão sem referência é adjetivo",
    recusar: true,
    campos: { ai_probability: 72, ai_probability_reason: "parece quente", ai_probability_evidence: {} },
  },
  {
    n: "C16.e",
    nome: "ARRAY VAZIO é recusado — lastro nenhum com cara de lastro",
    recusar: true,
    campos: { ai_probability: 72, ai_probability_reason: "parece quente", ai_probability_evidence: { activity_ids: [] } },
  },
  {
    n: "C16.f",
    nome: "AUSÊNCIA de score é livre — sinal insuficiente é estado legítimo",
    recusar: false,
    campos: { ai_probability: null, ai_probability_reason: null, ai_probability_evidence: {} },
  },
  {
    n: "C16.k",
    nome: "evidência na chave que a tela LÊ, com âncora dentro, é ACEITA",
    recusar: false,
    campos: {
      ai_probability: 72,
      ai_probability_reason: "lastro na chave que o board consome",
      ai_probability_evidence: {
        factors: [{ pontos: 20, frase: "Cliente confirmou o orçamento", ancora: { kind: "activity", id: "11111111-1111-1111-1111-111111111111" } }],
      },
    },
  },
  {
    n: "C16.g",
    nome: "score fora de 0-100 é recusado",
    recusar: true,
    campos: { ai_probability: 101, ai_probability_reason: "acima do teto", ai_probability_evidence: LASTRO },
  },
  {
    n: "C16.h",
    nome: "faixa fora do vocabulário é recusada",
    recusar: true,
    campos: { ai_probability: 72, ai_probability_reason: "ok", ai_probability_evidence: LASTRO, ai_probability_band: "morninho" },
  },
];


async function writeScore(
  client: pg.PoolClient,
  leadId: string,
  fields: Record<string, unknown>,
): Promise<void> {
  const base: Record<string, unknown> = { lead_id: leadId, organization_id: ORG, ...fields };
  const keys = Object.keys(base);
  const values = keys.map((k) => {
    const v = base[k];
    return v !== null && typeof v === "object" ? JSON.stringify(v) : v;
  });
  const params = keys.map((_, i) => `$${i + 1}`).join(", ");
  const sets = keys
    .filter((k) => k !== "lead_id")
    .map((k) => `${k} = excluded.${k}`)
    .join(", ");
  await client.query(
    `insert into crm_lead_scores (${keys.join(", ")}) values (${params})
       on conflict (lead_id) do update set ${sets}`,
    values,
  );
}

const VIOLATION_OF_CHECK = "23514";

async function lockOfTriplice(): Promise<boolean> {
  const { rowCount } = await pool.query(
    `select 1 from pg_constraint
      where conrelid = 'public.crm_lead_scores'::regclass and contype = 'c'
        and pg_get_constraintdef(oid) like '%factors%'`,
  );
  return (rowCount ?? 0) > 0;
}

async function tableTruth(): Promise<void> {
  const { rows } = await pool.query<{ id: string }>(
    `select id from crm_leads where organization_id = $1 and status = 'open' order by id limit 1`,
    [ORG],
  );
  const leadId = rows[0]?.id;
  if (!leadId) throw new Error("nenhum lead aberto na org — a tabela-verdade não se monta");

  const hasTriplice = await lockOfTriplice();
  const CASES_TRIPLICE: Case[] = [
    {
      n: "C16.l",
      nome: "âncora fora de factors é recusada — a tela não leria esse lastro",
      recusar: true,
      campos: {
        ai_probability: 72,
        ai_probability_reason: "lastro que o banco via e a tela não",
        ai_probability_evidence: { activity_ids: [ANCORA] },
      },
    },
    {
      n: "C16.m",
      nome: "factor SEM âncora é recusado — frase legível e IRRASTREÁVEL",
      recusar: true,
      campos: {
        ai_probability: 72,
        ai_probability_reason: "frase bonita sem destino",
        ai_probability_evidence: { factors: [{ pontos: 10, frase: "parece animado" }] },
      },
    },
  ];

  const client = await pool.connect();
  try {


    await client.query("begin");
    if (!hasTriplice) {
      for (const c of CASES_TRIPLICE) {
        record(c.n, c.nome, false, "a trava da tríplice ainda não entrou no banco", "BLOQUEADO");
      }
    }
    for (const caseValue of hasTriplice ? [...CASES, ...CASES_TRIPLICE] : CASES) {
      await client.query("savepoint c");
      let error: { code?: string; message?: string } | null = null;
      try {
        await writeScore(client, leadId, caseValue.campos);
      } catch (e) {
        error = e as { code?: string; message?: string };
        await client.query("rollback to savepoint c");
      }
      const refused = error !== null;
      const byCheck = error?.code === VIOLATION_OF_CHECK;
      const constraint = (error?.message ?? "").match(/"([a-z_]+)"/)?.[1] ?? "-";

      let returned: string | null = null;
      let readOfReturns = false;
      if (!caseValue.recusar && !refused && caseValue.campos.ai_probability !== null) {
        readOfReturns = true;
        const { rows: read } = await client.query<{ p: string | null; r: string | null }>(
          `select ai_probability::text as p, ai_probability_reason as r
             from crm_lead_scores where lead_id = $1`,
          [leadId],
        );
        const expected = Number(caseValue.campos.ai_probability);
        const obtained = read[0] ? Number(read[0].p) : null;
        if (obtained !== expected) {
          returned = `escreveu ${expected} e leu de volta ${obtained ?? "(nenhuma linha)"} — a escrita não pousou onde devia`;
        }
      }

      record(
        caseValue.n,
        caseValue.nome,
        caseValue.recusar ? byCheck : !refused && returned === null,
        caseValue.recusar
          ? byCheck
            ? `recusado por ${constraint} (${error?.code})`
            : refused
              ? `recusado por ${error?.code} (${constraint}) — NÃO é violação de CHECK: o caso está mal montado`
              : "ACEITO — a lei não está no banco, está só no comentário da migration"
          : refused
            ? `RECUSADO indevidamente: ${error?.code} ${constraint}`
            : (returned ?? (readOfReturns ? "aceito, e o valor voltou na leitura" : "aceito (sem score para reler)")),
      );
    }
  } finally {
    await client.query("rollback").catch(() => null);
    client.release();
  }
}


async function coerenciaRangeScore(): Promise<void> {
  const there = await pool.query<{ nome: string; def: string }>(
    `select conname as nome, pg_get_constraintdef(oid) as def
       from pg_constraint
      where conrelid = 'public.crm_lead_scores'::regclass and contype = 'c'
        and pg_get_constraintdef(oid) like '%ai_probability_band%'
        and pg_get_constraintdef(oid) like '%ai_probability %'`,
  );
  if (there.rowCount === 0) {
    record(
      "C16.i",
      "COERÊNCIA faixa × score: o banco recusa faixa que o score não sustenta",
      false,
      "nenhuma constraint em crm_lead_scores confronta ai_probability_band com ai_probability — a trava do §7.36 ainda não entrou",
      "BLOQUEADO",
    );
    return;
  }
  console.info(`[coerência] trava encontrada: ${there.rows[0]!.nome}`);

  const { rows } = await pool.query<{ id: string }>(
    `select id from crm_leads where organization_id = $1 and status = 'open' order by id limit 1`,
    [ORG],
  );
  const leadId = rows[0]!.id;
  const client = await pool.connect();
  const accepted: Record<string, number[]> = { frio: [], morno: [], quente: [] };
  try {
    await client.query("begin");
    for (const banda of ORDER) {
      for (let score = 0; score <= 100; score++) {
        await client.query("savepoint c");
        try {
          await writeScore(client, leadId, {
            ai_probability: score,
            ai_probability_reason: "varredura de coerência",
            ai_probability_evidence: LASTRO,
            ai_probability_band: banda,
          });
          accepted[banda]!.push(score);
        } catch {
          await client.query("rollback to savepoint c");
        }
      }
    }
  } finally {
    await client.query("rollback").catch(() => null);
    client.release();
  }

  const contiguo = (xs: number[]) => xs.length > 0 && xs[xs.length - 1]! - xs[0]! === xs.length - 1;
  const interval = (xs: number[]) => (xs.length === 0 ? "(nenhum)" : `${xs[0]}..${xs[xs.length - 1]}`);
  const contem = (xs: number[], v: number) => xs.includes(v);

  const problems: string[] = [];
  for (const b of ORDER) {
    if (!contiguo(accepted[b]!)) problems.push(`"${b}" aceita um conjunto NÃO contíguo: ${accepted[b]!.join(",")}`);
  }

  for (const [b, v] of [["frio", 20], ["morno", 50], ["quente", 85]] as [ScoreBand, number][]) {
    if (!contem(accepted[b]!, v)) problems.push(`"${b}" recusa ${v}, que é o miolo da própria faixa`);
  }

  for (const [b, v] of [["frio", 72], ["frio", 74], ["quente", 36], ["quente", 39]] as [ScoreBand, number][]) {
    if (contem(accepted[b]!, v)) problems.push(`"${b}" com score ${v} passa — é um dos 9 casos da caminhada`);
  }

  record(
    "C16.i",
    "COERÊNCIA faixa × score: intervalo contíguo, miolo aceito, zona dos 9 recusada",
    problems.length === 0,
    `intervalos aceitos — frio ${interval(accepted.frio!)} · morno ${interval(accepted.morno!)} · ` +
      `quente ${interval(accepted.quente!)}` +
      (problems.length ? ` | PROBLEMAS: ${problems.join(" · ")}` : ""),
  );
}


async function walkAgainstLock(): Promise<void> {
  const { rows } = await pool.query<{ id: string }>(
    `select id from crm_leads where organization_id = $1 and status = 'open' order by id limit 1`,
    [ORG],
  );
  const leadId = rows[0]!.id;
  const client = await pool.connect();
  const rejeitados: Violation[] = [];
  try {
    await client.query("begin");
    for (const previous of ORDER) {
      for (let score = 0; score <= 100; score++) {
        const range = resolveBand(score, previous);
        await client.query("savepoint c");
        try {
          await writeScore(client, leadId, {
            ai_probability: score,
            ai_probability_reason: "saída da função de produção",
            ai_probability_evidence: LASTRO,
            ai_probability_band: range,
          });
        } catch (e) {
          await client.query("rollback to savepoint c");
          if ((e as { code?: string }).code === VIOLATION_OF_CHECK) {
            rejeitados.push({ anterior: previous, score, obtido: range, esperado: rangeCrua(score) });
          } else {
            throw e;
          }
        }
      }
    }
  } finally {
    await client.query("rollback").catch(() => null);
    client.release();
  }

  record(
    "C16.j",
    "a faixa que a função PRODUZ é aceita pelo banco — worker não trava",
    rejeitados.length === 0,
    rejeitados.length === 0
      ? "303 estados percorridos, todos gravaram — caminhada e trava concordam"
      : `${rejeitados.length}/303 rejeitados com 23514: ${comprimir(rejeitados)} — ` +
        `o worker do score PARA DE GRAVAR nesses estados`,
  );
}

const ORDER: ScoreBand[] = ["frio", "morno", "quente"];

interface Violation {
  anterior: ScoreBand;
  score: number;
  obtido: ScoreBand;
  esperado: ScoreBand;
}

function comprimir(vs: Violation[]): string {
  const groups: string[] = [];
  let current: { v: Violation; de: number; ate: number } | null = null;
  const close = () => {
    if (!current) return;
    const { v, de: ofValue, ate: until } = current;
    const range = ofValue === until ? `${ofValue}` : `${ofValue}-${until}`;
    groups.push(`vindo de "${v.anterior}", score ${range} exibe "${v.obtido}" (esperado "${v.esperado}")`);
    current = null;
  };
  for (const v of vs) {
    if (
      current &&
      current.v.anterior === v.anterior &&
      current.v.obtido === v.obtido &&
      current.v.esperado === v.esperado &&
      v.score === current.ate + 1
    ) {
      current.ate = v.score;
      continue;
    }
    close();
    current = { v, de: v.score, ate: v.score };
  }
  close();
  return groups.join(" · ");
}

const ANCHORS_OF_RULE: {
  score: number;
  anterior: ScoreBand | null;
  esperado: ScoreBand;
  porque: string;
}[] = [
    { score: 72, anterior: null, esperado: "quente", porque: "sem memória, vale a régua crua" },
    { score: 50, anterior: null, esperado: "morno", porque: "sem memória, vale a régua crua" },
    { score: 10, anterior: null, esperado: "frio", porque: "sem memória, vale a régua crua" },
    { score: 45, anterior: "frio", esperado: "morno", porque: "primeiro valor que CONFIRMA a subida (40+5)" },
    { score: 44, anterior: "frio", esperado: "frio", porque: "último que NÃO confirma — a zona morta segura" },
    { score: 75, anterior: "morno", esperado: "quente", porque: "primeiro valor que CONFIRMA a subida (70+5)" },
    { score: 74, anterior: "morno", esperado: "morno", porque: "último que NÃO confirma" },
    { score: 65, anterior: "quente", esperado: "morno", porque: "primeiro valor que CONFIRMA a descida (70-5)" },
    { score: 66, anterior: "quente", esperado: "quente", porque: "último que NÃO confirma" },
    { score: 35, anterior: "morno", esperado: "frio", porque: "primeiro valor que CONFIRMA a descida (40-5)" },
    { score: 36, anterior: "morno", esperado: "morno", porque: "último que NÃO confirma" },
    { score: 50, anterior: "morno", esperado: "morno", porque: "no meio da faixa nada se mexe" },
    { score: 80, anterior: "frio", esperado: "quente", porque: "salto real atravessa duas faixas de uma vez" },
    { score: 20, anterior: "quente", esperado: "frio", porque: "tombo real atravessa duas faixas de uma vez" },
];

function byDegrau(score: number, previous: ScoreBand): ScoreBand {
  let b = previous;
  for (let i = 0; i < ORDER.length; i++) {
    let n = b;
    if (b === "frio" && score >= 45) n = "morno";
    else if (b === "morno" && score >= 75) n = "quente";
    else if (b === "quente" && score <= 65) n = "morno";
    else if (b === "morno" && score <= 35) n = "frio";
    if (n === b) break;
    b = n;
  }
  return b;
}

function rangeCrua(score: number): ScoreBand {
  if (score >= 70) return "quente";
  if (score >= 40) return "morno";
  return "frio";
}

function histerese(): void {

  for (const [name, series] of [
    ["limiar morno (40)", [38, 42, 39, 41, 38, 43, 40, 37]],
    ["limiar quente (70)", [68, 72, 69, 71, 68, 73, 70, 67]],
  ] as [string, number[]][]) {
    let banda: ScoreBand | null = null;
    const exchanges: string[] = [];
    for (const s of series) {
      const newValue = resolveBand(s, banda);
      if (banda !== null && newValue !== banda) exchanges.push(`${s}:${banda}→${newValue}`);
      banda = newValue;
    }
    record(
      `H.${name.includes("morno") ? "a" : "b"}`,
      `ANTI-PISCA no ${name}: série oscilante muda a faixa no máximo uma vez`,
      exchanges.length <= 1,
      exchanges.length === 0
        ? `nenhuma troca em ${series.length} recálculos — o card fica quieto`
        : `${exchanges.length} troca(s): ${exchanges.join(", ")}`,
    );
  }

  const violatesP2: Violation[] = [];
  const violatesP3: Violation[] = [];
  for (const previous of ORDER) {
    for (let score = 0; score <= 100; score++) {
      const displayed = resolveBand(score, previous);
      const crua = rangeCrua(score);
      if (Math.abs(ORDER.indexOf(displayed) - ORDER.indexOf(crua)) >= 2) {
        violatesP2.push({ anterior: previous, score, obtido: displayed, esperado: crua });
      }
      const degrau = byDegrau(score, previous);
      if (displayed !== degrau) {
        violatesP3.push({ anterior: previous, score, obtido: displayed, esperado: degrau });
      }
    }
  }

  record(
    "H.c",
    "NÃO-MENTIRA em TODO o domínio: 303 casos, faixa nunca a duas da régua crua",
    violatesP2.length === 0,
    violatesP2.length === 0
      ? "0..100 × 3 faixas anteriores — nenhum caso passou de um degrau de atraso"
      : `${violatesP2.length}/303 casos: ${comprimir(violatesP2)}`,
  );
  record(
    "H.d",
    "a função concorda com a régua escrita no módulo — em TODO o domínio",
    violatesP3.length === 0,
    violatesP3.length === 0
      ? "0..100 × 3 faixas anteriores — função e régua escrita coincidem"
      : `${violatesP3.length}/303 casos: ${comprimir(violatesP3)}`,
  );

  const broken = ANCHORS_OF_RULE.filter((a) => resolveBand(a.score, a.anterior) !== a.esperado).map(
    (a) =>
      `${a.score} de "${a.anterior ?? "(sem memória)"}" deu "${resolveBand(a.score, a.anterior)}", esperado "${a.esperado}" (${a.porque})`,
  );
  record(
    "H.e",
    "ÂNCORAS: o que já funciona continua funcionando depois do conserto",
    broken.length === 0,
    broken.length === 0
      ? `${ANCHORS_OF_RULE.length} bordas fixadas à mão, todas de pé`
      : `${broken.length}/${ANCHORS_OF_RULE.length} quebrada(s): ${broken.join(" · ")}`,
  );
}


function autoTestOfFence(): void {
  const ingenua = (score: number, previousLocal: ScoreBand | null): ScoreBand => rangeCrua(score);

  const violatesP2 = ORDER.flatMap((previous) =>
    Array.from({ length: 101 }, (_, score) => score).filter(
      (score) =>
        Math.abs(ORDER.indexOf(ingenua(score, previous)) - ORDER.indexOf(rangeCrua(score))) >= 2,
    ),
  ).length;

  let banda: ScoreBand | null = null;
  let exchanges = 0;
  for (const s of [68, 72, 69, 71, 68, 73, 70, 67]) {
    const newValue = ingenua(s, banda);
    if (banda !== null && newValue !== banda) exchanges++;
    banda = newValue;
  }

  const anchorsBroken = ANCHORS_OF_RULE.filter(
    (a) => ingenua(a.score, a.anterior) !== a.esperado,
  ).length;

  console.info("\n=== AUTO-TESTE: a cerca reprova o conserto que mata a histerese? ===");
  console.info(`  a régua crua zera a NÃO-MENTIRA (H.c): ${violatesP2} violações`);
  console.info(`  ...e o ANTI-PISCA a reprova: ${exchanges} trocas na série oscilante (limite 1)`);
  console.info(`  ...e as ÂNCORAS a reprovam: ${anchorsBroken}/${ANCHORS_OF_RULE.length} quebradas`);
  const fenceWorks = violatesP2 === 0 && (exchanges > 1 || anchorsBroken > 0);
  console.info(
    fenceWorks
      ? "  ==> CERCA DE PÉ: o atalho passaria na varredura e é barrado pelas outras duas."
      : "  ==> CERCA FURADA: o atalho passaria — a 16.e não distingue conserto de troca de defeito.",
  );
  if (!fenceWorks) process.exitCode = 1;
}


async function main(): Promise<void> {
  carimbar([
    "tests/capture-wave-5-cenarios.ts",
    "supabase/migrations/20260725040000_0074_lead_score_com_evidencia.sql",
    "supabase/migrations/20260725050000_0075_score_sai_do_lead_para_tabela_propria.sql",
    "lib/kanban/score-band.ts",
    "lib/kanban/card-state.ts",
    "components/kanban/KanbanCard.tsx",
  ]);

  if (process.env.SELFCHECK === "1") {
    autoTestOfFence();
    return;
  }

  try {
    await tableTruth();
    await coerenciaRangeScore();
    await walkAgainstLock();
    histerese();
  } finally {
    await pool.end().catch(() => null);
  }

  const pass = results.filter((r) => r.estado === "PASS").length;
  const failure = results.filter((r) => r.estado === "FALHA").length;
  const bloq = results.filter((r) => r.estado === "BLOQUEADO").length;
  console.info(`\n=== WAVE 5: ${pass} verdes · ${failure} vermelhos · ${bloq} bloqueados ===`);
  for (const r of results.filter((x) => x.estado !== "PASS")) {
    console.info(`  ${r.estado} [${r.n}] ${r.nome}: ${r.detalhe}`);
  }
  if (failure > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error("❌ Wave 5 falhou:", err);
  await pool.end().catch(() => null);
  process.exit(1);
});
