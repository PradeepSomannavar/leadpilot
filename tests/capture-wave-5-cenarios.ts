
import pg from "pg";

import { CREDS, carimbar } from "./qa-helpers";
import { resolveBand, type ScoreBand } from "@/lib/kanban/score-band";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const envVars = carregarEnvLocal();
const pool = new pg.Pool({ connectionString: envVars.SUPABASE_DB_URL });
const ORG = CREDS.org_id as string;

type Estado = "PASS" | "FALHA" | "BLOQUEADO";
const resultados: { n: string; nome: string; estado: Estado; detalhe: string }[] = [];
function record(n: string, nome: string, ok: boolean, detalhe: string, estado?: Estado): void {
  const e: Estado = estado ?? (ok ? "PASS" : "FALHA");
  resultados.push({ n, nome, estado: e, detalhe });
  console.info(`${e.padEnd(9)} [${n}] ${nome} — ${detalhe}`);
}

interface Caso {
  n: string;
  nome: string;
  /** `true` = o banco TEM de recusar; `false` = tem de aceitar. */
  recusar: boolean;
  campos: Record<string, unknown>;
}

const ANCORA = "11111111-1111-1111-1111-111111111111";
const LASTRO = {
  factors: [{ pontos: 20, frase: "Cliente confirmou o orçamento", ancora: { kind: "activity", id: ANCORA } }],
};

const CASOS: Caso[] = [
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


async function escreverScore(
  client: pg.PoolClient,
  leadId: string,
  campos: Record<string, unknown>,
): Promise<void> {
  const base: Record<string, unknown> = { lead_id: leadId, organization_id: ORG, ...campos };
  const chaves = Object.keys(base);
  const valores = chaves.map((k) => {
    const v = base[k];
    return v !== null && typeof v === "object" ? JSON.stringify(v) : v;
  });
  const params = chaves.map((_, i) => `$${i + 1}`).join(", ");
  const sets = chaves
    .filter((k) => k !== "lead_id")
    .map((k) => `${k} = excluded.${k}`)
    .join(", ");
  await client.query(
    `insert into crm_lead_scores (${chaves.join(", ")}) values (${params})
       on conflict (lead_id) do update set ${sets}`,
    valores,
  );
}

const VIOLACAO_DE_CHECK = "23514";

async function travaDaTriplice(): Promise<boolean> {
  const { rowCount } = await pool.query(
    `select 1 from pg_constraint
      where conrelid = 'public.crm_lead_scores'::regclass and contype = 'c'
        and pg_get_constraintdef(oid) like '%factors%'`,
  );
  return (rowCount ?? 0) > 0;
}

async function tabelaVerdade(): Promise<void> {
  const { rows } = await pool.query<{ id: string }>(
    `select id from crm_leads where organization_id = $1 and status = 'open' order by id limit 1`,
    [ORG],
  );
  const leadId = rows[0]?.id;
  if (!leadId) throw new Error("nenhum lead aberto na org — a tabela-verdade não se monta");

  const temTriplice = await travaDaTriplice();
  const CASOS_TRIPLICE: Caso[] = [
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
    // Tudo dentro de UMA transação desfeita no fim: a constraint é exercitada de
    // verdade e o banco compartilhado não guarda nada.
    await client.query("begin");
    if (!temTriplice) {
      for (const c of CASOS_TRIPLICE) {
        record(c.n, c.nome, false, "a trava da tríplice ainda não entrou no banco", "BLOQUEADO");
      }
    }
    for (const caso of temTriplice ? [...CASOS, ...CASOS_TRIPLICE] : CASOS) {
      await client.query("savepoint c");
      let erro: { code?: string; message?: string } | null = null;
      try {
        await escreverScore(client, leadId, caso.campos);
      } catch (e) {
        erro = e as { code?: string; message?: string };
        await client.query("rollback to savepoint c");
      }
      const recusou = erro !== null;
      const porCheck = erro?.code === VIOLACAO_DE_CHECK;
      const constraint = (erro?.message ?? "").match(/"([a-z_]+)"/)?.[1] ?? "-";

      let voltou: string | null = null;
      let leuDeVolta = false;
      if (!caso.recusar && !recusou && caso.campos.ai_probability !== null) {
        leuDeVolta = true;
        const { rows: lidas } = await client.query<{ p: string | null; r: string | null }>(
          `select ai_probability::text as p, ai_probability_reason as r
             from crm_lead_scores where lead_id = $1`,
          [leadId],
        );
        const esperado = Number(caso.campos.ai_probability);
        const obtido = lidas[0] ? Number(lidas[0].p) : null;
        if (obtido !== esperado) {
          voltou = `escreveu ${esperado} e leu de volta ${obtido ?? "(nenhuma linha)"} — a escrita não pousou onde devia`;
        }
      }

      record(
        caso.n,
        caso.nome,
        caso.recusar ? porCheck : !recusou && voltou === null,
        caso.recusar
          ? porCheck
            ? `recusado por ${constraint} (${erro?.code})`
            : recusou
              ? `recusado por ${erro?.code} (${constraint}) — NÃO é violação de CHECK: o caso está mal montado`
              : "ACEITO — a lei não está no banco, está só no comentário da migration"
          : recusou
            ? `RECUSADO indevidamente: ${erro?.code} ${constraint}`
            : (voltou ?? (leuDeVolta ? "aceito, e o valor voltou na leitura" : "aceito (sem score para reler)")),
      );
    }
  } finally {
    await client.query("rollback").catch(() => null);
    client.release();
  }
}


async function coerenciaFaixaScore(): Promise<void> {
  const existe = await pool.query<{ nome: string; def: string }>(
    `select conname as nome, pg_get_constraintdef(oid) as def
       from pg_constraint
      where conrelid = 'public.crm_lead_scores'::regclass and contype = 'c'
        and pg_get_constraintdef(oid) like '%ai_probability_band%'
        and pg_get_constraintdef(oid) like '%ai_probability %'`,
  );
  if (existe.rowCount === 0) {
    record(
      "C16.i",
      "COERÊNCIA faixa × score: o banco recusa faixa que o score não sustenta",
      false,
      "nenhuma constraint em crm_lead_scores confronta ai_probability_band com ai_probability — a trava do §7.36 ainda não entrou",
      "BLOQUEADO",
    );
    return;
  }
  console.info(`[coerência] trava encontrada: ${existe.rows[0]!.nome}`);

  const { rows } = await pool.query<{ id: string }>(
    `select id from crm_leads where organization_id = $1 and status = 'open' order by id limit 1`,
    [ORG],
  );
  const leadId = rows[0]!.id;
  const client = await pool.connect();
  const aceitos: Record<string, number[]> = { frio: [], morno: [], quente: [] };
  try {
    await client.query("begin");
    for (const banda of ORDEM) {
      for (let score = 0; score <= 100; score++) {
        await client.query("savepoint c");
        try {
          await escreverScore(client, leadId, {
            ai_probability: score,
            ai_probability_reason: "varredura de coerência",
            ai_probability_evidence: LASTRO,
            ai_probability_band: banda,
          });
          aceitos[banda]!.push(score);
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
  const intervalo = (xs: number[]) => (xs.length === 0 ? "(nenhum)" : `${xs[0]}..${xs[xs.length - 1]}`);
  const contem = (xs: number[], v: number) => xs.includes(v);

  const problemas: string[] = [];
  for (const b of ORDEM) {
    if (!contiguo(aceitos[b]!)) problemas.push(`"${b}" aceita um conjunto NÃO contíguo: ${aceitos[b]!.join(",")}`);
  }
  // Claramente coerente: o miolo de cada faixa TEM de passar.
  for (const [b, v] of [["frio", 20], ["morno", 50], ["quente", 85]] as [ScoreBand, number][]) {
    if (!contem(aceitos[b]!, v)) problemas.push(`"${b}" recusa ${v}, que é o miolo da própria faixa`);
  }
  // Claramente incoerente: exatamente a zona dos 9 casos da caminhada.
  for (const [b, v] of [["frio", 72], ["frio", 74], ["quente", 36], ["quente", 39]] as [ScoreBand, number][]) {
    if (contem(aceitos[b]!, v)) problemas.push(`"${b}" com score ${v} passa — é um dos 9 casos da caminhada`);
  }

  record(
    "C16.i",
    "COERÊNCIA faixa × score: intervalo contíguo, miolo aceito, zona dos 9 recusada",
    problemas.length === 0,
    `intervalos aceitos — frio ${intervalo(aceitos.frio!)} · morno ${intervalo(aceitos.morno!)} · ` +
      `quente ${intervalo(aceitos.quente!)}` +
      (problemas.length ? ` | PROBLEMAS: ${problemas.join(" · ")}` : ""),
  );
}


async function caminhadaContraATrava(): Promise<void> {
  const { rows } = await pool.query<{ id: string }>(
    `select id from crm_leads where organization_id = $1 and status = 'open' order by id limit 1`,
    [ORG],
  );
  const leadId = rows[0]!.id;
  const client = await pool.connect();
  const rejeitados: Violacao[] = [];
  try {
    await client.query("begin");
    for (const anterior of ORDEM) {
      for (let score = 0; score <= 100; score++) {
        const faixa = resolveBand(score, anterior);
        await client.query("savepoint c");
        try {
          await escreverScore(client, leadId, {
            ai_probability: score,
            ai_probability_reason: "saída da função de produção",
            ai_probability_evidence: LASTRO,
            ai_probability_band: faixa,
          });
        } catch (e) {
          await client.query("rollback to savepoint c");
          if ((e as { code?: string }).code === VIOLACAO_DE_CHECK) {
            rejeitados.push({ anterior, score, obtido: faixa, esperado: faixaCrua(score) });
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

const ORDEM: ScoreBand[] = ["frio", "morno", "quente"];

interface Violacao {
  anterior: ScoreBand;
  score: number;
  obtido: ScoreBand;
  esperado: ScoreBand;
}

function comprimir(vs: Violacao[]): string {
  const grupos: string[] = [];
  let atual: { v: Violacao; de: number; ate: number } | null = null;
  const fechar = () => {
    if (!atual) return;
    const { v, de, ate } = atual;
    const faixa = de === ate ? `${de}` : `${de}-${ate}`;
    grupos.push(`vindo de "${v.anterior}", score ${faixa} exibe "${v.obtido}" (esperado "${v.esperado}")`);
    atual = null;
  };
  for (const v of vs) {
    if (
      atual &&
      atual.v.anterior === v.anterior &&
      atual.v.obtido === v.obtido &&
      atual.v.esperado === v.esperado &&
      v.score === atual.ate + 1
    ) {
      atual.ate = v.score;
      continue;
    }
    fechar();
    atual = { v, de: v.score, ate: v.score };
  }
  fechar();
  return grupos.join(" · ");
}

const ANCORAS_DA_REGRA: {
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

function porDegrau(score: number, anterior: ScoreBand): ScoreBand {
  let b = anterior;
  for (let i = 0; i < ORDEM.length; i++) {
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
/** A faixa que o número indicaria sem memória nenhuma — a régua crua. */
function faixaCrua(score: number): ScoreBand {
  if (score >= 70) return "quente";
  if (score >= 40) return "morno";
  return "frio";
}

function histerese(): void {
  // P1 — o valor dançando em volta de CADA limiar, não de um só.
  for (const [nome, serie] of [
    ["limiar morno (40)", [38, 42, 39, 41, 38, 43, 40, 37]],
    ["limiar quente (70)", [68, 72, 69, 71, 68, 73, 70, 67]],
  ] as [string, number[]][]) {
    let banda: ScoreBand | null = null;
    const trocas: string[] = [];
    for (const s of serie) {
      const nova = resolveBand(s, banda);
      if (banda !== null && nova !== banda) trocas.push(`${s}:${banda}→${nova}`);
      banda = nova;
    }
    record(
      `H.${nome.includes("morno") ? "a" : "b"}`,
      `ANTI-PISCA no ${nome}: série oscilante muda a faixa no máximo uma vez`,
      trocas.length <= 1,
      trocas.length === 0
        ? `nenhuma troca em ${serie.length} recálculos — o card fica quieto`
        : `${trocas.length} troca(s): ${trocas.join(", ")}`,
    );
  }

  const violaP2: Violacao[] = [];
  const violaP3: Violacao[] = [];
  for (const anterior of ORDEM) {
    for (let score = 0; score <= 100; score++) {
      const exibida = resolveBand(score, anterior);
      const crua = faixaCrua(score);
      if (Math.abs(ORDEM.indexOf(exibida) - ORDEM.indexOf(crua)) >= 2) {
        violaP2.push({ anterior, score, obtido: exibida, esperado: crua });
      }
      const degrau = porDegrau(score, anterior);
      if (exibida !== degrau) {
        violaP3.push({ anterior, score, obtido: exibida, esperado: degrau });
      }
    }
  }

  record(
    "H.c",
    "NÃO-MENTIRA em TODO o domínio: 303 casos, faixa nunca a duas da régua crua",
    violaP2.length === 0,
    violaP2.length === 0
      ? "0..100 × 3 faixas anteriores — nenhum caso passou de um degrau de atraso"
      : `${violaP2.length}/303 casos: ${comprimir(violaP2)}`,
  );
  record(
    "H.d",
    "a função concorda com a régua escrita no módulo — em TODO o domínio",
    violaP3.length === 0,
    violaP3.length === 0
      ? "0..100 × 3 faixas anteriores — função e régua escrita coincidem"
      : `${violaP3.length}/303 casos: ${comprimir(violaP3)}`,
  );

  const quebradas = ANCORAS_DA_REGRA.filter((a) => resolveBand(a.score, a.anterior) !== a.esperado).map(
    (a) =>
      `${a.score} de "${a.anterior ?? "(sem memória)"}" deu "${resolveBand(a.score, a.anterior)}", esperado "${a.esperado}" (${a.porque})`,
  );
  record(
    "H.e",
    "ÂNCORAS: o que já funciona continua funcionando depois do conserto",
    quebradas.length === 0,
    quebradas.length === 0
      ? `${ANCORAS_DA_REGRA.length} bordas fixadas à mão, todas de pé`
      : `${quebradas.length}/${ANCORAS_DA_REGRA.length} quebrada(s): ${quebradas.join(" · ")}`,
  );
}


function autoTesteDaCerca(): void {
  const ingenua = (score: number, _anterior: ScoreBand | null): ScoreBand => faixaCrua(score);

  const violaP2 = ORDEM.flatMap((anterior) =>
    Array.from({ length: 101 }, (_, score) => score).filter(
      (score) =>
        Math.abs(ORDEM.indexOf(ingenua(score, anterior)) - ORDEM.indexOf(faixaCrua(score))) >= 2,
    ),
  ).length;

  let banda: ScoreBand | null = null;
  let trocas = 0;
  for (const s of [68, 72, 69, 71, 68, 73, 70, 67]) {
    const nova = ingenua(s, banda);
    if (banda !== null && nova !== banda) trocas++;
    banda = nova;
  }

  const ancorasQuebradas = ANCORAS_DA_REGRA.filter(
    (a) => ingenua(a.score, a.anterior) !== a.esperado,
  ).length;

  console.info("\n=== AUTO-TESTE: a cerca reprova o conserto que mata a histerese? ===");
  console.info(`  a régua crua zera a NÃO-MENTIRA (H.c): ${violaP2} violações`);
  console.info(`  ...e o ANTI-PISCA a reprova: ${trocas} trocas na série oscilante (limite 1)`);
  console.info(`  ...e as ÂNCORAS a reprovam: ${ancorasQuebradas}/${ANCORAS_DA_REGRA.length} quebradas`);
  const cercaFunciona = violaP2 === 0 && (trocas > 1 || ancorasQuebradas > 0);
  console.info(
    cercaFunciona
      ? "  ==> CERCA DE PÉ: o atalho passaria na varredura e é barrado pelas outras duas."
      : "  ==> CERCA FURADA: o atalho passaria — a 16.e não distingue conserto de troca de defeito.",
  );
  if (!cercaFunciona) process.exitCode = 1;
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
    autoTesteDaCerca();
    return;
  }

  try {
    await tabelaVerdade();
    await coerenciaFaixaScore();
    await caminhadaContraATrava();
    histerese();
  } finally {
    await pool.end().catch(() => null);
  }

  const pass = resultados.filter((r) => r.estado === "PASS").length;
  const falha = resultados.filter((r) => r.estado === "FALHA").length;
  const bloq = resultados.filter((r) => r.estado === "BLOQUEADO").length;
  console.info(`\n=== WAVE 5: ${pass} verdes · ${falha} vermelhos · ${bloq} bloqueados ===`);
  for (const r of resultados.filter((x) => x.estado !== "PASS")) {
    console.info(`  ${r.estado} [${r.n}] ${r.nome}: ${r.detalhe}`);
  }
  if (falha > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error("❌ Wave 5 falhou:", err);
  await pool.end().catch(() => null);
  process.exit(1);
});
